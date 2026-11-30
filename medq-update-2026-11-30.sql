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
