# MedQ update — Invitation Codes / Favorites / Custom Exam

## Included changes
- Signup now requires an invitation code.
- Each invitation code is consumed atomically by one newly-created account.
- Admin dashboard can generate 1–1000 codes per batch, show/hide the list, copy a code, and see used status, student name, and use time.
- Favorites show question and options, coloring the student's latest selected answer and the correct answer only if the student has attempted that question.
- Custom exam question count is now a manual number and is checked against eligible questions in selected lessons/source/difficulty.

## Required deployment steps
1. Back up your Supabase database.
2. In Supabase SQL Editor, run `medq-invitations-favorites-exam.sql` once.
3. Upload the updated `auth.js`, `medq-v6.js`, `index.html`, and `style.css` to the same GitHub Pages repository, replacing the corresponding files.
4. Keep your existing `supabase-config.js` unchanged. Do not upload any service-role key to the browser.
5. Test with an admin account: generate 2 codes, copy one, then create a test student account using that code. Confirm the same code is rejected on a second signup.
6. Test favorites with one previously-correct and one previously-wrong question, and test a custom exam count above and below the available number.

## Important notes
- The SQL migration targets the MedQ database layout in this uploaded ZIP (bigint question/lesson IDs, UUID semester IDs, `favorites.student_id`, and `attempts.student_id`).
- The signup trigger requires a valid selected semester number that exists in `public.semesters`.
- SQL / frontend changes are prepared locally. They are not live until you run the migration and deploy the files.
- Browser syntax checks passed for `auth.js` and `medq-v6.js`. Live Supabase integration could not be tested from this workspace.
