-- Two leaders marking the same schedule: for each person, whoever changed their mark last wins; a save leaves alone
-- the people its leader did not touch. Every change is kept in a history.
-- The app used to delete the whole schedule's attendance and insert its own list: the later save also wiped people
-- the other leader had added (a substitute…), two saves at the same moment failed on the unique keys, and nobody
-- could see afterwards who had marked what.

-- 1) History: one row per change of one person's mark. A save is one transaction, so its rows share changed_at.
--    Names are copied in, so the history still reads right after an account or a member is renamed or removed.
create table if not exists public.attendance_history (
  id bigint generated always as identity primary key,
  schedule_id uuid not null references public.schedules(id) on delete cascade,
  member_id uuid,
  class_id uuid,
  target_name text not null,
  old_status text,
  new_status text,
  old_substitute boolean,
  new_substitute boolean,
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
create index if not exists attendance_history_schedule_idx on public.attendance_history(schedule_id, changed_at desc);

alter table public.attendance_history enable row level security;
-- Leaders and Ban điều hành read it (like meeting attendance, not the thư ký login); only the trigger below writes it
drop policy if exists attendance_history_read on public.attendance_history;
create policy attendance_history_read on public.attendance_history for select to authenticated using (not public.is_secretary());
revoke insert, update, delete on public.attendance_history from anon, authenticated;

create or replace function public.log_attendance_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.attendance%rowtype := coalesce(new, old);
  v_name text;
begin
  if tg_op = 'UPDATE' and old.status = new.status and old.is_substitute = new.is_substitute then return null; end if;
  -- Deleting a schedule, member or class takes its attendance with it: that is not someone changing a mark
  if not exists (select 1 from public.schedules where id = r.schedule_id) then return null; end if;
  v_name := coalesce((select full_name from public.members where id = r.member_id), (select name from public.classes where id = r.class_id));
  if v_name is null then return null; end if;
  insert into public.attendance_history(schedule_id, member_id, class_id, target_name, old_status, new_status, old_substitute, new_substitute, changed_by, changed_by_name)
  values (r.schedule_id, r.member_id, r.class_id, v_name,
          case when tg_op <> 'INSERT' then old.status end, case when tg_op <> 'DELETE' then new.status end,
          case when tg_op <> 'INSERT' then old.is_substitute end, case when tg_op <> 'DELETE' then new.is_substitute end,
          auth.uid(), (select full_name from public.profiles where id = auth.uid()));
  return null;
end $$;

drop trigger if exists attendance_history_log on public.attendance;
create trigger attendance_history_log after insert or update or delete on public.attendance
  for each row execute function public.log_attendance_change();

-- 2) Saving, person by person:
--   * nobody marked them yet                          -> the saver's mark (the list starts everyone as Có mặt)
--   * already marked, and the saver changed them       -> the saver's mark: the later change wins
--     ("changed": the status differs from what the list showed when opened)
--   * already marked, and the saver did not touch them -> left as it is. The list may have been opened before another
--     leader saved, showing the default Có mặt: saving it must not undo their Vắng.
--   Marks are written only when they differ, so the history shows real changes.
--   Taken off only: a substitute the saver saw and removed with ✕, and old class-level marks (now marked per person).
--   Someone who left the list (moved class, left the branch, taken off the assignment) keeps their mark and points.
-- One transaction with the schedule row locked, so two saves at the same moment run one after the other.
create or replace function public.save_schedule_attendance(p_schedule uuid, p_rows jsonb, p_seen jsonb, p_checkins uuid[] default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.schedules%rowtype;
  r jsonb;
  cur public.attendance%rowtype;
  v_member uuid;
  v_class uuid;
  v_status text;
  v_sub boolean;
  v_changed boolean;
  sent text[] := '{}';
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập'; end if;
  select * into s from public.schedules where id = p_schedule for update;
  if not found then raise exception 'Không tìm thấy công việc này, hãy tải lại trang'; end if;
  -- coalesce: current_branch_id() is null for the thư ký login, and "not null" would let it through
  if not (public.is_super_admin() or coalesce(s.branch_id = public.current_branch_id(), false)) then
    raise exception 'Bạn không có quyền điểm danh công việc này';
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_member := nullif(r->>'member_id', '')::uuid;
    v_class := nullif(r->>'class_id', '')::uuid;
    v_status := r->>'status';
    v_sub := coalesce((r->>'is_substitute')::boolean, false);
    v_changed := coalesce((r->>'changed')::boolean, true);
    if v_member is null and v_class is null then continue; end if;
    sent := sent || coalesce(v_member, v_class)::text;
    select * into cur from public.attendance a
      where a.schedule_id = p_schedule and (a.member_id = v_member or a.class_id = v_class) limit 1;
    if not found then
      insert into public.attendance(schedule_id, member_id, class_id, status, is_substitute, marked_by, marked_at)
      values (p_schedule, v_member, v_class, v_status, v_sub, auth.uid(), now());
    elsif v_changed and (cur.status is distinct from v_status or cur.is_substitute is distinct from v_sub) then
      update public.attendance set status = v_status, is_substitute = v_sub, marked_by = auth.uid(), marked_at = now() where id = cur.id;
    end if;
  end loop;

  delete from public.attendance a using jsonb_array_elements(coalesce(p_seen, '[]'::jsonb)) as e(v)
   where a.schedule_id = p_schedule
     and coalesce(a.member_id, a.class_id)::text = coalesce(v->>'member_id', v->>'class_id')
     and not (coalesce(a.member_id, a.class_id)::text = any(sent))
     and (a.is_substitute or a.class_id is not null);

  if s.status <> 'CANCELLED' then
    update public.schedules set status = 'COMPLETED', completed_at = now(), completed_by = auth.uid() where id = p_schedule;
  end if;
  -- The self check-ins the leader reviewed in this list are settled by it
  delete from public.attendance_checkins where schedule_id = p_schedule and id = any(coalesce(p_checkins, '{}'));
end $$;

revoke all on function public.save_schedule_attendance(uuid, jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.save_schedule_attendance(uuid, jsonb, jsonb, uuid[]) to authenticated;
