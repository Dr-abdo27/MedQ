-- MedQ final safety/consistency patch
-- Run once AFTER medq-compatibility-v7.sql. Idempotent and non-destructive.
begin;

-- A broad legacy SELECT policy may remain on semesters. This restrictive guard
-- ensures students see active semesters only; admins can still see/manage all.
drop policy if exists medq_semesters_active_guard on public.semesters;
create policy medq_semesters_active_guard
on public.semesters as restrictive
for select to authenticated
using (is_active or public.is_admin());

-- Reassert semester isolation even if permissive legacy SELECT policies remain.
drop policy if exists medq_subjects_semester_guard on public.subjects;
create policy medq_subjects_semester_guard
on public.subjects as restrictive
for select to authenticated
using (
  public.is_admin()
  or (
    is_active
    and semester_id = (select p.semester_id from public.profiles p where p.id = auth.uid())
  )
);

drop policy if exists medq_lectures_semester_guard on public.lectures;
create policy medq_lectures_semester_guard
on public.lectures as restrictive
for select to authenticated
using (
  public.is_admin()
  or exists (
    select 1
    from public.subjects s
    join public.profiles p on p.id = auth.uid()
    where s.id = lectures.subject_id
      and s.semester_id = p.semester_id
      and s.is_active
  )
);

-- Keep the legacy status column consistent with the workflow's review_status.
-- This does not change approved/pending decisions; it only aligns the two fields.
update public.questions
set status = review_status
where status is distinct from review_status
  and review_status in ('pending','approved','rejected');

-- Students read safe question text/options through this view only.
-- Correct answers remain in question_keys and are returned only by answer/review RPCs.
create or replace view public.student_questions
with (security_invoker = false) as
select
  q.id,
  q.lecture_id,
  l.subject_id,
  s.semester_id,
  q.question_text,
  q.options,
  q.source_type,
  q.difficulty,
  q.created_at
from public.questions q
join public.lectures l on l.id = q.lecture_id
join public.subjects s on s.id = l.subject_id
join public.profiles p on p.id = auth.uid()
where q.review_status = 'approved'
  and s.is_active
  and s.semester_id = p.semester_id;

revoke all on public.student_questions from anon;
grant select on public.student_questions to authenticated;

-- Extend the admin-only review view with source evidence so AI drafts can be checked
-- against their PDF excerpt and page before approval. Existing columns stay in place.
create or replace view public.admin_question_review
with (security_invoker = false) as
select
  q.id, q.lecture_id, q.question_text, q.options, q.review_status, q.explanation_excerpt,
  case upper(k.correct_option)
    when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3
    else case when k.correct_option ~ '^[0-3]$' then k.correct_option::integer else null end
  end as correct_option,
  q.source_page, q.source_excerpt, q.source_book, q.source_type, q.difficulty, q.source_reference, q.book_id
from public.questions q
left join public.question_keys k on k.question_id = q.id
where public.is_admin();

grant select on public.admin_question_review, public.admin_question_coverage to authenticated;

-- Reassert the intended function access for logged-in users only.
grant execute on function public.submit_question_answer(bigint,smallint) to authenticated;
grant execute on function public.get_question_book_reference(bigint) to authenticated;
grant execute on function public.create_custom_exam(bigint[],text[],integer,text,text,integer) to authenticated;
grant execute on function public.get_custom_exam_questions(uuid) to authenticated;
grant execute on function public.submit_custom_exam(uuid,jsonb) to authenticated;
grant execute on function public.get_custom_exam_review(uuid) to authenticated;
grant execute on function public.get_due_review_questions(integer) to authenticated;
grant execute on function public.get_my_learning_stats() to authenticated;
grant execute on function public.get_my_wrong_questions(bigint) to authenticated;

revoke all on function public.submit_question_answer(bigint,smallint) from public, anon;
revoke all on function public.get_question_book_reference(bigint) from public, anon;
revoke all on function public.create_custom_exam(bigint[],text[],integer,text,text,integer) from public, anon;
revoke all on function public.get_custom_exam_questions(uuid) from public, anon;
revoke all on function public.submit_custom_exam(uuid,jsonb) from public, anon;
revoke all on function public.get_custom_exam_review(uuid) from public, anon;
revoke all on function public.get_due_review_questions(integer) from public, anon;
revoke all on function public.get_my_learning_stats() from public, anon;
revoke all on function public.get_my_wrong_questions(bigint) from public, anon;

commit;

select
  'MedQ final safety patch completed' as result,
  (select count(*) from public.semesters where is_active) as active_semesters,
  (select count(*) from pg_policies
   where schemaname='public'
     and policyname in ('medq_semesters_active_guard',
                        'medq_subjects_semester_guard',
                        'medq_lectures_semester_guard')) as semester_guards;
