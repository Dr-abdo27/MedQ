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
