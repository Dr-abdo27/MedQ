-- MedQ database.
--
-- This is the full record of the migrations this project applied, in the order
-- they were written. The live Supabase project already contains all of it, so
-- there is nothing to run there. Keep the file as the reference of the schema
-- and as the script that builds a brand new project from zero.
--
-- Every section below was written to be run once, in order, on a fresh database.



-- ---------------------------------------------------------------------------
-- Base schema
-- ---------------------------------------------------------------------------

-- MedQ database foundation (Supabase / PostgreSQL)
-- Run this entire file in Supabase SQL Editor.
-- IMPORTANT: Never put the service_role key in browser code.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('student', 'admin');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  preferred_language text not null default 'ar' check (preferred_language in ('ar','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null default 'student',
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.lectures (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null,
  lecture_order integer not null default 1,
  created_at timestamptz not null default now(),
  unique(subject_id, lecture_order)
);

create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  authors text,
  storage_path text not null,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  question_text text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_option smallint not null check (correct_option between 0 and 3),
  explanation_excerpt text not null default '',
  book_id uuid references public.books(id) on delete set null,
  source_page integer check (source_page is null or source_page > 0),
  source_paragraph text,
  review_status text not null default 'pending'
    check (review_status in ('pending','approved','rejected')),
  created_by uuid references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  selected_option smallint not null check (selected_option between 0 and 3),
  is_correct boolean not null,
  attempted_at timestamptz not null default now()
);

create index if not exists attempts_user_time_idx
  on public.attempts(user_id, attempted_at desc);
create index if not exists attempts_user_question_idx
  on public.attempts(user_id, question_id);
create index if not exists questions_lecture_status_idx
  on public.questions(lecture_id, review_status);

create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''));
  insert into public.user_roles (user_id, role) values (new.id, 'student')
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_medq on auth.users;
create trigger on_auth_user_created_medq
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Student-safe question view: correct answers and source excerpts are not exposed
-- until an answer is submitted through the controlled RPC below.
create or replace view public.student_questions
with (security_invoker = false)
as
select q.id, q.lecture_id, q.question_text, q.options, q.created_at
from public.questions q
where q.review_status = 'approved';

create or replace view public.admin_question_review
with (security_invoker = false)
as
select q.*
from public.questions q
where public.is_admin();

