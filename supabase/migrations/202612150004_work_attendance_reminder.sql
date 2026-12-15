-- Which "nhớ điểm danh công tác" reminder has been sent: 0 none, 1 the same day, 2 the next morning (process-reminders)
alter table public.org_events add column if not exists attendance_reminded smallint not null default 0;

-- Moved to another day or time: remind again at the new time
create or replace function public.reset_org_event_reminder() returns trigger language plpgsql set search_path=public as $$
begin
  new.attendance_reminded := 0;
  return new;
end $$;
drop trigger if exists org_events_reset_reminder on public.org_events;
create trigger org_events_reset_reminder before update of event_date, start_time on public.org_events
  for each row when (old.event_date is distinct from new.event_date or old.start_time is distinct from new.start_time)
  execute function public.reset_org_event_reminder();
