-- MedQ security hardening + lesson progress persistence
-- Review the notes before running. This migration is designed for the current
-- MedQ schema: bigint question/lecture IDs, UUID semesters, question_keys table.

begin;

-- 0) Harden the search_path of existing SECURITY DEFINER functions. Their
-- database objects are schema-qualified; an empty search_path prevents objects
-- in a writable schema from shadowing trusted functions or relations.
do $function$
declare
  v_signature text;
  v_proc regprocedure;
begin
  foreach v_signature in array array[
    'public.is_admin()',
    'public.handle_new_user()',
    'public.prevent_student_semester_change()',
    'public.submit_question_answer(bigint,smallint)',
    'public.get_question_book_reference(bigint)',
    'public.create_custom_exam(bigint[],text[],integer,text,text,integer)',
    'public.get_custom_exam_questions(uuid)',
    'public.submit_custom_exam(uuid,jsonb)',
    'public.get_custom_exam_review(uuid)',
    'public.get_due_review_questions(integer)',
    'public.get_my_learning_stats()',
    'public.get_my_wrong_questions(bigint)',
    'public.admin_generate_invitation_codes(integer)',
    'public.get_my_favorites_review()',
    'public.count_available_exam_questions(bigint[],text[],text)',
    'public.admin_delete_unused_invitation_code(uuid)',
    'public.admin_approve_all_pending_questions(uuid)'
  ]
  loop
    v_proc := to_regprocedure(v_signature);
    if v_proc is not null then
      execute format('alter function %s set search_path = %L', v_proc, '');
    end if;
  end loop;
end;
$function$;

-- 1) Students may read their own basic profile, but may update only these fields.
-- Email is intentionally not granted from public.profiles; the authenticated user
-- reads their own email from Supabase Auth, while admins use admin_list_users().
revoke all on table public.profiles from public, anon, authenticated;
grant select (id, full_name, preferred_language, semester_id, avatar_path)
  on table public.profiles to authenticated;
grant update (full_name, preferred_language, avatar_path)
  on table public.profiles to authenticated;

-- Tag new attempts so a lesson reset can remove practice attempts without
-- deleting custom-exam attempts. Existing historical rows remain NULL.
alter table public.attempts add column if not exists source_type text;
create index if not exists attempts_student_source_idx
  on public.attempts(student_id, source_type, attempted_at desc);

-- 2) Prevent direct browser-side role writes. Role changes go through guarded RPCs.
revoke all on table public.user_roles from public, anon, authenticated;
grant select on table public.user_roles to authenticated;

-- Invitation-code management is read-only from the browser. Creation/deletion
-- remains through the existing admin-only SECURITY DEFINER RPCs and signup trigger.
revoke all on table public.invitation_codes from public, anon, authenticated;
grant select on table public.invitation_codes to authenticated;

-- Keep the student question surface separate from answer-key/admin tables.
revoke all on table public.question_keys from public, anon;
grant select, insert, update, delete on table public.question_keys to authenticated;
revoke all on table public.questions from public, anon;
grant select, insert, update, delete on table public.questions to authenticated;
revoke all on public.student_questions, public.admin_question_review, public.admin_question_coverage from public, anon;
grant select on public.student_questions, public.admin_question_review, public.admin_question_coverage to authenticated;

-- The admin review view must expose the source metadata consumed by the admin UI,
-- while remaining unavailable to non-admins. The first seven columns retain the
-- existing view's order and types; the remaining fields are appended.
create or replace view public.admin_question_review
with (security_invoker = false)
as
select
  q.id,
  q.lecture_id,
  q.question_text,
  q.options,
  q.review_status,
  q.explanation_excerpt,
  case upper(k.correct_option)
    when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3
    else case when k.correct_option ~ '^[0-3]$' then k.correct_option::integer else null end
  end as correct_option,
  q.source_page,
  q.source_excerpt,
  q.source_book,
  q.source_type,
  q.difficulty,
  q.source_reference,
  s.semester_id,
  q.created_at
from public.questions q
join public.lectures l on l.id = q.lecture_id
join public.subjects s on s.id = l.subject_id
left join public.question_keys k on k.question_id = q.id
where public.is_admin();

