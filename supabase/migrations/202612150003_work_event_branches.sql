-- A work event may belong to several responsible branches. branch_ids NULL keeps meaning the whole Đoàn.
-- branch_id stays as the first of them, so an app version that only knows one branch keeps working.
alter table public.org_events add column if not exists branch_ids uuid[];
update public.org_events set branch_ids = array[branch_id] where branch_id is not null and branch_ids is null;

create or replace function public.sync_org_event_branches() returns trigger language plpgsql set search_path=public as $$
begin
  -- Written by an older app: only branch_id was given or changed
  if tg_op = 'INSERT' then
    if new.branch_ids is null and new.branch_id is not null then new.branch_ids := array[new.branch_id]; end if;
  elsif new.branch_id is distinct from old.branch_id and new.branch_ids is not distinct from old.branch_ids then
    new.branch_ids := case when new.branch_id is null then null else array[new.branch_id] end;
  end if;
  if cardinality(new.branch_ids) = 0 then new.branch_ids := null; end if;
  if exists (select 1 from unnest(new.branch_ids) x where not exists (select 1 from public.branches b where b.id = x)) then
    raise exception 'Unknown branch';
  end if;
  new.branch_id := new.branch_ids[1];
  return new;
end $$;

drop trigger if exists org_events_sync_branches on public.org_events;
create trigger org_events_sync_branches before insert or update of branch_id, branch_ids on public.org_events
  for each row execute function public.sync_org_event_branches();

-- A branch leader may mark only their branch and only when that branch is one of the expected ones.
drop policy if exists org_event_attendance_write on public.org_event_attendance;
create policy org_event_attendance_write on public.org_event_attendance for all to authenticated
  using (
    public.is_super_admin() or (
      branch_id = public.current_branch_id()
      and exists (
        select 1 from public.org_events e
        where e.id = event_id and (e.kind <> 'WORK' or e.branch_ids is null or public.current_branch_id() = any(e.branch_ids))
      )
    )
  )
  with check (
    public.is_super_admin() or (
      branch_id = public.current_branch_id()
      and exists (select 1 from public.members m where m.id = member_id and m.branch_id = public.current_branch_id())
      and exists (
        select 1 from public.org_events e
        where e.id = event_id and (e.kind <> 'WORK' or e.branch_ids is null or public.current_branch_id() = any(e.branch_ids))
      )
    )
  );
