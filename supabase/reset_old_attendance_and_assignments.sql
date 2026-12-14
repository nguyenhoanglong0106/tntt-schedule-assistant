-- XOA TOAN BO DIEM DANH VA LICH PHAN CONG CU
-- Chay toan bo file nay trong Supabase SQL Editor. Tac vu khong the hoan tac.
-- Giu lai tai khoan, thanh vien, nganh, cong tac/su kien va cuoc hop.
do $$
declare
  v_schedules bigint;
  v_assignees bigint;
  v_attendance bigint;
  v_checkins bigint;
  v_event_attendance bigint;
  v_reminders bigint;
  v_schedule_notifications bigint;
  v_schedule_logs bigint;
begin
  select count(*) into v_schedules from public.schedules;
  select count(*) into v_assignees from public.assignment_assignees;
  select count(*) into v_attendance from public.attendance;
  select count(*) into v_checkins from public.attendance_checkins;
  select count(*) into v_event_attendance from public.org_event_attendance;
  select count(*) into v_reminders from public.reminders;
  select count(*) into v_schedule_notifications from public.notifications where schedule_id is not null;
  select count(*) into v_schedule_logs from public.activity_logs where entity_type = 'SCHEDULE';

  raise notice 'Truoc khi xoa: schedules=%, assignments=%, attendance=%, checkins=%, event_attendance=%, reminders=%, schedule_notifications=%, schedule_logs=%',
    v_schedules, v_assignees, v_attendance, v_checkins, v_event_attendance, v_reminders, v_schedule_notifications, v_schedule_logs;

  delete from public.org_event_attendance;

  -- Cascades to assignments, attendance, check-ins, reminders, and schedule notifications.
  delete from public.schedules;

  -- Schedule deletes are audited by a trigger; remove those historical schedule records too.
  delete from public.activity_logs where entity_type = 'SCHEDULE';

  select count(*) into v_schedules from public.schedules;
  select count(*) into v_assignees from public.assignment_assignees;
  select count(*) into v_attendance from public.attendance;
  select count(*) into v_checkins from public.attendance_checkins;
  select count(*) into v_event_attendance from public.org_event_attendance;
  select count(*) into v_reminders from public.reminders;
  select count(*) into v_schedule_notifications from public.notifications where schedule_id is not null;
  select count(*) into v_schedule_logs from public.activity_logs where entity_type = 'SCHEDULE';

  raise notice 'Sau khi xoa: schedules=%, assignments=%, attendance=%, checkins=%, event_attendance=%, reminders=%, schedule_notifications=%, schedule_logs=%',
    v_schedules, v_assignees, v_attendance, v_checkins, v_event_attendance, v_reminders, v_schedule_notifications, v_schedule_logs;
end
$$;