create or replace function public.submit_question_answer(
  p_question_id uuid,
  p_selected_option smallint
)
returns table (
  attempt_id uuid,
  is_correct boolean,
  correct_option smallint,
  explanation_excerpt text,
  book_title text,
  source_page integer,
  source_paragraph text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_question public.questions%rowtype;
  v_attempt uuid;
  v_correct boolean;
  v_book_title text;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;
  if p_selected_option < 0 or p_selected_option > 3 then
    raise exception 'Invalid option';
  end if;

  select * into v_question
  from public.questions
  where id = p_question_id and review_status = 'approved';

  if not found then
    raise exception 'Question not found or not published';
  end if;

  v_correct := (p_selected_option = v_question.correct_option);

  insert into public.attempts(user_id, question_id, selected_option, is_correct)
  values (v_user, p_question_id, p_selected_option, v_correct)
  returning id into v_attempt;

  select b.title into v_book_title
  from public.books b where b.id = v_question.book_id;

  return query select
    v_attempt,
    v_correct,
    v_question.correct_option,
    v_question.explanation_excerpt,
    v_book_title,
    v_question.source_page,
    v_question.source_paragraph;
end;
$$;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.subjects enable row level security;
alter table public.lectures enable row level security;
alter table public.books enable row level security;
alter table public.questions enable row level security;
alter table public.attempts enable row level security;
alter table public.favorites enable row level security;

-- Profiles: users can read/update only their own profile; admins can read all.
drop policy if exists "profile read own or admin" on public.profiles;
create policy "profile read own or admin" on public.profiles
for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists "profile update own" on public.profiles;
create policy "profile update own" on public.profiles
for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Roles: users can read their own role; only admins can manage roles.
drop policy if exists "role read own or admin" on public.user_roles;
create policy "role read own or admin" on public.user_roles
for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "role admin manage" on public.user_roles;
create policy "role admin manage" on public.user_roles
for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Academic catalogue is visible to authenticated students; admin can manage it.
drop policy if exists "subjects read active" on public.subjects;
create policy "subjects read active" on public.subjects
for select to authenticated using (is_active or public.is_admin());
drop policy if exists "subjects admin manage" on public.subjects;
create policy "subjects admin manage" on public.subjects
for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "lectures read authenticated" on public.lectures;
create policy "lectures read authenticated" on public.lectures
for select to authenticated using (true);
drop policy if exists "lectures admin manage" on public.lectures;
create policy "lectures admin manage" on public.lectures
for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "books admin only" on public.books;
create policy "books admin only" on public.books
for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Questions: approved rows can be read via the student-safe view.
-- Direct table access is reserved for admins.
drop policy if exists "questions admin only" on public.questions;
create policy "questions admin only" on public.questions
for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Attempts are private to each student; admins may inspect them.
drop policy if exists "attempts read own or admin" on public.attempts;
create policy "attempts read own or admin" on public.attempts
for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- Favorites are private to each student.
drop policy if exists "favorites own" on public.favorites;
create policy "favorites own" on public.favorites
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Explicit grants for API roles.
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
grant select, insert, update, delete on public.subjects, public.lectures to authenticated;
grant select, insert, update, delete on public.books to authenticated;
grant insert, update, delete on public.questions to authenticated;
grant select on public.attempts to authenticated;
grant select, insert, delete on public.favorites to authenticated;
grant select on public.student_questions, public.admin_question_review to authenticated;
grant execute on function public.submit_question_answer(uuid, smallint) to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Lock sensitive question columns from direct student queries; the view is the student entry point.
revoke all on public.questions from anon, authenticated;
grant insert, update, delete on public.questions to authenticated;
revoke all on public.attempts from anon, authenticated;
grant select on public.attempts to authenticated;
revoke all on public.user_roles from anon, authenticated;
grant select on public.user_roles to authenticated;


-- ---------------------------------------------------------------------------
-- Additive feature migration (import_mode, review view)
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- Update of 2026-11-30
-- ---------------------------------------------------------------------------

-- MedQ update 2026-11-30: safe invitation deletion + question publication mode
-- Run this incremental migration once in Supabase SQL Editor.
begin;

-- Admins may delete unused invitation codes only. Used codes remain as an audit record.
create or replace function public.admin_delete_unused_invitation_code(p_code_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  delete from public.invitation_codes
  where id = p_code_id
    and used_at is null
    and used_by is null;

  if not found then
    raise exception 'Code not found or already used; used invitation codes cannot be deleted.';
  end if;

  return true;
end;
$$;

revoke all on function public.admin_delete_unused_invitation_code(uuid) from public;
grant execute on function public.admin_delete_unused_invitation_code(uuid) to authenticated;

-- Admin chooses whether extracted questions wait for review or are published once complete.
alter table public.book_upload_jobs
  add column if not exists publication_mode text not null default 'review';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'book_upload_jobs_publication_mode_check'
      and conrelid = 'public.book_upload_jobs'::regclass
  ) then
    alter table public.book_upload_jobs
      add constraint book_upload_jobs_publication_mode_check
      check (publication_mode in ('review', 'auto'));
  end if;
end $$;


-- Approve every pending question in the selected semester, including rows beyond the UI page limit.
create or replace function public.admin_approve_all_pending_questions(p_semester_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;
  if p_semester_id is null then
    raise exception 'Select a semester first';
  end if;

  update public.questions q
  set status = 'approved',
      review_status = 'approved',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  from public.lectures l
  join public.subjects s on s.id = l.subject_id
  where q.lecture_id = l.id
    and s.semester_id = p_semester_id
    and q.review_status = 'pending'
    and nullif(btrim(q.question_text), '') is not null
    and jsonb_typeof(q.options) = 'array'
    and jsonb_array_length(q.options) = 4
    and not exists (
      select 1
      from jsonb_array_elements_text(q.options) as opt(value)
      where nullif(btrim(opt.value), '') is null
    )
    and exists (
      select 1 from public.question_keys k
      where k.question_id = q.id
        and upper(k.correct_option) in ('A', 'B', 'C', 'D', '0', '1', '2', '3')
    );

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_approve_all_pending_questions(uuid) from public;
grant execute on function public.admin_approve_all_pending_questions(uuid) to authenticated;

commit;


-- ---------------------------------------------------------------------------
-- Invitation codes, favorites and exam history
-- ---------------------------------------------------------------------------

-- MedQ invitation codes, favorites review, and manual custom-exam question count
-- Additive migration. Run once in Supabase SQL Editor.
begin;

create table if not exists public.invitation_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  used_at timestamptz,
  used_by uuid unique references auth.users(id)
);
alter table public.invitation_codes enable row level security;
drop policy if exists "Admins manage invitation codes" on public.invitation_codes;
create policy "Admins manage invitation codes" on public.invitation_codes
  for select to authenticated using (public.is_admin());

create or replace function public.admin_generate_invitation_codes(p_count integer)
returns table(id uuid, code text)
language plpgsql security definer set search_path=public as $$
declare i integer; v_code text; v_id uuid;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_count is null or p_count < 1 or p_count > 1000 then raise exception 'Count must be between 1 and 1000'; end if;
  for i in 1..p_count loop
    loop
      v_code := upper(encode(gen_random_bytes(6),'hex'));
      begin
        insert into public.invitation_codes(code,created_by) values(v_code,auth.uid()) returning invitation_codes.id into v_id;
        exit;
      exception when unique_violation then
        -- Generate another code if a collision ever occurs.
      end;
    end loop;
    return query select v_id,v_code;
  end loop;
end; $$;
revoke all on function public.admin_generate_invitation_codes(integer) from public;
grant execute on function public.admin_generate_invitation_codes(integer) to authenticated;

-- The auth.users insert and code consumption occur in one transaction.
-- An invalid, missing, or already-used code aborts account creation.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_code text; v_code_id uuid; v_semester integer; v_semester_id uuid;
begin
  v_code := upper(trim(coalesce(new.raw_user_meta_data->>'invitation_code','')));
  if v_code = '' then raise exception 'Invitation code is required'; end if;
  select id into v_code_id from public.invitation_codes
    where code=v_code and used_at is null and used_by is null
    for update;
  if v_code_id is null then raise exception 'Invalid or already used invitation code'; end if;

  update public.invitation_codes set used_at=now(),used_by=new.id where id=v_code_id;
  v_semester := nullif(new.raw_user_meta_data->>'semester_number','')::integer;
  select id into v_semester_id from public.semesters where semester_number=v_semester;
  if v_semester_id is null then raise exception 'Invalid semester selection'; end if;
  insert into public.profiles (id,full_name,semester_id)
    values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),v_semester_id)
    on conflict (id) do update set full_name=excluded.full_name,semester_id=coalesce(excluded.semester_id,profiles.semester_id);
  insert into public.user_roles(user_id,role) values(new.id,'student') on conflict do nothing;
  return new;
end; $$;

-- Return answer key only for questions this authenticated student has attempted.
create or replace function public.get_my_favorites_review()
returns table(question_id bigint,question_text text,options jsonb,selected_option smallint,is_correct boolean,correct_option smallint)
language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  return query
  select q.id,q.question_text,q.options,
    case upper(a.selected_option) when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3 else null end::smallint,
    a.is_correct,
    case when a.id is not null then
      case upper(k.correct_option) when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3
        else case when k.correct_option ~ '^[0-3]$' then k.correct_option::smallint else null end end
    else null end::smallint
  from public.favorites f
  join public.questions q on q.id=f.question_id and q.review_status='approved'
  left join lateral (
    select at.id,at.selected_option,at.is_correct
    from public.attempts at where at.student_id=auth.uid() and at.question_id=q.id
    order by at.attempted_at desc nulls last, at.id desc limit 1
  ) a on true
  left join public.question_keys k on k.question_id=q.id
  where f.student_id=auth.uid()
  order by f.created_at desc;
end; $$;
revoke all on function public.get_my_favorites_review() from public;
grant execute on function public.get_my_favorites_review() to authenticated;

