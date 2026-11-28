# MedQ Final Release — build status

## PDF-to-question processing added
- Added Supabase Edge Function `supabase/functions/process-book/index.ts`.
- Admin-only authenticated processing; ready-made MCQ PDF extraction runs without an AI provider or API key.
- Extracts text-based PDF MCQs and numbered answer keys; scanned-image OCR is not included.
- Generates English MCQs mapped to existing lesson IDs, with four options, correct key, explanation, supporting source excerpt, and page number when verifiable.
- Supports whole-book generation across the subject's existing lessons and single-lesson generation.
- Saves questions as `pending`; answer keys remain in `question_keys`; admin approval remains mandatory.
- Frontend now invokes `process-book` automatically after successful upload.

## Required one-time external setup
- Deploy the Edge Function to the user's Supabase project.
- Deploy the `process-book` Edge Function; no Gemini secret is required.
- See `AI-SETUP-AR.md` for exact commands.

## Safety and limits
- 20MB maximum PDF per processing job.
- No API key is stored in browser files.
- Existing content is not overwritten or deleted.
- AI output is a draft and requires medical/admin review before publication.
- The function stores per-question supporting excerpts and page references; it does not store a full verbatim OCR transcript of every page.

## Validation
- Browser JavaScript syntax check is run locally.
- Edge Function code is included but cannot be deployed or end-to-end tested against the user's live Supabase project from this workspace.