-- 3) Admin-only RPC to list users, including Auth email addresses.
-- This is the only new browser-callable path that returns other users' emails.
create or replace function public.admin_list_users()
returns table (
  user_id uuid,
  email text,
  full_name text,
  role text,
  semester_id uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  return query
  select
    u.id,
    u.email::text,
    coalesce(p.full_name, ''),
    case when exists (
      select 1 from public.user_roles ur
      where ur.user_id = u.id and ur.role::text = 'admin'
    ) then 'admin' else 'student' end,
    p.semester_id,
    u.created_at
  from auth.users u
  left join public.profiles p on p.id = u.id
  order by
    case when exists (
      select 1 from public.user_roles ur
      where ur.user_id = u.id and ur.role::text = 'admin'
    ) then 0 else 1 end,
    coalesce(p.full_name, ''),
    u.created_at;
end;
$function$;

revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- 4) Safe admin role changes. A user cannot demote themselves, and the last
-- remaining administrator cannot be demoted.
create or replace function public.admin_set_user_admin(
  p_user_id uuid,
  p_make_admin boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_count integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Admin access required';
  end if;
  if p_user_id is null or p_make_admin is null then
    raise exception 'Invalid user or role value';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'User not found';
  end if;

  if p_make_admin then
    -- Keep exactly one effective role row even if the deployed schema uses
    -- either a user_id-only key or a (user_id, role) composite key.
    delete from public.user_roles where user_id = p_user_id;
    insert into public.user_roles(user_id, role)
    values (p_user_id, 'admin');
  else
    if p_user_id = auth.uid() then
      raise exception 'You cannot remove your own administrator role';
    end if;

    if exists (
      select 1 from public.user_roles ur
      where ur.user_id = p_user_id and ur.role::text = 'admin'
    ) then
      select count(distinct ur.user_id)::integer into v_admin_count
      from public.user_roles ur
      where ur.role::text = 'admin';

      if v_admin_count <= 1 then
        raise exception 'The last administrator cannot be demoted';
      end if;
    end if;

    delete from public.user_roles
    where user_id = p_user_id and role::text = 'admin';

    if not exists (
      select 1 from public.user_roles ur
      where ur.user_id = p_user_id and ur.role::text = 'student'
    ) then
      delete from public.user_roles where user_id = p_user_id;
      insert into public.user_roles(user_id, role) values (p_user_id, 'student');
    end if;
  end if;
end;
$function$;

revoke all on function public.admin_set_user_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_user_admin(uuid, boolean) to authenticated;

-- 5) Change a student's semester through an admin-only RPC, not direct UPDATE.
create or replace function public.admin_assign_student_semester(
  p_user_id uuid,
  p_semester_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Admin access required';
  end if;
  if p_user_id is null or p_semester_id is null then
    raise exception 'User and semester are required';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'User not found';
  end if;
  if not exists (select 1 from public.semesters s where s.id = p_semester_id) then
    raise exception 'Semester not found';
  end if;

  update public.profiles
  set semester_id = p_semester_id, updated_at = now()
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found';
  end if;
end;
$function$;

revoke all on function public.admin_assign_student_semester(uuid, uuid) from public, anon;
grant execute on function public.admin_assign_student_semester(uuid, uuid) to authenticated;

-- 6) Separate per-student lesson progress from the historical attempts table.
-- This allows "Redo lesson" to clear only practice progress without deleting
-- custom-exam attempts, favorites, or the student's historical attempt records.
create table if not exists public.student_question_progress (
  student_id uuid not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.questions(id) on delete cascade,
  lecture_id bigint not null references public.lectures(id) on delete cascade,
  source_type text not null check (source_type in ('practice','previous_year')),
  selected_option smallint not null check (selected_option between 0 and 3),
  is_correct boolean not null,
  updated_at timestamptz not null default now(),
  primary key (student_id, question_id)
);

alter table public.student_question_progress enable row level security;
drop policy if exists medq_student_progress_own on public.student_question_progress;
create policy medq_student_progress_own
on public.student_question_progress
for all to authenticated
using (student_id = auth.uid())
with check (student_id = auth.uid());

revoke all on table public.student_question_progress from public, anon, authenticated;
grant select on table public.student_question_progress to authenticated;