-- Availability count mirrors the eligibility filters used by create_custom_exam.
create or replace function public.count_available_exam_questions(
  p_lecture_ids bigint[],p_source_types text[],p_difficulty text default null
) returns integer language plpgsql security definer set search_path=public as $$
declare v_sem uuid; v_count integer;
begin
  select semester_id into v_sem from public.profiles where id=auth.uid();
  if auth.uid() is null or v_sem is null then raise exception 'Student semester is not assigned'; end if;
  if coalesce(array_length(p_lecture_ids,1),0)=0 then raise exception 'Choose at least one lesson'; end if;
  if exists(select 1 from public.lectures l join public.subjects s on s.id=l.subject_id
    where l.id=any(p_lecture_ids) and (s.semester_id is distinct from v_sem or not s.is_active)) then
    raise exception 'Selected lesson is outside your semester';
  end if;
  select count(*)::integer into v_count from public.questions q
    join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id
    join public.question_keys k on k.question_id=q.id
    where l.id=any(p_lecture_ids) and s.semester_id=v_sem and s.is_active
      and q.review_status='approved' and q.source_type=any(p_source_types)
      and (p_difficulty is null or q.difficulty=p_difficulty);
  return coalesce(v_count,0);
end; $$;
revoke all on function public.count_available_exam_questions(bigint[],text[],text) from public;
grant execute on function public.count_available_exam_questions(bigint[],text[],text) to authenticated;

commit;


-- ---------------------------------------------------------------------------
-- Security policies and study progress
-- ---------------------------------------------------------------------------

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

-- Preserve the existing admin_question_review view definition. PostgreSQL does not
-- allow CREATE OR REPLACE VIEW to remove/reorder/change existing columns (42P16).
-- Fail safely if the current view does not visibly enforce an admin check; do not
-- silently grant access to a potentially exposed answer-key view.
do $view_check$
declare
  v_definition text;
begin
  if to_regclass('public.admin_question_review') is null then
    raise exception 'Required view public.admin_question_review does not exist; migration stopped safely';
  end if;

  select lower(pg_get_viewdef('public.admin_question_review'::regclass, true))
    into v_definition;

  if position('is_admin' in coalesce(v_definition, '')) = 0 then
    raise exception 'Existing admin_question_review view does not show an is_admin() check. Migration stopped safely; inspect the view before changing permissions.';
  end if;
end;
$view_check$;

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


-- ---------------------------------------------------------------------------
-- Compatibility with bigint catalog ids and uuid semesters
-- ---------------------------------------------------------------------------

-- MedQ compatibility migration for the database audited on 2026-11-27.
-- Keeps existing bigint catalog/question IDs, UUID semester IDs, and the separate question_keys table.
-- Run once in Supabase SQL Editor. Does not drop existing user/content tables.
begin;
create extension if not exists pgcrypto;

-- The audited bigint catalog IDs had no column_default. Ensure inserts can generate IDs
-- without changing an existing identity/sequence configuration. These audited tables are empty.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT table_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('subjects','lectures','questions','attempts','favorites')
      AND column_name='id' AND data_type='bigint' AND is_identity='NO' AND column_default IS NULL
  LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY', r.table_name);
  END LOOP;
END $$;

-- Semester records use UUID primary keys in the current database.
alter table public.semesters add column if not exists semester_number integer;
update public.semesters set semester_number = nullif(regexp_replace(name, '[^0-9]', '', 'g'), '')::integer
where semester_number is null and name ~ '[0-9]+';
insert into public.semesters(semester_number,name)
select n, 'Semester '||n from generate_series(1,10) n
where not exists(select 1 from public.semesters s where s.semester_number=n);
create unique index if not exists semesters_number_uidx on public.semesters(semester_number);

