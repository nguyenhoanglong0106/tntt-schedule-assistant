-- Họp & công tác: Ban điều hành creates an event (a meeting or a work day) and marks every member, branch by branch.
-- Only Ban điều hành creates events; branch leaders can help mark their own branch. Exported to Excel for the year-end report.
create table if not exists public.org_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('MEETING', 'WORK')),
  title text not null,
  event_date date not null,
  notes text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists org_events_date_idx on public.org_events(event_date desc);

create table if not exists public.org_event_attendance (
  event_id uuid not null references public.org_events(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  -- The member's branch on that day, so moving to another branch later does not rewrite old reports
  branch_id uuid not null references public.branches(id),
  status text not null check (status in ('PRESENT', 'LATE', 'EXCUSED', 'ABSENT')),
  marked_by uuid references auth.users(id) default auth.uid(),
  marked_at timestamptz not null default now(),
  primary key (event_id, member_id)
);
create index if not exists org_event_attendance_member_idx on public.org_event_attendance(member_id);

alter table public.org_events enable row level security;
alter table public.org_event_attendance enable row level security;

-- Safe to run again (policies are recreated)
drop policy if exists org_events_read on public.org_events;
drop policy if exists org_events_write on public.org_events;
drop policy if exists org_event_attendance_read on public.org_event_attendance;
drop policy if exists org_event_attendance_write on public.org_event_attendance;

-- Only Ban điều hành creates, edits and deletes events
create policy org_events_read on public.org_events for select to authenticated using (not public.is_secretary());
create policy org_events_write on public.org_events for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());
create policy org_event_attendance_read on public.org_event_attendance for select to authenticated using (not public.is_secretary());
-- Ban điều hành marks every branch; a branch leader helps mark their own branch's members only
-- (current_branch_id() is null for Ban điều hành and the thư ký login)
create policy org_event_attendance_write on public.org_event_attendance for all to authenticated
  using (public.is_super_admin() or branch_id = public.current_branch_id())
  with check (public.is_super_admin() or (
    branch_id = public.current_branch_id()
    and exists (select 1 from public.members m where m.id = member_id and m.branch_id = public.current_branch_id())
  ));
