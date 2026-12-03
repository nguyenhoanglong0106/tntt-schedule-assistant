-- The thư ký login (members) can see the Đoàn's công tác, e.g. the weekly vệ sinh, in Lịch and Nhắc việc.
-- Meetings and everyone's attendance stay for leaders and Ban điều hành.
drop policy if exists org_events_read on public.org_events;
create policy org_events_read on public.org_events for select to authenticated using (not public.is_secretary() or kind = 'WORK');