-- Existing student/catalog relationships use UUID semester IDs and bigint subject/lecture/question IDs.
alter table public.profiles add column if not exists semester_id uuid references public.semesters(id);
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists preferred_language text not null default 'ar';
alter table public.subjects add column if not exists semester_id uuid references public.semesters(id);
alter table public.subjects add column if not exists is_active boolean not null default true;
alter table public.lectures add column if not exists lecture_order integer not null default 1;
alter table public.questions add column if not exists source_type text not null default 'practice';
alter table public.questions add column if not exists difficulty text not null default 'medium';
alter table public.questions add column if not exists source_reference text;
alter table public.questions add column if not exists created_by uuid references auth.users(id);
alter table public.questions add column if not exists reviewed_by uuid references auth.users(id);
alter table public.questions add column if not exists reviewed_at timestamptz;
alter table public.questions add column if not exists explanation_excerpt text;
alter table public.questions add column if not exists book_id uuid;
alter table public.questions add column if not exists review_status text not null default 'pending';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='questions_book_id_fkey' AND conrelid='public.questions'::regclass) THEN
    ALTER TABLE public.questions ADD CONSTRAINT questions_book_id_fkey FOREIGN KEY(book_id) REFERENCES public.books(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Keep status and review_status aligned for records created by either older or newer code.
update public.questions set review_status = case when status='approved' then 'approved' when status='rejected' then 'rejected' else 'pending' end;
create index if not exists questions_lecture_source_review_idx on public.questions(lecture_id,source_type,review_status);
create index if not exists subjects_semester_idx on public.subjects(semester_id);

-- Book metadata is extended without changing existing storage_path/uploaded_by columns.
alter table public.books add column if not exists semester_id uuid references public.semesters(id);
alter table public.books add column if not exists subject_id bigint references public.subjects(id) on delete set null;
alter table public.books add column if not exists upload_scope text not null default 'whole_book';
alter table public.books add column if not exists source_type text not null default 'practice';
alter table public.books add column if not exists target_questions_per_lesson integer not null default 10;
alter table public.books add column if not exists original_filename text;

-- Existing upload-job table has uploaded_by/file_path/processing_status; add only missing metadata.
alter table public.book_upload_jobs add column if not exists upload_scope text not null default 'whole_book';
alter table public.book_upload_jobs add column if not exists source_type text not null default 'practice';
alter table public.book_upload_jobs add column if not exists target_question_count integer not null default 10;
alter table public.book_upload_jobs add column if not exists lecture_id bigint references public.lectures(id) on delete set null;
alter table public.book_upload_jobs add column if not exists processing_notes text not null default '';
alter table public.book_upload_jobs add column if not exists updated_at timestamptz not null default now();

-- Student-owned support tables use student_id (not user_id) and bigint question IDs.
create table if not exists public.review_schedule (
  id bigserial primary key,
  student_id uuid not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.questions(id) on delete cascade,
  due_at timestamptz not null default now(), interval_days integer not null default 0,
  repetitions integer not null default 0, ease_factor numeric(4,2) not null default 2.50,
  last_result boolean, updated_at timestamptz not null default now(),
  unique(student_id,question_id)
);
create unique index if not exists favorites_student_question_uidx on public.favorites(student_id,question_id);
create unique index if not exists notes_student_question_uidx on public.student_question_notes(student_id,question_id);
alter table public.question_reports add column if not exists reviewed_at timestamptz;

-- Exam tables preserve bigint question IDs.
create table if not exists public.exam_sessions (
  id uuid primary key default gen_random_uuid(), student_id uuid not null references auth.users(id) on delete cascade,
  semester_id uuid not null references public.semesters(id), source_types text[] not null default array['practice']::text[],
  distribution text not null default 'random' check(distribution in ('random','balanced')),
  question_count integer not null check(question_count between 1 and 200),
  time_limit_minutes integer, status text not null default 'in_progress' check(status in ('in_progress','submitted')),
  score integer, submitted_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.exam_session_questions (
  exam_id uuid not null references public.exam_sessions(id) on delete cascade,
  question_id bigint not null references public.questions(id) on delete cascade,
  "position" integer not null, primary key(exam_id,question_id), unique(exam_id,"position")
);
create table if not exists public.exam_answers (
  exam_id uuid not null, question_id bigint not null, student_id uuid not null references auth.users(id) on delete cascade,
  selected_option smallint, is_correct boolean not null default false, answered_at timestamptz not null default now(),
  primary key(exam_id,question_id),
  foreign key(exam_id,question_id) references public.exam_session_questions(exam_id,question_id) on delete cascade
);

-- Safe student-facing view: question text/options only; answer keys remain in question_keys.
create or replace view public.student_questions with (security_invoker=false) as
select q.id,q.lecture_id,l.subject_id,s.semester_id,q.question_text,q.options,q.source_type,q.difficulty,q.created_at
from public.questions q join public.lectures l on l.id=q.lecture_id
join public.subjects s on s.id=l.subject_id join public.profiles p on p.id=auth.uid()
where q.review_status='approved' and s.is_active and s.semester_id=p.semester_id;

create or replace view public.admin_question_review with (security_invoker=false) as
select q.id,q.lecture_id,q.question_text,q.options,q.review_status,q.explanation_excerpt,
case upper(k.correct_option) when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3
 else case when k.correct_option ~ '^[0-3]$' then k.correct_option::integer else null end end as correct_option
from public.questions q left join public.question_keys k on k.question_id=q.id
where public.is_admin();

create or replace view public.admin_question_coverage with (security_invoker=false) as
select s.semester_id,s.name subject_name,l.id lecture_id,l.title lecture_title,
 count(q.id) filter(where q.review_status='approved')::integer published_questions,
 count(q.id) filter(where q.review_status='pending')::integer pending_questions
from public.subjects s join public.lectures l on l.subject_id=s.id left join public.questions q on q.lecture_id=l.id
where public.is_admin() group by s.semester_id,s.name,l.id,l.title;

create or replace function public.medq_option_index(v text) returns smallint
language sql immutable as $$ select case upper(trim(v)) when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3
 when '0' then 0 when '1' then 1 when '2' then 2 when '3' then 3 else null end::smallint $$;

-- Registration sends semester_number; the trigger resolves it to the existing UUID semester key.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_semester uuid; v_number integer;
begin
 v_number := nullif(new.raw_user_meta_data->>'semester_number','')::integer;
 if v_number is null then v_number := nullif(new.raw_user_meta_data->>'semester_id','')::integer; end if;
 if v_number is not null then select id into v_semester from public.semesters where semester_number=v_number and is_active limit 1;
   if v_semester is null then raise exception 'Invalid semester selection'; end if; end if;
 insert into public.profiles(id,full_name,semester_id) values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),v_semester)
 on conflict(id) do update set full_name=excluded.full_name,semester_id=coalesce(profiles.semester_id,excluded.semester_id);
 if not exists(select 1 from public.user_roles where user_id=new.id) then
   insert into public.user_roles(user_id,role) values(new.id,'student');
 end if;
 return new;
end; $$;

create or replace function public.prevent_student_semester_change()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.semester_id is distinct from old.semester_id and auth.uid() is not null and not public.is_admin() then
   raise exception 'Semester assignment can only be changed by an administrator'; end if;
 return new;
end; $$;
drop trigger if exists profiles_lock_student_semester on public.profiles;
create trigger profiles_lock_student_semester before update of semester_id on public.profiles
for each row execute function public.prevent_student_semester_change();

create or replace function public.submit_question_answer(p_question_id bigint,p_selected_option smallint)
returns table(attempt_id bigint,is_correct boolean,correct_option smallint,explanation_excerpt text)
language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid(); v_correct smallint; v_ok boolean; v_attempt bigint; v_exp text;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if p_selected_option not between 0 and 3 then raise exception 'Invalid option'; end if;
 select public.medq_option_index(k.correct_option),coalesce(q.explanation_excerpt,k.explanation,q.source_excerpt)
 into v_correct,v_exp from public.questions q join public.question_keys k on k.question_id=q.id
 join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id
 join public.profiles p on p.id=v_user
 where q.id=p_question_id and q.review_status='approved' and s.semester_id=p.semester_id;
 if not found or v_correct is null then raise exception 'Question unavailable or answer key missing'; end if;
 v_ok:=p_selected_option=v_correct;
 insert into public.attempts(student_id,question_id,selected_option,is_correct)
 values(v_user,p_question_id,substr('ABCD',p_selected_option+1,1),v_ok) returning id into v_attempt;
 insert into public.review_schedule(student_id,question_id,due_at,interval_days,repetitions,ease_factor,last_result,updated_at)
 values(v_user,p_question_id,case when v_ok then now()+interval '1 day' else now() end,case when v_ok then 1 else 0 end,case when v_ok then 1 else 0 end,2.50,v_ok,now())
 on conflict(student_id,question_id) do update set due_at=case when not v_ok then now() else now()+make_interval(days=>least(365,greatest(1,review_schedule.interval_days*2))) end,
 interval_days=case when not v_ok then 1 else least(365,greatest(1,review_schedule.interval_days*2)) end,
 repetitions=case when not v_ok then 0 else review_schedule.repetitions+1 end,last_result=v_ok,updated_at=now();
 return query select v_attempt,v_ok,v_correct,v_exp;
