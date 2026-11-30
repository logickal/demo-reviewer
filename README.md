# Demo Reviewer

A Next.js App Router project for reviewing audio directories with track playback, waveform previews, comments, and running order management. Audio assets and metadata live in Google Cloud Storage (GCS); the app reads track data and comments from JSON files stored alongside the audio.

## Requirements
- Node.js 20+
- GCS access (see Environment Variables)
- ffmpeg + ffprobe for local metadata pre-generation (required for the CLI script)

## Environment Variables
Set these in `.env.local` for development:
- `APP_PASSPHRASE`: login passphrase
- `SHARE_SECRET`: secret used to generate share links
- `GCS_BUCKET_NAME`: target GCS bucket
- `GCS_CREDENTIALS_JSON`: service account JSON for GCS access
- `NEXT_PUBLIC_BASE_URL`: public base URL for share links
- `FUNK_CONSULTANT_UPLOAD_KEY_SHA256`: optional lowercase SHA-256 digest of the upload-only key. Omit to disable `POST /api/uploads`.

## Development
```bash
npm install
npm run dev
```
Open `http://localhost:3000`.

Other useful commands:
- `npm run build`: production build
- `npm run start`: run production server
- `npm run lint`: ESLint checks
- `npm run type-check`: TypeScript type checks

## Local Track Data Pre-Generation
To avoid server-side bandwidth and ensure running order totals are ready on first load, generate `.track-data.v2.json` files locally before uploading to GCS.

```bash
npm run precompute-track-data -- --input /path/to/local/folder
```

Options:
- `--scale 256` (default 256)
- `--overwrite` (regenerate existing metadata)
- `--no-running-order` (skip `running-order.v2.json`)

Outputs:
- `*.track-data.v2.json` next to each audio file
- `running-order.v2.json` in each folder with audio

Notes:
- Requires `ffmpeg` and `ffprobe` available on your PATH.

## Agent Uploads

Generate a 32-byte random key encoded as 64 lowercase hex characters. On macOS, save the production key as a generic password with service `com.offnominal.funkconsultant.upload` and account `production`. The uploader reads that item only for `https://funkconsultant.offnominal.com`. On other systems or for other environments, inject the key as `FUNK_CONSULTANT_UPLOAD_KEY` from a secret store. Set `FUNK_CONSULTANT_UPLOAD_KEY_SHA256` on the server to the lowercase SHA-256 digest of the hex text, with no trailing newline. Replace the digest, update the client key, and redeploy to rotate. Removing the digest and redeploying disables new authorizations. Already issued storage sessions remain valid until completed, cancelled, or expired.

Run from this checkout on a machine with Node.js 20+, `ffmpeg`, and `ffprobe`:

```bash
npm run upload-release -- --source '/path/to/audio folder' --destination 'Artist/Release' --dry-run
npm run upload-release -- --source '/path/to/audio folder' --destination 'Artist/Release'
```

The destination is relative to `!RELEASES/`. The uploader preserves WAV, MP3, M4A, and Ogg filenames and nested folders. It generates waveform and running-order JSON in a temporary directory. Existing objects with the same size and checksum are skipped. A different object at an intended path stops the run. If a run is interrupted, rerun the same command to pick up completed files. Use a new destination when publishing a revised set that would change existing objects.

Funk Consultant authenticates and opens Google Cloud Storage sessions using the configured GCS bucket and credentials. The server identity needs `storage.objects.get` and `storage.objects.create` for the target objects. Audio and review metadata go directly from the uploader to Google Cloud Storage. `FUNK_CONSULTANT_URL` overrides the default production origin for local or staging verification.

## Project Structure
- `src/app/`: route segments, layouts, and API routes
- `src/components/`: UI components and player logic
- `src/lib/`: storage + auth helpers
- `scripts/`: local utilities (precompute script lives here)
- `public/`: static assets

## Deployment Notes
This app serves audio via GCS signed URLs. Ensure the bucket CORS policy allows the app origin(s) you plan to use.

Example CORS config (allow local dev + production):
```json
[
  {
    "origin": ["http://localhost:3000", "https://funkconsultant.offnominal.com"],
    "method": ["GET", "HEAD", "OPTIONS"],
    "responseHeader": ["Content-Type", "Content-Length", "Accept-Ranges"],
    "maxAgeSeconds": 3600
  }
]
```
