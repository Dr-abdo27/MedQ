-- MedQ additive feature migration (2026-11-28)
-- Safe additive change only: preserves all existing records and tables.
-- Run once in Supabase SQL Editor before deploying the updated Edge Function.
BEGIN;
ALTER TABLE public.book_upload_jobs
  ADD COLUMN IF NOT EXISTS import_mode text NOT NULL DEFAULT 'generate';
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'book_upload_jobs_import_mode_check'
      AND conrelid = 'public.book_upload_jobs'::regclass
  ) THEN
    ALTER TABLE public.book_upload_jobs
      ADD CONSTRAINT book_upload_jobs_import_mode_check
      CHECK (import_mode IN ('generate','extract'));
  END IF;
END $$;
-- Expand the admin-only review view with the fields used by the review queue.
CREATE OR REPLACE VIEW public.admin_question_review
WITH (security_invoker = false) AS
SELECT q.id, q.lecture_id, q.question_text, q.options, q.review_status,
       q.explanation_excerpt,
       CASE upper(k.correct_option)
         WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 WHEN 'D' THEN 3
         ELSE CASE WHEN k.correct_option ~ '^[0-3]$' THEN k.correct_option::integer ELSE NULL END
       END AS correct_option,
       q.source_page, q.source_excerpt, q.source_book, q.source_type,
       q.difficulty, q.source_reference, s.semester_id, q.created_at
FROM public.questions q
JOIN public.lectures l ON l.id = q.lecture_id
JOIN public.subjects s ON s.id = l.subject_id
LEFT JOIN public.question_keys k ON k.question_id = q.id
WHERE public.is_admin();

COMMIT;