end; $$;

create or replace function public.get_question_book_reference(p_question_id bigint)
returns table(book_title text,source_page integer,source_paragraph text,source_reference text)
language sql security definer set search_path=public as $$
 select coalesce(b.title,q.source_book),q.source_page,q.source_excerpt,q.source_reference
 from public.questions q join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id
 join public.profiles p on p.id=auth.uid() left join public.books b on b.id=q.book_id
 where q.id=p_question_id and q.review_status='approved' and s.semester_id=p.semester_id
$$;

create or replace function public.create_custom_exam(p_lecture_ids bigint[],p_source_types text[],p_question_count integer,p_distribution text default 'random',p_difficulty text default null,p_time_limit_minutes integer default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid(); v_sem uuid; v_exam uuid; v_count integer;
begin
 select semester_id into v_sem from public.profiles where id=v_user;
 if v_user is null or v_sem is null then raise exception 'Student semester is not assigned'; end if;
 if coalesce(array_length(p_lecture_ids,1),0)=0 then raise exception 'Choose at least one lesson'; end if;
 if exists(select 1 from public.lectures l join public.subjects s on s.id=l.subject_id where l.id=any(p_lecture_ids) and (s.semester_id is distinct from v_sem or not s.is_active)) then raise exception 'Selected lesson is outside your semester'; end if;
 select count(*) into v_count from public.questions q join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id
 join public.question_keys k on k.question_id=q.id where l.id=any(p_lecture_ids) and s.semester_id=v_sem and s.is_active
 and q.review_status='approved' and q.source_type=any(p_source_types)
 and (p_difficulty is null or q.difficulty=p_difficulty);
 if v_count<p_question_count then raise exception 'Only % eligible questions are available',v_count; end if;
 insert into public.exam_sessions(student_id,semester_id,source_types,distribution,question_count,time_limit_minutes)
 values(v_user,v_sem,p_source_types,coalesce(p_distribution,'random'),p_question_count,p_time_limit_minutes) returning id into v_exam;
 insert into public.exam_session_questions(exam_id,question_id,"position")
 select v_exam,x.id,row_number() over(order by
   case when p_distribution='balanced' then x.source_rank else null end,
   random())::integer
 from (select q.id,q.lecture_id,row_number() over(partition by q.lecture_id order by random()) as source_rank
   from public.questions q join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id
   join public.question_keys k on k.question_id=q.id where l.id=any(p_lecture_ids) and s.semester_id=v_sem and s.is_active
   and q.review_status='approved' and q.source_type=any(p_source_types)
   and (p_difficulty is null or q.difficulty=p_difficulty)) x
 order by case when p_distribution='balanced' then x.source_rank else null end,random()
 limit p_question_count;
 return v_exam;
end; $$;

create or replace function public.get_custom_exam_questions(p_exam_id uuid)
returns table(question_id bigint,"position" integer,lecture_id bigint,question_text text,options jsonb)
language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from public.exam_sessions e join public.profiles p on p.id=auth.uid() where e.id=p_exam_id and e.student_id=auth.uid() and e.status='in_progress' and e.semester_id=p.semester_id) then raise exception 'Exam unavailable'; end if;
 return query select q.id,esq."position",q.lecture_id,q.question_text,q.options from public.exam_session_questions esq join public.questions q on q.id=esq.question_id where esq.exam_id=p_exam_id order by esq."position";
end; $$;

create or replace function public.submit_custom_exam(p_exam_id uuid,p_answers jsonb)
returns table(total_questions integer,correct_answers integer,incorrect_answers integer,accuracy numeric)
language plpgsql security definer set search_path=public as $$
declare v_total integer; v_correct integer;
begin
 if not exists(select 1 from public.exam_sessions e where e.id=p_exam_id and e.student_id=auth.uid() and e.status='in_progress') then raise exception 'Exam unavailable'; end if;
 if jsonb_typeof(p_answers)<>'array' then raise exception 'Answers must be an array'; end if;
 if exists(select 1 from jsonb_to_recordset(p_answers) as x(question_id bigint,selected_option smallint) where x.selected_option is null or x.selected_option not between 0 and 3) then raise exception 'Invalid selected option'; end if;
 if (select count(*) from jsonb_to_recordset(p_answers) as x(question_id bigint,selected_option smallint)) <> (select count(distinct x.question_id) from jsonb_to_recordset(p_answers) as x(question_id bigint,selected_option smallint)) then raise exception 'Duplicate question answer'; end if;
 insert into public.exam_answers(exam_id,question_id,student_id,selected_option,is_correct)
 select p_exam_id,x.question_id,auth.uid(),x.selected_option,x.selected_option=public.medq_option_index(k.correct_option)
 from jsonb_to_recordset(p_answers) as x(question_id bigint,selected_option smallint)
 join public.exam_session_questions esq on esq.exam_id=p_exam_id and esq.question_id=x.question_id
 join public.question_keys k on k.question_id=x.question_id
 on conflict(exam_id,question_id) do update set selected_option=excluded.selected_option,is_correct=excluded.is_correct,answered_at=now();
 if exists(select 1 from jsonb_to_recordset(p_answers) as x(question_id bigint,selected_option smallint)
 where not exists(select 1 from public.exam_session_questions esq where esq.exam_id=p_exam_id and esq.question_id=x.question_id)) then raise exception 'Answer does not belong to exam'; end if;
 insert into public.attempts(student_id,question_id,selected_option,is_correct)
 select student_id,question_id,substr('ABCD',selected_option+1,1),is_correct
 from public.exam_answers where exam_id=p_exam_id and selected_option is not null;
 select count(*) into v_total from public.exam_session_questions where exam_id=p_exam_id;
 select count(*) into v_correct from public.exam_answers where exam_id=p_exam_id and is_correct;
 update public.exam_sessions set status='submitted',score=v_correct,submitted_at=now() where id=p_exam_id;
 return query select v_total,v_correct,v_total-v_correct,case when v_total=0 then 0::numeric else round(v_correct*100.0/v_total,2) end;
