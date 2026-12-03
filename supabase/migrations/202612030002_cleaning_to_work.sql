-- Vệ sinh Nhà Giáo Lý is now the whole Đoàn's job, organised as công tác (Điểm danh công tác);
-- branches no longer schedule it. Past cleaning keeps its attendance and diligence points.
update public.task_types set active = false where code = 'CLEANING';

-- Cleaning that has not happened yet is removed so it isn't duplicated by the công tác.
-- Anything already completed, marked or checked into is kept, even if dated today.
delete from public.schedules s
where s.task_type_id in (select id from public.task_types where code = 'CLEANING')
  and s.scheduled_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
  and s.status <> 'COMPLETED'
  and not exists (select 1 from public.attendance a where a.schedule_id = s.id)
  and not exists (select 1 from public.attendance_checkins c where c.schedule_id = s.id);
