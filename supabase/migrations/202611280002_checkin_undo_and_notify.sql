-- 1) A member can take back their own check-in for 10 minutes (tapped the wrong name…).
--    The thư ký login is shared, so "their own" means the phone that checked in: self_check_in() hands that phone
--    a secret undo token, which nobody can read back (column privileges below), so others on the same login can't undo it.
-- 2) The branch leader gets a push when members check in (notify-checkin Edge Function); checkin_notified_at makes
--    it send only for check-ins newer than the last push, so calling it again sends nothing.
alter table public.attendance_checkins add column if not exists undo_token uuid not null default gen_random_uuid();
revoke select on public.attendance_checkins from anon, authenticated;
grant select (id, schedule_id, member_id, checked_in_at, checked_in_by) on public.attendance_checkins to authenticated;

alter table public.schedules add column if not exists checkin_notified_at timestamptz;

-- Returns { id, checked_in_at, undo_token }; undo_token is null when the person had already checked in (from another phone)
drop function if exists public.self_check_in(uuid, uuid);
create function public.self_check_in(p_schedule uuid, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid;
  v_super boolean := public.is_super_admin();
  s public.schedules%rowtype;
  v_start time;
  v_now timestamp := now() at time zone 'Asia/Ho_Chi_Minh';
  r public.attendance_checkins%rowtype;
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
  returning * into r;
  if found then return jsonb_build_object('id', r.id, 'checked_in_at', r.checked_in_at, 'undo_token', r.undo_token); end if;
  select * into r from public.attendance_checkins where schedule_id = p_schedule and member_id = p_member;
  return jsonb_build_object('id', r.id, 'checked_in_at', r.checked_in_at, 'undo_token', null);
end $$;
grant execute on function public.self_check_in(uuid, uuid) to authenticated;

create or replace function public.undo_self_check_in(p_checkin uuid, p_token uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập'; end if;
  delete from public.attendance_checkins
  where id = p_checkin and undo_token = p_token and checked_in_at > now() - interval '10 minutes';
  if not found then raise exception 'Không hủy được nữa (đã quá 10 phút hoặc trưởng ngành đã duyệt). Nhờ trưởng ngành xóa giúp.'; end if;
end $$;
grant execute on function public.undo_self_check_in(uuid, uuid) to authenticated;