end; $$;

create or replace function public.get_custom_exam_review(p_exam_id uuid)
returns table(question_id bigint,"position" integer,question_text text,options jsonb,selected_option smallint,is_correct boolean,correct_option smallint,explanation_excerpt text)
language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from public.exam_sessions e join public.profiles p on p.id=auth.uid() where e.id=p_exam_id and e.student_id=auth.uid() and e.status='submitted' and e.semester_id=p.semester_id) then raise exception 'Submit exam first'; end if;
 return query select q.id,esq."position",q.question_text,q.options,ea.selected_option,ea.is_correct,public.medq_option_index(k.correct_option),coalesce(q.explanation_excerpt,k.explanation,q.source_excerpt)
 from public.exam_session_questions esq join public.questions q on q.id=esq.question_id join public.question_keys k on k.question_id=q.id
 left join public.exam_answers ea on ea.exam_id=esq.exam_id and ea.question_id=q.id where esq.exam_id=p_exam_id order by esq."position";
end; $$;

create or replace function public.get_due_review_questions(p_limit integer default 30)
returns table(id bigint,lecture_id bigint,question_text text,options jsonb,source_type text,due_at timestamptz)
language sql security definer set search_path=public as $$
 select q.id,q.lecture_id,q.question_text,q.options,q.source_type,rs.due_at from public.review_schedule rs join public.questions q on q.id=rs.question_id
 join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id join public.profiles p on p.id=auth.uid()
 where rs.student_id=auth.uid() and rs.due_at<=now() and s.semester_id=p.semester_id and q.review_status='approved'
 order by rs.due_at limit greatest(1,least(coalesce(p_limit,30),100));
$$;

create or replace function public.get_my_learning_stats()
returns jsonb language sql security definer set search_path=public as $$
 select jsonb_build_object(
 'total_attempts',count(a.id), 'correct_answers',count(a.id) filter(where a.is_correct),
 'incorrect_answers',count(a.id) filter(where not a.is_correct),
 'accuracy',coalesce(round(100.0*count(a.id) filter(where a.is_correct)/nullif(count(a.id),0),2),0),
 'subjects',coalesce((select jsonb_agg(jsonb_build_object('subject',z.name,'accuracy',z.accuracy)) from
 (select s.name,coalesce(round(100.0*count(a2.id) filter(where a2.is_correct)/nullif(count(a2.id),0),2),0) accuracy
 from public.attempts a2 join public.questions q2 on q2.id=a2.question_id join public.lectures l2 on l2.id=q2.lecture_id
 join public.subjects s on s.id=l2.subject_id join public.profiles p2 on p2.id=auth.uid() where a2.student_id=auth.uid() and s.semester_id=p2.semester_id group by s.name) z),'[]'::jsonb))
 from public.attempts a where a.student_id=auth.uid();
$$;

create or replace function public.get_my_wrong_questions(p_subject_id bigint default null)
returns table(question_id bigint,question_text text,options jsonb,your_answer smallint,correct_option smallint,explanation_excerpt text,subject_name text,lecture_title text)
language sql security definer set search_path=public as $$
 select distinct on(q.id) q.id,q.question_text,q.options,public.medq_option_index(a.selected_option),public.medq_option_index(k.correct_option),
 coalesce(q.explanation_excerpt,k.explanation,q.source_excerpt),s.name,l.title
 from public.attempts a join public.questions q on q.id=a.question_id join public.question_keys k on k.question_id=q.id
 join public.lectures l on l.id=q.lecture_id join public.subjects s on s.id=l.subject_id join public.profiles p on p.id=auth.uid()
 where a.student_id=auth.uid() and not a.is_correct and s.semester_id=p.semester_id and (p_subject_id is null or s.id=p_subject_id)
 order by q.id,a.attempted_at desc;
$$;

-- RLS and privileges. Existing policies are retained; these add explicit semester-safe reads/admin writes.
alter table public.semesters enable row level security;
alter table public.exam_sessions enable row level security;
alter table public.exam_session_questions enable row level security;
alter table public.exam_answers enable row level security;
alter table public.review_schedule enable row level security;
drop policy if exists medq_semesters_read on public.semesters;
create policy medq_semesters_read on public.semesters for select to authenticated using(is_active or public.is_admin());
drop policy if exists medq_semesters_admin on public.semesters;
create policy medq_semesters_admin on public.semesters for all to authenticated using(public.is_admin()) with check(public.is_admin());

-- Restrictive guards prevent older permissive catalog policies from exposing other semesters.
drop policy if exists medq_subjects_semester_guard on public.subjects;
create policy medq_subjects_semester_guard on public.subjects as restrictive for select to authenticated
using(public.is_admin() or (is_active and semester_id=(select semester_id from public.profiles where id=auth.uid())));
drop policy if exists medq_lectures_semester_guard on public.lectures;
create policy medq_lectures_semester_guard on public.lectures as restrictive for select to authenticated
using(public.is_admin() or exists(select 1 from public.subjects s join public.profiles p on p.id=auth.uid() where s.id=lectures.subject_id and s.semester_id=p.semester_id and s.is_active));
drop policy if exists medq_exam_sessions_own on public.exam_sessions;
create policy medq_exam_sessions_own on public.exam_sessions for select to authenticated using(student_id=auth.uid() or public.is_admin());
drop policy if exists medq_exam_questions_own on public.exam_session_questions;
create policy medq_exam_questions_own on public.exam_session_questions for select to authenticated using(exists(select 1 from public.exam_sessions e where e.id=exam_id and (e.student_id=auth.uid() or public.is_admin())));
drop policy if exists medq_exam_answers_own on public.exam_answers;
create policy medq_exam_answers_own on public.exam_answers for select to authenticated using((student_id=auth.uid() and exists(select 1 from public.exam_sessions e where e.id=exam_id and e.status='submitted')) or public.is_admin());
drop policy if exists medq_review_schedule_own on public.review_schedule;
create policy medq_review_schedule_own on public.review_schedule for all to authenticated using(student_id=auth.uid()) with check(student_id=auth.uid());

