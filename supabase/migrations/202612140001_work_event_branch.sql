-- A work event may belong to one responsible branch. NULL keeps the historical "whole Đoàn" behaviour.
-- Attendance from another branch is an individual helper; the rest of that helper's branch is not expected.
alter table public.org_events
  add column if not exists branch_id uuid references public.branches(id) on delete set null;

create index if not exists org_events_branch_idx on public.org_events(branch_id) where branch_id is not null;

alter table public.org_events drop constraint if exists org_events_work_branch_check;
alter table public.org_events add constraint org_events_work_branch_check
  check (kind = 'WORK' or branch_id is null);

-- A branch leader may mark only their branch and only when that branch is expected.
-- Cross-branch helpers are deliberately managed by Ban điều hành one person at a time.
drop policy if exists org_event_attendance_write on public.org_event_attendance;
create policy org_event_attendance_write on public.org_event_attendance for all to authenticated
  using (
    public.is_super_admin() or (
      branch_id = public.current_branch_id()
      and exists (
        select 1 from public.org_events e
        where e.id = event_id and (e.kind <> 'WORK' or e.branch_id is null or e.branch_id = public.current_branch_id())
      )
    )
  )
  with check (
    public.is_super_admin() or (
      branch_id = public.current_branch_id()
      and exists (select 1 from public.members m where m.id = member_id and m.branch_id = public.current_branch_id())
      and exists (
        select 1 from public.org_events e
        where e.id = event_id and (e.kind <> 'WORK' or e.branch_id is null or e.branch_id = public.current_branch_id())
      )
    )
  );
