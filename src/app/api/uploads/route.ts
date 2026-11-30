import { createHash, timingSafeEqual } from 'node:crypto';
import { ROOT_DIR } from '@/lib/config';
import { storage } from '@/lib/storage';
import { uploadContentType, validUploadPath } from '@/lib/upload-files.mjs';

const KEY_PATTERN = /^[a-f0-9]{64}$/;
const MAX_OBJECT_SIZE = 5 * 1024 ** 4;

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const keyHash = process.env.FUNK_CONSULTANT_UPLOAD_KEY_SHA256;
  if (!keyHash || !KEY_PATTERN.test(keyHash)) {
    return reply({ error: 'Uploads are unavailable' }, 503);
  }

  const key = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if (!key || !timingSafeEqual(createHash('sha256').update(key).digest(), Buffer.from(keyHash, 'hex'))) {
    return reply({ error: 'Invalid upload key' }, 401);
  }

  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== 'object') {
    return reply({ error: 'Expected a JSON upload request' }, 400);
  }

  const { path, size, md5Hash } = input as Record<string, unknown>;
  if (typeof path !== 'string' || !path.includes('/') || !validUploadPath(path) ||
      Buffer.byteLength(`${ROOT_DIR}${path}`) > 1024) {
    return reply({ error: 'Expected a file path relative to the release root' }, 400);
  }
  const contentType = uploadContentType(path.split('/').pop() ?? '');
  if (!contentType || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 ||
      size > MAX_OBJECT_SIZE || typeof md5Hash !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(md5Hash) ||
      Buffer.from(md5Hash, 'base64').toString('base64') !== md5Hash) {
    return reply({ error: 'Expected supported audio or review metadata, a file size, and a base64 MD5 checksum' }, 400);
  }

  try {
    const result = await storage.prepareUpload(`${ROOT_DIR}${path}`, contentType, size, md5Hash);
    if (result.status === 'conflict') {
      return reply({ error: 'A different file already exists at this path' }, 409);
    }
    return reply(result, result.status === 'upload' ? 201 : 200);
  } catch {
    // Cloud errors can contain credentials or an upload session URL.
    console.error('Could not prepare a Cloud Storage upload');
    return reply({ error: 'Could not prepare the upload' }, 502);
  }
}