-- Admin read access needed by the admin dashboard; students retain own-row access.
drop policy if exists medq_profiles_admin_read on public.profiles;
create policy medq_profiles_admin_read on public.profiles for select to authenticated using(public.is_admin());
drop policy if exists medq_profiles_admin_update on public.profiles;
create policy medq_profiles_admin_update on public.profiles for update to authenticated using(public.is_admin()) with check(public.is_admin());
drop policy if exists medq_roles_admin_read on public.user_roles;
create policy medq_roles_admin_read on public.user_roles for select to authenticated using(public.is_admin() or user_id=auth.uid());
alter table public.favorites enable row level security;
drop policy if exists medq_favorites_student_guard on public.favorites;
create policy medq_favorites_student_guard on public.favorites as restrictive for all to authenticated
using(student_id=auth.uid()) with check(student_id=auth.uid());
alter table public.student_question_notes enable row level security;
drop policy if exists medq_notes_student_all on public.student_question_notes;
create policy medq_notes_student_all on public.student_question_notes for all to authenticated using(student_id=auth.uid()) with check(student_id=auth.uid());
alter table public.question_reports enable row level security;
drop policy if exists medq_reports_student_insert on public.question_reports;
create policy medq_reports_student_insert on public.question_reports for insert to authenticated with check(student_id=auth.uid());
drop policy if exists medq_reports_student_read on public.question_reports;
create policy medq_reports_student_read on public.question_reports for select to authenticated using(student_id=auth.uid() or public.is_admin());
drop policy if exists medq_reports_admin_update on public.question_reports;
create policy medq_reports_admin_update on public.question_reports for update to authenticated using(public.is_admin()) with check(public.is_admin());

alter table public.books enable row level security;
drop policy if exists medq_books_admin_all on public.books;
create policy medq_books_admin_all on public.books for all to authenticated using(public.is_admin()) with check(public.is_admin());
alter table public.book_upload_jobs enable row level security;
drop policy if exists medq_book_jobs_admin_all on public.book_upload_jobs;
create policy medq_book_jobs_admin_all on public.book_upload_jobs for all to authenticated using(public.is_admin()) with check(public.is_admin());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('medq-books','medq-books',false,52428800,array['application/pdf']),
      ('medq-avatars','medq-avatars',false,5242880,array['image/png','image/jpeg','image/webp'])
