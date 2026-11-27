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
