-- Meeting attendance now lives with the meeting (Họp tháng & tài liệu); the other page keeps only công tác.
-- Deleting a meeting keeps its attendance for the year-end report; it just loses the link.
alter table public.org_events add column if not exists meeting_id uuid references public.meetings(id) on delete set null;
-- At most one attendance event per meeting
create unique index if not exists org_events_meeting_idx on public.org_events(meeting_id) where meeting_id is not null;

-- Meetings created on the attendance page before the move become real meetings, keeping their attendance.
-- Safe to run again: only unlinked ones are touched.
do $$
declare e record; mid uuid;
begin
  for e in select * from public.org_events where kind = 'MEETING' and meeting_id is null loop
    insert into public.meetings (title, meeting_date, notes, created_by, created_at)
    values (e.title, e.event_date, e.notes, e.created_by, e.created_at)
    returning id into mid;
    update public.org_events set meeting_id = mid where id = e.id;
  end loop;
end $$;

-- Every existing meeting gets its attendance, so branch leaders can mark it right away
insert into public.org_events (kind, title, event_date, meeting_id, created_by)
select 'MEETING', m.title, m.meeting_date, m.id, m.created_by
from public.meetings m
where not exists (select 1 from public.org_events e where e.meeting_id = m.id);