on conflict(id) do update set public=false;
drop policy if exists medq_books_admin_storage on storage.objects;
create policy medq_books_admin_storage on storage.objects for all to authenticated
using(bucket_id='medq-books' and public.is_admin()) with check(bucket_id='medq-books' and public.is_admin());
drop policy if exists medq_avatar_read_authenticated on storage.objects;
create policy medq_avatar_read_authenticated on storage.objects for select to authenticated using(bucket_id='medq-avatars');
drop policy if exists medq_avatar_insert_own on storage.objects;
create policy medq_avatar_insert_own on storage.objects for insert to authenticated with check(bucket_id='medq-avatars' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists medq_avatar_update_own on storage.objects;
create policy medq_avatar_update_own on storage.objects for update to authenticated using(bucket_id='medq-avatars' and (storage.foldername(name))[1]=auth.uid()::text) with check(bucket_id='medq-avatars' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists medq_avatar_delete_own on storage.objects;
create policy medq_avatar_delete_own on storage.objects for delete to authenticated using(bucket_id='medq-avatars' and (storage.foldername(name))[1]=auth.uid()::text);

-- Remove the older direct student read policy on questions: students must use the safe view/RPCs.
drop policy if exists "Read approved questions" on public.questions;
drop policy if exists questions_student_read_approved on public.questions;
alter table public.questions enable row level security;
drop policy if exists medq_questions_admin_guard on public.questions;
create policy medq_questions_admin_guard on public.questions as restrictive for all to authenticated
using(public.is_admin()) with check(public.is_admin());

-- Restrict the answer-key table to admins; students receive keys only through the answer RPC/review RPC.
alter table public.question_keys enable row level security;
drop policy if exists medq_question_keys_admin_guard on public.question_keys;
create policy medq_question_keys_admin_guard on public.question_keys as restrictive for all to authenticated using(public.is_admin()) with check(public.is_admin());
revoke all on public.question_keys from anon,authenticated;
grant select,insert,update,delete on public.question_keys to authenticated;
grant select,insert,update,delete on public.questions to authenticated;
-- Existing RLS policy on question_keys is admin-only.
grant select on public.student_questions,public.admin_question_review,public.admin_question_coverage to authenticated;
grant select,insert,update,delete on public.books,public.book_upload_jobs to authenticated;
grant select,insert,update,delete on public.favorites,public.student_question_notes to authenticated;
grant select on public.exam_sessions,public.exam_session_questions,public.exam_answers to authenticated;
grant select,insert,update,delete on public.review_schedule to authenticated;
grant execute on function public.submit_question_answer(bigint,smallint) to authenticated;
grant execute on function public.get_question_book_reference(bigint) to authenticated;
grant execute on function public.create_custom_exam(bigint[],text[],integer,text,text,integer) to authenticated;
grant execute on function public.get_custom_exam_questions(uuid) to authenticated;
grant execute on function public.submit_custom_exam(uuid,jsonb) to authenticated;
grant execute on function public.get_custom_exam_review(uuid) to authenticated;
grant execute on function public.get_due_review_questions(integer) to authenticated;
grant execute on function public.get_my_learning_stats() to authenticated;
grant execute on function public.get_my_wrong_questions(bigint) to authenticated;
revoke all on function public.submit_question_answer(bigint,smallint) from public,anon;
revoke all on function public.get_question_book_reference(bigint) from public,anon;
revoke all on function public.create_custom_exam(bigint[],text[],integer,text,text,integer) from public,anon;
revoke all on function public.get_custom_exam_questions(uuid) from public,anon;
revoke all on function public.submit_custom_exam(uuid,jsonb) from public,anon;
revoke all on function public.get_custom_exam_review(uuid) from public,anon;
revoke all on function public.get_due_review_questions(integer) from public,anon;
revoke all on function public.get_my_learning_stats() from public,anon;
revoke all on function public.get_my_wrong_questions(bigint) from public,anon;

commit;

-- After running: enable these new tables/views in Supabase Data API if your project requires manual exposure.
-- Assign semesters to existing subjects and the existing admin/student profile from the dashboard.

select 'MedQ compatibility v7 installed' as result,
       (select count(*) from public.semesters) as semesters_count,
       (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('submit_question_answer','create_custom_exam','get_custom_exam_review','get_my_wrong_questions')) as core_functions_count;


-- ---------------------------------------------------------------------------
-- Final fix
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- Exam history and wrong-answer cleanup
-- ---------------------------------------------------------------------------

-- MedQ: custom-exam history and safe per-student wrong-answer dismissal.
-- Run once in Supabase SQL Editor as project owner.
BEGIN;

CREATE TABLE IF NOT EXISTS public.wrong_question_dismissals (
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  question_id bigint NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, question_id)
);
ALTER TABLE public.wrong_question_dismissals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wrong_question_dismissals FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_wrong_questions(p_subject_id bigint DEFAULT NULL::bigint)
RETURNS TABLE(
  question_id bigint, question_text text, options jsonb, your_answer smallint,
  correct_option smallint, explanation_excerpt text, subject_name text,
  lecture_title text, subject_id bigint, lecture_id bigint, source_type text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT DISTINCT ON (q.id)
    q.id, q.question_text, q.options,
    public.medq_option_index(a.selected_option),
    public.medq_option_index(k.correct_option),
    COALESCE(q.explanation_excerpt, k.explanation, q.source_excerpt),
    s.name, l.title, s.id, l.id, q.source_type
  FROM public.attempts a
  JOIN public.questions q ON q.id = a.question_id
  JOIN public.question_keys k ON k.question_id = q.id
  JOIN public.lectures l ON l.id = q.lecture_id
  JOIN public.subjects s ON s.id = l.subject_id
  JOIN public.profiles p ON p.id = auth.uid()
  WHERE a.student_id = auth.uid()
    AND NOT a.is_correct
    AND s.semester_id = p.semester_id
    AND (p_subject_id IS NULL OR s.id = p_subject_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.wrong_question_dismissals d
      WHERE d.student_id = auth.uid() AND d.question_id = q.id
        AND d.dismissed_at >= a.attempted_at
    )
  ORDER BY q.id, a.attempted_at DESC NULLS LAST, a.id DESC;
$function$;
REVOKE ALL ON FUNCTION public.get_my_wrong_questions(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_wrong_questions(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.dismiss_my_wrong_questions(
  p_subject_id bigint DEFAULT NULL,
  p_lecture_id bigint DEFAULT NULL,
  p_question_id bigint DEFAULT NULL
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_user uuid := auth.uid(); v_count integer := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_subject_id IS NULL AND p_lecture_id IS NULL AND p_question_id IS NULL THEN
    RAISE EXCEPTION 'Choose a question, lesson, or subject';
  END IF;
  INSERT INTO public.wrong_question_dismissals(student_id, question_id, dismissed_at)
  SELECT DISTINCT v_user, q.id, now()
  FROM public.attempts a
  JOIN public.questions q ON q.id = a.question_id
  JOIN public.lectures l ON l.id = q.lecture_id
  JOIN public.subjects s ON s.id = l.subject_id
  JOIN public.profiles p ON p.id = v_user
  WHERE a.student_id = v_user AND NOT a.is_correct
    AND s.semester_id = p.semester_id
    AND (p_subject_id IS NULL OR s.id = p_subject_id)
    AND (p_lecture_id IS NULL OR l.id = p_lecture_id)
    AND (p_question_id IS NULL OR q.id = p_question_id)
  ON CONFLICT (student_id, question_id)
  DO UPDATE SET dismissed_at = EXCLUDED.dismissed_at;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN RAISE EXCEPTION 'No matching wrong answers were found'; END IF;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.dismiss_my_wrong_questions(bigint,bigint,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_my_wrong_questions(bigint,bigint,bigint) TO authenticated;

-- Numbering is generated by the UI from this newest-first, student-only list.
CREATE OR REPLACE FUNCTION public.get_my_custom_exam_history()
RETURNS TABLE(
  exam_id uuid, submitted_at timestamptz, score integer,
  total_questions integer, lesson_names text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT e.id, e.submitted_at, e.score::integer,
    COUNT(DISTINCT esq.question_id)::integer,
    STRING_AGG(DISTINCT (s.name || ' — ' || l.title), '، ' ORDER BY (s.name || ' — ' || l.title))
  FROM public.exam_sessions e
  JOIN public.exam_session_questions esq ON esq.exam_id = e.id
  JOIN public.questions q ON q.id = esq.question_id
  JOIN public.lectures l ON l.id = q.lecture_id
  JOIN public.subjects s ON s.id = l.subject_id
  WHERE e.student_id = auth.uid() AND e.status = 'submitted'
  GROUP BY e.id, e.submitted_at, e.score
  ORDER BY e.submitted_at ASC NULLS LAST, e.id ASC;
$function$;
REVOKE ALL ON FUNCTION public.get_my_custom_exam_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_custom_exam_history() TO authenticated;

-- Delete only the selected student's saved exam record and its child rows.
-- The independent attempts table is intentionally retained for learning statistics.
CREATE OR REPLACE FUNCTION public.delete_my_custom_exam(p_exam_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.exam_sessions e
    WHERE e.id = p_exam_id AND e.student_id = auth.uid() AND e.status = 'submitted'
  ) THEN RAISE EXCEPTION 'Exam not found or not owned by this user'; END IF;
  DELETE FROM public.exam_answers WHERE exam_id = p_exam_id AND student_id = auth.uid();
  DELETE FROM public.exam_session_questions WHERE exam_id = p_exam_id;
  DELETE FROM public.exam_sessions WHERE id = p_exam_id AND student_id = auth.uid();
  RETURN TRUE;
END;
$function$;
REVOKE ALL ON FUNCTION public.delete_my_custom_exam(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_custom_exam(uuid) TO authenticated;

COMMIT;
