-- Thành viên & lớp theo năm học (01/09 → 31/08). A person keeps one row in members for life, so their công tác and
-- attendance stay theirs; which branch and class they were in is recorded here once per school year.
create or replace function public.school_year_of(p_date date) returns int language sql immutable as
$$ select extract(year from p_date)::int - case when extract(month from p_date) >= 9 then 0 else 1 end $$;

create table if not exists public.member_years (
  member_id uuid not null references public.members(id) on delete cascade,
  school_year int not null check (school_year between 2000 and 2200),
  branch_id uuid not null references public.branches(id) on delete cascade,
  class_id uuid references public.classes(id) on delete set null,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (member_id, school_year)
);
create index if not exists member_years_year_idx on public.member_years(school_year);

-- Everyone may look; only the trigger below writes
alter table public.member_years enable row level security;
drop policy if exists member_years_read on public.member_years;
create policy member_years_read on public.member_years for select to authenticated using (true);

-- members holds the current class. Every change to it is copied to the current school year only, so the rows of
-- earlier years stay as they were. An import may write the coming year ahead of time (app.school_year); from then on
-- that person's later changes belong to that year too.
create or replace function public.record_member_year() returns trigger language plpgsql security definer set search_path = public as $$
declare y int := coalesce(
  nullif(current_setting('app.school_year', true), '')::int,
  greatest(public.school_year_of((now() at time zone 'Asia/Ho_Chi_Minh')::date), (select max(school_year) from public.member_years where member_id = new.id)));
begin
  insert into public.member_years(member_id, school_year, branch_id, class_id, active)
  values (new.id, y, new.branch_id, new.class_id, new.active)
  on conflict (member_id, school_year) do update
    set branch_id = excluded.branch_id, class_id = excluded.class_id, active = excluded.active, updated_at = now();
  return new;
end $$;
drop trigger if exists members_record_year on public.members;
create trigger members_record_year after insert or update of branch_id, class_id, active on public.members
  for each row execute function public.record_member_year();

-- The classes people are in today are this school year's
insert into public.member_years(member_id, school_year, branch_id, class_id, active)
select id, public.school_year_of((now() at time zone 'Asia/Ho_Chi_Minh')::date), branch_id, class_id, active from public.members
on conflict do nothing;

-- The yearly Excel list, saved all at once or not at all.
-- p_rows: [{id (null = new person), full_name, branch_id, class_name}]; p_leave: people who stop this year
create or replace function public.import_school_year(p_year int, p_rows jsonb, p_leave uuid[] default '{}')
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  r record; cid uuid; added int := 0; kept int := 0; gone int := 0;
  cur int := public.school_year_of((now() at time zone 'Asia/Ho_Chi_Minh')::date);
begin
  if not public.is_super_admin() then raise exception 'Chỉ Ban điều hành được tải danh sách năm học'; end if;
  if p_year is null or p_year not in (cur, cur + 1) then raise exception 'Chỉ tải được danh sách của năm học này hoặc năm học tới'; end if;
  if exists (select 1 from public.member_years where school_year > p_year) then raise exception 'Đã có danh sách của năm học sau'; end if;
  if coalesce(jsonb_typeof(p_rows), '') <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Danh sách trống'; end if;
  if exists (select 1 from jsonb_to_recordset(p_rows) as x(id uuid) where x.id is not null group by x.id having count(*) > 1) then raise exception 'Một người bị chọn ở hai dòng'; end if;
  if exists (select 1 from jsonb_to_recordset(p_rows) as x(id uuid) where x.id = any(p_leave)) then raise exception 'Một người vừa có trong danh sách vừa nghỉ'; end if;

  perform set_config('app.school_year', p_year::text, true);
  for r in select * from jsonb_to_recordset(p_rows) as x(id uuid, full_name text, branch_id uuid, class_name text) loop
    cid := null;
    if btrim(coalesce(r.class_name, '')) <> '' then
      insert into public.classes(branch_id, name) values (r.branch_id, btrim(r.class_name))
      on conflict (branch_id, name) do update set active = true returning id into cid;
    end if;
    if r.id is null then
      if btrim(coalesce(r.full_name, '')) = '' then raise exception 'Có dòng thiếu họ tên'; end if;
      insert into public.members(branch_id, class_id, full_name) values (r.branch_id, cid, btrim(r.full_name));
      added := added + 1;
    else
      update public.members set branch_id = r.branch_id, class_id = cid, active = true where id = r.id;
      if not found then raise exception 'Không tìm thấy thành viên, hãy tải lại trang'; end if;
      kept := kept + 1;
    end if;
  end loop;
  update public.members set active = false where id = any(p_leave) and active;
  get diagnostics gone = row_count;
  perform set_config('app.school_year', '', true);
  return jsonb_build_object('added', added, 'kept', kept, 'gone', gone);
end $$;
revoke execute on function public.import_school_year(int, jsonb, uuid[]) from public, anon;
grant execute on function public.import_school_year(int, jsonb, uuid[]) to authenticated;
