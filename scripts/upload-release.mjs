#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { audioContentType, validUploadPath } from '../src/lib/upload-files.mjs';

const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_RETRIES = 4;
const PRODUCTION_ORIGIN = 'https://funkconsultant.offnominal.com';
const KEYCHAIN_SERVICE = 'com.offnominal.funkconsultant.upload';

function uploadKey(origin) {
  if (process.env.FUNK_CONSULTANT_UPLOAD_KEY !== undefined) return process.env.FUNK_CONSULTANT_UPLOAD_KEY;
  if (process.platform === 'darwin' && origin === PRODUCTION_ORIGIN) {
    const { stdout, status } = spawnSync('/usr/bin/security', [
      'find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', 'production', '-w',
    ], { encoding: 'utf8', timeout: 15_000 });
    if (status === 0) return stdout.trim();
  }
  throw new Error('Upload key unavailable. Check macOS Keychain or set FUNK_CONSULTANT_UPLOAD_KEY.');
}

async function collectAudio(dir, relativeDir = '') {
  const entries = await readdir(path.join(dir, relativeDir), { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relativePath = path.posix.join(relativeDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectAudio(dir, relativePath));
    } else if (entry.isFile() && audioContentType(entry.name)) {
      files.push(relativePath);
    }
  }
  return files;
}

async function describe(file, destination) {
  const { size } = await stat(file);
  if (!size) throw new Error(`Empty file: ${destination}`);
  const hash = createHash('md5');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { file, path: destination, size, md5Hash: hash.digest('base64') };
}

async function prepareUpload(endpoint, key, { path: destination, size, md5Hash }) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: destination, size, md5Hash }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 409) throw new Error(`Destination has different content: ${destination}`);
  if (!response.ok) throw new Error(`Upload authorization failed (HTTP ${response.status}): ${destination}`);
  const result = await response.json();
  if (result.status === 'exists') return null;
  if (result.status !== 'upload' || typeof result.url !== 'string' ||
    new URL(result.url).origin !== 'https://storage.googleapis.com') {
    throw new Error('Expected a Google Cloud Storage upload session');
  }
  return result.url;
}

async function putChunk(url, range, data) {
  let response;
  try {
    response = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Range': range, 'Content-Length': String(data.length) },
      body: data,
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    return null;
  }
  if ([408, 429].includes(response.status) || response.status >= 500) {
    await response.body?.cancel();
    return null;
  }
  return response;
}

async function uploadFile(url, { file, size, md5Hash }) {
  const handle = await open(file, 'r');
  const buffer = Buffer.allocUnsafe(Math.min(CHUNK_SIZE, size));
  let offset = 0;
  let retries = 0;
  let probe = false;

  try {
    while (retries <= MAX_RETRIES) {
      const length = Math.min(buffer.length, size - offset);
      if (!probe) {
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        if (bytesRead !== length) throw new Error('Source file changed during upload');
      }
      const response = await putChunk(url,
        probe ? `bytes */${size}` : `bytes ${offset}-${offset + length - 1}/${size}`,
        probe ? Buffer.alloc(0) : buffer.subarray(0, length));

      if (!response) {
        retries += 1;
        probe = true;
        await delay(500 * 2 ** (retries - 1));
        continue;
      }

      if (response.status === 308) {
        const range = response.headers.get('range');
        const nextOffset = range ? Number(/^bytes=0-(\d+)$/.exec(range)?.[1]) + 1 : 0;
        await response.body?.cancel();
        if (!Number.isSafeInteger(nextOffset) || nextOffset < offset || nextOffset >= size) {
          throw new Error('Invalid Cloud Storage upload offset');
        }
        retries = nextOffset > offset ? 0 : retries + 1;
        offset = nextOffset;
        probe = false;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Cloud Storage rejected the upload (HTTP ${response.status})`);
      }

      const metadata = await response.json();
      if (Number(metadata.size) !== size || metadata.md5Hash !== md5Hash) {
        throw new Error('Uploaded file did not match the local size and checksum');
      }
      return;
    }
    throw new Error('Cloud Storage upload retry limit reached');
  } finally {
    await handle.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' },
    destination: { type: 'string' },
    'dry-run': { type: 'boolean' },
    help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: node scripts/upload-release.mjs --source <folder> --destination <release path> [--dry-run]');
    return;
  }

  const destination = values.destination;
  if (!values.source || !destination || !validUploadPath(destination) ||
      destination.split('/')[0] === '!RELEASES') {
    throw new Error('Provide --source and a --destination relative to !RELEASES/');
  }
  const source = path.resolve(values.source);
  const audio = await collectAudio(source);
  if (!audio.length) throw new Error('No WAV, MP3, M4A, or Ogg files found');

  const sidecars = audio.map((name) => `${name}.track-data.v2.json`);
  const runningOrders = [...new Set(audio.map((name) => path.posix.join(path.posix.dirname(name), 'running-order.v2.json')))];
  const destinationFor = (name) => `${destination}/${name}`;
  for (const name of [...audio, ...sidecars, ...runningOrders]) {
    const target = destinationFor(name);
    if (!validUploadPath(target) || Buffer.byteLength(`!RELEASES/${target}`) > 1024) {
      throw new Error(`Invalid release path: ${JSON.stringify(target)}`);
    }
  }
  if (values['dry-run']) {
    for (const name of [...audio, ...sidecars, ...runningOrders]) console.log(`!RELEASES/${destinationFor(name)}`);
    return;
  }

  const endpoint = new URL('/api/uploads', process.env.FUNK_CONSULTANT_URL ?? PRODUCTION_ORIGIN);
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))) {
    throw new Error('Funk Consultant URL must use HTTPS or loopback HTTP');
  }
  const key = uploadKey(endpoint.origin);
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('The upload key must be 64 lowercase hex characters');

  const staging = await mkdtemp(path.join(tmpdir(), 'funk-consultant-'));
  try {
    const { status, error } = spawnSync(process.execPath, [
      fileURLToPath(new URL('./precompute-track-data.mjs', import.meta.url)),
      '--input', source, '--output', staging,
    ], { stdio: 'inherit', env: { ...process.env, FUNK_CONSULTANT_UPLOAD_KEY: undefined } });
    if (error || status !== 0) throw new Error('Could not generate review metadata');

    const files = [];
    for (const [dir, names] of [[source, audio], [staging, sidecars], [staging, runningOrders]]) {
      for (const name of names) files.push(await describe(path.join(dir, name), destinationFor(name)));
    }

    // Resolve conflicts before writing any objects. Publish running orders last.
    const uploads = [];
    for (const file of files) uploads.push({ file, url: await prepareUpload(endpoint, key, file) });
    for (const { file, url } of uploads) {
      if (!url) {
        console.log(`Already verified: ${file.path}`);
        continue;
      }
      try {
        await uploadFile(url, file);
      } catch (error) {
        throw new Error(`${file.path}: ${error.message}`);
      }
      console.log(`Uploaded and verified: ${file.path}`);
    }

    for (const name of runningOrders) {
      const folder = path.posix.dirname(destinationFor(name));
      const slug = folder.split('/').map(encodeURIComponent).join('/');
      console.log(new URL(`/player/${slug}`, endpoint).href);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