-- Extend the existing answer RPC without changing its public return shape.
create or replace function public.submit_question_answer(
  p_question_id bigint,
  p_selected_option smallint
)
returns table (
  attempt_id bigint,
  is_correct boolean,
  correct_option smallint,
  explanation_excerpt text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_correct smallint;
  v_ok boolean;
  v_attempt bigint;
  v_exp text;
  v_lecture_id bigint;
  v_source_type text;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;
  if p_selected_option is null or p_selected_option not between 0 and 3 then
    raise exception 'Invalid option';
  end if;

  select
    public.medq_option_index(k.correct_option),
    coalesce(q.explanation_excerpt, k.explanation, q.source_excerpt),
    q.lecture_id,
    q.source_type
  into v_correct, v_exp, v_lecture_id, v_source_type
  from public.questions q
  join public.question_keys k on k.question_id = q.id
  join public.lectures l on l.id = q.lecture_id
  join public.subjects s on s.id = l.subject_id
  join public.profiles p on p.id = v_user
  where q.id = p_question_id
    and q.review_status = 'approved'
    and s.is_active
    and s.semester_id = p.semester_id;

  if not found or v_correct is null then
    raise exception 'Question unavailable or answer key missing';
  end if;

  v_ok := p_selected_option = v_correct;

  insert into public.attempts(student_id, question_id, selected_option, is_correct, source_type)
  values (v_user, p_question_id, substr('ABCD', p_selected_option + 1, 1), v_ok, v_source_type)
  returning id into v_attempt;

  insert into public.student_question_progress(
    student_id, question_id, lecture_id, source_type, selected_option, is_correct, updated_at
  )
  values (
    v_user, p_question_id, v_lecture_id,
    case when v_source_type = 'previous_year' then 'previous_year' else 'practice' end,
    p_selected_option, v_ok, now()
  )
  on conflict (student_id, question_id)
  do update set
    lecture_id = excluded.lecture_id,
    source_type = excluded.source_type,
    selected_option = excluded.selected_option,
    is_correct = excluded.is_correct,
    updated_at = now();

  insert into public.review_schedule as rs(
    student_id, question_id, due_at, interval_days, repetitions, ease_factor, last_result, updated_at
  )
  values (
    v_user, p_question_id,
    case when v_ok then now() + interval '1 day' else now() end,
    case when v_ok then 1 else 0 end,
    case when v_ok then 1 else 0 end,
    2.50, v_ok, now()
  )
  on conflict (student_id, question_id) do update set
    due_at = case when not v_ok then now()
      else now() + make_interval(days => least(365, greatest(1, rs.interval_days * 2))) end,
    interval_days = case when not v_ok then 1
      else least(365, greatest(1, rs.interval_days * 2)) end,
    repetitions = case when not v_ok then 0 else rs.repetitions + 1 end,
    last_result = v_ok,
    updated_at = now();

  return query select v_attempt, v_ok, v_correct, v_exp;
end;
$function$;

revoke all on function public.submit_question_answer(bigint, smallint) from public, anon;
grant execute on function public.submit_question_answer(bigint, smallint) to authenticated;

-- Mark custom-exam attempts separately so "Redo lesson" never removes them.
create or replace function public.submit_custom_exam(p_exam_id uuid, p_answers jsonb)
returns table (
  total_questions integer,
  correct_answers integer,
  incorrect_answers integer,
  accuracy numeric
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_total integer;
  v_correct integer;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.exam_sessions e
    where e.id = p_exam_id and e.student_id = auth.uid() and e.status = 'in_progress'
  ) then
    raise exception 'Exam unavailable';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
    raise exception 'Answers must be an array';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_answers) as x(question_id bigint, selected_option smallint)
    where x.selected_option is null or x.selected_option not between 0 and 3
  ) then
    raise exception 'Invalid selected option';
  end if;
  if (
    select count(*) from jsonb_to_recordset(p_answers) as x(question_id bigint, selected_option smallint)
  ) <> (
    select count(distinct x.question_id)
    from jsonb_to_recordset(p_answers) as x(question_id bigint, selected_option smallint)
  ) then
    raise exception 'Duplicate question answer';
  end if;

  insert into public.exam_answers(exam_id, question_id, student_id, selected_option, is_correct)
  select p_exam_id, x.question_id, auth.uid(), x.selected_option,
         x.selected_option = public.medq_option_index(k.correct_option)
  from jsonb_to_recordset(p_answers) as x(question_id bigint, selected_option smallint)
  join public.exam_session_questions esq
    on esq.exam_id = p_exam_id and esq.question_id = x.question_id
  join public.question_keys k on k.question_id = x.question_id
  on conflict (exam_id, question_id) do update
    set selected_option = excluded.selected_option,
        is_correct = excluded.is_correct,
        answered_at = now();

  if exists (
    select 1
    from jsonb_to_recordset(p_answers) as x(question_id bigint, selected_option smallint)
    where not exists (
      select 1 from public.exam_session_questions esq
      where esq.exam_id = p_exam_id and esq.question_id = x.question_id
    )
  ) then
    raise exception 'Answer does not belong to exam';
  end if;

  insert into public.attempts(student_id, question_id, selected_option, is_correct, source_type)
  select student_id, question_id, substr('ABCD', selected_option + 1, 1), is_correct, 'custom_exam'
  from public.exam_answers
  where exam_id = p_exam_id and selected_option is not null;

  select count(*) into v_total
  from public.exam_session_questions where exam_id = p_exam_id;
  select count(*) into v_correct
  from public.exam_answers where exam_id = p_exam_id and is_correct;

  update public.exam_sessions
  set status = 'submitted', score = v_correct, submitted_at = now()
  where id = p_exam_id;

  return query
  select v_total, v_correct, v_total - v_correct,
         case when v_total = 0 then 0::numeric
              else round(v_correct * 100.0 / v_total, 2) end;
