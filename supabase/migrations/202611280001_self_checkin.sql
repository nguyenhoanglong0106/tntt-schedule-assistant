-- Self check-in: a member says "I took part" through the branch's thư ký login; the branch leader reviews it.
-- A check-in is only a claim: it earns no points until the leader saves attendance, which turns it into a real
-- attendance row and removes the check-in. Rejecting it = marking the person absent (or removing them), or deleting it.
create table if not exists public.attendance_checkins (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.schedules(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_in_by uuid references auth.users(id) default auth.uid(),
  constraint attendance_checkins_unique unique (schedule_id, member_id)
);
create index if not exists attendance_checkins_schedule_idx on public.attendance_checkins(schedule_id);

alter table public.attendance_checkins enable row level security;
-- The branch's own accounts (leader and thư ký) and Ban điều hành see them
create policy attendance_checkins_read on public.attendance_checkins for select to authenticated using (
  public.is_super_admin() or exists (
    select 1 from public.schedules s join public.profiles p on p.id = auth.uid()
    where s.id = schedule_id and s.branch_id = p.branch_id
  )
);
-- Only the leader removes one (current_branch_id() is null for a thư ký); there is no insert/update policy:
-- check-ins are only created through self_check_in() below, which checks the rules
create policy attendance_checkins_delete on public.attendance_checkins for delete to authenticated using (
  public.is_super_admin() or exists (select 1 from public.schedules s where s.id = schedule_id and s.branch_id = public.current_branch_id())
);

-- Opens 60 minutes before the start (VN time) and stays open until the end of that day.
-- Any active member of the schedule's branch may check in: someone not assigned shows up as a substitute for review.
create or replace function public.self_check_in(p_schedule uuid, p_member uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid;
  v_super boolean := public.is_super_admin();
  s public.schedules%rowtype;
  v_start time;
  v_now timestamp := now() at time zone 'Asia/Ho_Chi_Minh';
  v_at timestamptz;
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập'; end if;
  select * into s from public.schedules where id = p_schedule;
  if not found then raise exception 'Không tìm thấy công việc này, hãy tải lại trang'; end if;
  select branch_id into v_branch from public.profiles where id = auth.uid();
  if not v_super and v_branch is distinct from s.branch_id then raise exception 'Chỉ check-in được công việc của ngành mình'; end if;
  if s.status = 'CANCELLED' then raise exception 'Công việc này đã bị hủy'; end if;
  if not exists (select 1 from public.members m where m.id = p_member and m.active and m.branch_id = s.branch_id) then
    raise exception 'Thành viên không thuộc ngành của công việc này';
  end if;
  if s.scheduled_date <> v_now::date then raise exception 'Chỉ check-in được trong ngày diễn ra công việc'; end if;
  v_start := coalesce(s.start_time, (select t.start_time from public.task_type_branch_times t where t.task_type_id = s.task_type_id and t.branch_id = s.branch_id), '00:00');
  if v_now < s.scheduled_date + v_start - interval '60 minutes' then
    raise exception 'Chưa tới giờ check-in (mở lúc %)', to_char(s.scheduled_date + v_start - interval '60 minutes', 'HH24:MI');
  end if;
  if exists (select 1 from public.attendance a where a.schedule_id = p_schedule and a.member_id = p_member and a.status in ('PRESENT', 'LATE')) then
    raise exception 'Trưởng ngành đã xác nhận bạn có mặt buổi này rồi';
  end if;

  insert into public.attendance_checkins (schedule_id, member_id) values (p_schedule, p_member)
  on conflict (schedule_id, member_id) do nothing
  returning checked_in_at into v_at;
  return coalesce(v_at, (select checked_in_at from public.attendance_checkins where schedule_id = p_schedule and member_id = p_member));
end $$;
grant execute on function public.self_check_in(uuid, uuid) to authenticated;
