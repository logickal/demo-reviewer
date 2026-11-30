---
name: funk-consultant-upload
description: Upload local WAV, MP3, M4A, or Ogg demos and their review metadata to Offnominal Funk Consultant. Use when asked to add audio to Funk Consultant or publish a demo folder for review.
---

# Upload to Funk Consultant

1. Locate the requested source folder and destination in Funk Consultant. The destination is relative to `!RELEASES/`. Use the user's release folder name and preserve existing track filenames, including track numbers and version suffixes. Ask for the destination if it cannot be established from the request or project context.
2. From the `logickal/demo-reviewer` checkout, run `npm run upload-release -- --source '<source folder>' --destination '<release folder>' --dry-run` to see the exact audio and metadata paths. Check that the planned files match the requested upload. The script includes supported audio in nested folders. Select a narrower source folder if necessary.
3. For an authorized upload, run the same command without `--dry-run`. On macOS the uploader reads the production key from Keychain. On other systems or for another environment, inject the corresponding key as `FUNK_CONSULTANT_UPLOAD_KEY` from a secret store. Keep the key and the Cloud Storage session URLs out of output and logs.
4. Report the verified files and player links from the receipt. If the run was interrupted, rerun once with the same source and destination. Matching objects are reused. If a different object already occupies a destination, report the conflict and ask which new destination to use.