end;
$function$;

revoke all on function public.submit_custom_exam(uuid, jsonb) from public, anon;
grant execute on function public.submit_custom_exam(uuid, jsonb) to authenticated;

-- Read only a student's own saved answers for the requested lesson/source.
create or replace function public.get_my_lesson_progress(
  p_lecture_id bigint,
  p_source_type text default 'practice'
)
returns table (
  question_id bigint,
  selected_option smallint,
  is_correct boolean,
  correct_option smallint,
  explanation_excerpt text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_source_type not in ('practice','previous_year') then
    raise exception 'Invalid source type';
  end if;
  if not exists (
    select 1
    from public.lectures l
    join public.subjects s on s.id = l.subject_id
    join public.profiles p on p.id = v_user
    where l.id = p_lecture_id and s.semester_id = p.semester_id and s.is_active
  ) then
    raise exception 'Lesson unavailable';
  end if;

  return query
  select
    pr.question_id,
    pr.selected_option,
    pr.is_correct,
    public.medq_option_index(k.correct_option),
    coalesce(q.explanation_excerpt, k.explanation, q.source_excerpt)
  from public.student_question_progress pr
  join public.questions q on q.id = pr.question_id
  join public.question_keys k on k.question_id = q.id
  where pr.student_id = v_user
    and pr.lecture_id = p_lecture_id
    and pr.source_type = p_source_type
    and q.review_status = 'approved';
end;
$function$;

revoke all on function public.get_my_lesson_progress(bigint, text) from public, anon;
grant execute on function public.get_my_lesson_progress(bigint, text) to authenticated;

-- Redo clears saved practice progress and review schedule for this lesson only.
-- It removes only tagged practice/previous-year attempts for this lesson; custom-exam attempts and favorites remain intact. Legacy untagged attempts are retained because their source cannot be identified safely.
create or replace function public.reset_my_lesson_progress(p_lecture_id bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1
    from public.lectures l
    join public.subjects s on s.id = l.subject_id
    join public.profiles p on p.id = v_user
    where l.id = p_lecture_id and s.semester_id = p.semester_id and s.is_active
  ) then
    raise exception 'Lesson unavailable';
  end if;

  delete from public.student_question_progress
  where student_id = v_user and lecture_id = p_lecture_id;
  get diagnostics v_deleted = row_count;

  delete from public.attempts a
  using public.questions q
  where a.student_id = v_user
    and a.question_id = q.id
    and q.lecture_id = p_lecture_id
    and a.source_type in ('practice','previous_year');

  delete from public.review_schedule rs
  using public.questions q
  where rs.student_id = v_user
    and rs.question_id = q.id
    and q.lecture_id = p_lecture_id;

  return v_deleted;
end;
$function$;

revoke all on function public.reset_my_lesson_progress(bigint) from public, anon;
grant execute on function public.reset_my_lesson_progress(bigint) to authenticated;


-- Explicitly limit RPC execution to authenticated users. The admin RPCs still
-- perform their own is_admin() checks inside SECURITY DEFINER code.
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

revoke all on function public.get_question_book_reference(bigint),
  public.create_custom_exam(bigint[],text[],integer,text,text,integer),
  public.get_custom_exam_questions(uuid),
  public.get_custom_exam_review(uuid),
  public.get_due_review_questions(integer),
  public.get_my_learning_stats(),
  public.get_my_wrong_questions(bigint),
  public.get_my_favorites_review(),
  public.count_available_exam_questions(bigint[],text[],text),
  public.admin_generate_invitation_codes(integer),
  public.admin_delete_unused_invitation_code(uuid),
  public.admin_approve_all_pending_questions(uuid)
from public, anon;

grant execute on function public.get_question_book_reference(bigint),
  public.create_custom_exam(bigint[],text[],integer,text,text,integer),
  public.get_custom_exam_questions(uuid),
  public.get_custom_exam_review(uuid),
  public.get_due_review_questions(integer),
  public.get_my_learning_stats(),
  public.get_my_wrong_questions(bigint),
  public.get_my_favorites_review(),
  public.count_available_exam_questions(bigint[],text[],text),
  public.admin_generate_invitation_codes(integer),
  public.admin_delete_unused_invitation_code(uuid),
  public.admin_approve_all_pending_questions(uuid)
to authenticated;

revoke all on function public.handle_new_user(),
  public.prevent_student_semester_change()
from public, anon, authenticated;


commit;
