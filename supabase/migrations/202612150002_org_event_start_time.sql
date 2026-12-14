alter table public.org_events
  add column if not exists start_time time;
