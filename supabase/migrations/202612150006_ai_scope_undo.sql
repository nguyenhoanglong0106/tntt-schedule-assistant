-- AI: công tác for several branches with a start time, the event's scope checked when confirming, and ↩️ Hoàn tác.

-- What a confirmed AI action replaced, so it can be put back for 15 minutes. Written and read only by the two functions
-- below (no policy on purpose): a user who could edit it would be able to write any row through undo.
create table if not exists public.ai_undo (
  action_id uuid primary key references public.ai_pending_actions(id) on delete cascade,
  user_id uuid not null,
  steps jsonb not null,
  saved_at timestamptz not null default now(),
  undone_at timestamptz
);
alter table public.ai_undo enable row level security;
revoke all on public.ai_undo from anon, authenticated;

create or replace function public.ai_schedule_snapshot(p_id uuid, p_kind text) returns jsonb language sql security definer set search_path=public as $$
  select jsonb_build_object('t',p_kind,'row',to_jsonb(s),
    'assignees',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from assignment_assignees x where x.schedule_id=s.id),
    'reminders',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from reminders x where x.schedule_id=s.id),
    'attendance',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from attendance x where x.schedule_id=s.id),
    'checkins',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from attendance_checkins x where x.schedule_id=s.id))
  from schedules s where s.id=p_id
$$;
revoke execute on function public.ai_schedule_snapshot(uuid,text) from public, anon, authenticated;

-- confirm_ai_pending_action as in 202612040001, plus the above
create or replace function public.confirm_ai_pending_action(p_pending_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.ai_pending_actions%rowtype; operation jsonb; op text; s public.schedules%rowtype; sid uuid; assignee jsonb; reminder jsonb; taskid uuid; bid uuid; sdate date; count_ops int:=0; eid uuid; mark jsonb; mem public.members%rowtype; dates jsonb;
  ev public.org_events%rowtype; undo jsonb:='[]'::jsonb; made jsonb; before jsonb; bids uuid[];
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into p from public.ai_pending_actions where id=p_pending_id for update;
  if not found or p.user_id<>auth.uid() then raise exception 'Pending action not found'; end if;
  if p.status<>'PENDING' or p.expires_at<now() then raise exception 'Pending action expired'; end if;
  for operation in select * from jsonb_array_elements(coalesce(p.payload->'operations','[]'::jsonb)) loop
    op:=operation->>'op';
    if op='CREATE_SCHEDULE' then
      taskid:=(operation->>'task_type_id')::uuid; bid:=(operation->>'branch_id')::uuid; sdate:=(operation->>'date')::date;
      if not public.can_manage_schedule(bid,sdate,taskid) then raise exception 'Permission denied'; end if;
      insert into public.schedules(task_type_id,branch_id,scheduled_date,start_time,status,notes,source,created_by)
      values(taskid,bid,sdate,nullif(operation->>'start_time','')::time,case when jsonb_array_length(coalesce(operation->'assignees','[]'::jsonb))>0 then 'ASSIGNED'::public.schedule_status else 'UNASSIGNED'::public.schedule_status end,operation->>'notes','AI',auth.uid()) returning * into s; sid:=s.id;
      for assignee in select * from jsonb_array_elements(coalesce(operation->'assignees','[]'::jsonb)) loop
        if assignee->>'type'='MEMBER' then insert into public.assignment_assignees(schedule_id,assignee_type,member_id) values(sid,'MEMBER',(assignee->>'id')::uuid); else insert into public.assignment_assignees(schedule_id,assignee_type,class_id) values(sid,'CLASS',(assignee->>'id')::uuid); end if;
      end loop;
      for reminder in select * from jsonb_array_elements(coalesce(operation->'reminders','[]'::jsonb)) loop insert into public.reminders(schedule_id,offset_minutes) values(sid,(reminder#>>'{}')::int) on conflict do nothing; end loop;
      undo:=undo||jsonb_build_object('t','new_schedule','id',sid);
    elsif op='UPDATE_SCHEDULE' then
      select * into s from public.schedules where id=(operation->>'schedule_id')::uuid;
      if not found or not public.can_manage_schedule(s.branch_id,s.scheduled_date,s.task_type_id) then raise exception 'Permission denied'; end if;
      taskid:=coalesce(nullif(operation->>'task_type_id','')::uuid,s.task_type_id); bid:=coalesce(nullif(operation->>'branch_id','')::uuid,s.branch_id); sdate:=coalesce(nullif(operation->>'date','')::date,s.scheduled_date);
      if not public.can_manage_schedule(bid,sdate,taskid) then raise exception 'Permission denied'; end if;
      undo:=undo||public.ai_schedule_snapshot(s.id,'schedule');
      update public.schedules set task_type_id=taskid,branch_id=bid,scheduled_date=sdate,start_time=nullif(operation->>'start_time','')::time,notes=operation->>'notes',status=case when jsonb_array_length(coalesce(operation->'assignees','[]'::jsonb))>0 then 'ASSIGNED'::public.schedule_status else 'UNASSIGNED'::public.schedule_status end,source='AI' where id=s.id;
      delete from public.assignment_assignees where schedule_id=s.id;
      for assignee in select * from jsonb_array_elements(coalesce(operation->'assignees','[]'::jsonb)) loop
        if assignee->>'type'='MEMBER' then insert into public.assignment_assignees(schedule_id,assignee_type,member_id) values(s.id,'MEMBER',(assignee->>'id')::uuid); else insert into public.assignment_assignees(schedule_id,assignee_type,class_id) values(s.id,'CLASS',(assignee->>'id')::uuid); end if;
      end loop;
      delete from public.reminders where schedule_id=s.id;
      for reminder in select * from jsonb_array_elements(coalesce(operation->'reminders','[]'::jsonb)) loop insert into public.reminders(schedule_id,offset_minutes) values(s.id,(reminder#>>'{}')::int) on conflict do nothing; end loop;
    elsif op='DELETE_SCHEDULE' then
      select * into s from public.schedules where id=(operation->>'schedule_id')::uuid;
      if not found or not public.can_manage_schedule(s.branch_id,s.scheduled_date,s.task_type_id) then raise exception 'Permission denied'; end if;
      undo:=undo||public.ai_schedule_snapshot(s.id,'deleted_schedule');
      delete from public.schedules where id=s.id;
    elsif op='MARK_COMPLETED' then
      select * into s from public.schedules where id=(operation->>'schedule_id')::uuid;
      if not found or not public.can_manage_schedule(s.branch_id,s.scheduled_date,s.task_type_id) then raise exception 'Permission denied'; end if;
      undo:=undo||public.ai_schedule_snapshot(s.id,'schedule');
      update public.schedules set status='COMPLETED',completed_at=now(),completed_by=auth.uid(),source='AI' where id=s.id;
    elsif op='CREATE_WORK_EVENTS' then
      -- One công tác per date (a weekly cleaning, a several-day trip); Ban điều hành only, as on the Điểm danh công tác page
      if not public.is_super_admin() then raise exception 'Permission denied'; end if;
      dates:=coalesce(operation->'dates','[]'::jsonb);
      if jsonb_array_length(dates)=0 or jsonb_array_length(dates)>60 then raise exception 'Between 1 and 60 dates'; end if;
      if coalesce(trim(operation->>'title'),'')='' then raise exception 'Missing title'; end if;
      -- No branch named = cả Đoàn; unknown branches are refused by the org_events trigger
      select array_agg(distinct x::uuid) into bids from jsonb_array_elements_text(coalesce(nullif(operation->'branch_ids','null'::jsonb),'[]'::jsonb)) x;
      with ins as (
        insert into public.org_events(kind,title,event_date,start_time,notes,branch_ids,created_by)
        select distinct 'WORK',trim(operation->>'title'),d::date,nullif(operation->>'start_time','')::time,nullif(trim(coalesce(operation->>'notes','')),''),bids,auth.uid()
        from jsonb_array_elements_text(dates) d returning id)
      select jsonb_agg(id) into made from ins;
      undo:=undo||jsonb_build_object('t','new_events','ids',made);
    elsif op='MARK_EVENT_ATTENDANCE' then
      -- Same rights as the attendance sheet: Ban điều hành every branch, a branch leader their own branch's members
      eid:=(operation->>'event_id')::uuid;
      select * into ev from public.org_events where id=eid;
      if not found then raise exception 'Event not found'; end if;
      bids:=case when ev.kind='WORK' and coalesce(cardinality(ev.branch_ids),0)>0 then ev.branch_ids end; -- null = cả Đoàn
      if bids is not null and not public.is_super_admin() and not (public.current_branch_id()=any(bids)) then raise exception 'Permission denied'; end if;
      select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) into before from public.org_event_attendance a where a.event_id=eid;
      -- "cả ngành có mặt": every active member of these branches present first (a mark already there keeps its branch)
      for bid in select x::uuid from jsonb_array_elements_text(coalesce(operation->'all_present_branch_ids','[]'::jsonb)) x loop
        if not (public.is_super_admin() or bid=public.current_branch_id()) then raise exception 'Permission denied'; end if;
        if bids is not null and not (bid=any(bids)) then raise exception 'Ngành này không thuộc phạm vi buổi công tác'; end if;
        insert into public.org_event_attendance(event_id,member_id,branch_id,status,marked_by,marked_at)
        select eid,m.id,m.branch_id,'PRESENT',auth.uid(),now() from public.members m where m.branch_id=bid and m.active
        on conflict(event_id,member_id) do update set status='PRESENT',marked_by=auth.uid(),marked_at=now();
      end loop;
      -- then each named person (vắng / trễ / có phép / có mặt) overrides
      for mark in select * from jsonb_array_elements(coalesce(operation->'marks','[]'::jsonb)) loop
        select * into mem from public.members where id=(mark->>'member_id')::uuid;
        if not found then raise exception 'Member not found'; end if;
        if not (public.is_super_admin() or mem.branch_id=public.current_branch_id()) then raise exception 'Permission denied'; end if;
        if coalesce(mark->>'status','') not in ('PRESENT','LATE','EXCUSED','ABSENT') then raise exception 'Invalid status'; end if;
        -- Helpers from a branch outside the event came or did not; they are never absentees
        if bids is not null and not (mem.branch_id=any(bids)) and mark->>'status' not in ('PRESENT','LATE') then raise exception 'Người hỗ trợ chỉ ghi Có mặt hoặc Trễ'; end if;
        insert into public.org_event_attendance(event_id,member_id,branch_id,status,marked_by,marked_at)
        values(eid,mem.id,mem.branch_id,mark->>'status',auth.uid(),now())
        on conflict(event_id,member_id) do update set status=excluded.status,marked_by=auth.uid(),marked_at=now();
      end loop;
      undo:=undo||jsonb_build_object('t','marks','event_id',eid,'before',before);
    elsif op='UPDATE_READING_ROTATION' then
      if not public.is_super_admin() then raise exception 'Permission denied'; end if;
      undo:=undo||jsonb_build_object('t','rotation','row',(select to_jsonb(c) from public.reading_rotation_config c where singleton_key=1));
      insert into public.reading_rotation_config(singleton_key,start_date,start_branch_id,updated_by) values(1,(operation->>'start_date')::date,(operation->>'start_branch_id')::uuid,auth.uid())
      on conflict(singleton_key) do update set start_date=excluded.start_date,start_branch_id=excluded.start_branch_id,updated_by=auth.uid(),updated_at=now();
    else raise exception 'Unsupported AI operation: %',op;
    end if;
    count_ops:=count_ops+1;
  end loop;
  update public.ai_pending_actions set status='CONFIRMED',confirmed_at=now() where id=p_pending_id;
  insert into public.ai_undo(action_id,user_id,steps) values(p_pending_id,auth.uid(),undo);
  return jsonb_build_object('ok',true,'undo',true,'operations',count_ops,'message',format('Đã lưu %s thay đổi.',count_ops));
end $$;
grant execute on function public.confirm_ai_pending_action(uuid) to authenticated;

-- Puts back what the last AI action changed. Only its owner, within 15 minutes, once.
create or replace function public.undo_ai_action(p_pending_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare u public.ai_undo%rowtype; step jsonb; r jsonb; sid uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into u from public.ai_undo where action_id=p_pending_id for update;
  if not found or u.user_id<>auth.uid() then raise exception 'Không tìm thấy thao tác để hoàn tác'; end if;
  if u.undone_at is not null then raise exception 'Thao tác này đã được hoàn tác'; end if;
  if u.saved_at<now()-interval '15 minutes' then raise exception 'Đã quá 15 phút, không hoàn tác được nữa'; end if;
  for step in select value from jsonb_array_elements(u.steps) with ordinality x(value,n) order by n desc loop
    if step->>'t'='new_schedule' then
      sid:=(step->>'id')::uuid;
      if exists(select 1 from attendance where schedule_id=sid) then raise exception 'Lịch này đã được điểm danh. Hãy xóa ở trang Lịch nếu cần'; end if;
      delete from schedules where id=sid;
    elsif step->>'t' in ('schedule','deleted_schedule') then
      r:=step->'row'; sid:=(r->>'id')::uuid;
      if step->>'t'='schedule' then
        update schedules s set task_type_id=o.task_type_id,branch_id=o.branch_id,scheduled_date=o.scheduled_date,start_time=o.start_time,status=o.status,notes=o.notes,source=o.source,completed_at=o.completed_at,completed_by=o.completed_by
          from jsonb_populate_record(null::schedules,r) o where s.id=sid;
        if not found then raise exception 'Lịch này đã bị xóa sau đó'; end if;
        delete from assignment_assignees where schedule_id=sid; delete from reminders where schedule_id=sid;
      else
        insert into schedules select * from jsonb_populate_record(null::schedules,r);
      end if;
      insert into assignment_assignees select * from jsonb_populate_recordset(null::assignment_assignees,step->'assignees');
      insert into reminders select * from jsonb_populate_recordset(null::reminders,step->'reminders') on conflict do nothing;
      if step->>'t'='deleted_schedule' then
        insert into attendance select * from jsonb_populate_recordset(null::attendance,step->'attendance');
        insert into attendance_checkins select * from jsonb_populate_recordset(null::attendance_checkins,step->'checkins');
      end if;
    elsif step->>'t'='new_events' then
      if exists(select 1 from org_event_attendance where event_id in (select x::uuid from jsonb_array_elements_text(step->'ids') x)) then raise exception 'Buổi này đã được điểm danh. Hãy xóa ở trang Công tác nếu cần'; end if;
      delete from org_events where id in (select x::uuid from jsonb_array_elements_text(step->'ids') x);
    elsif step->>'t'='marks' then
      -- Only marks still as this action left them; whatever someone changed since is kept
      delete from org_event_attendance a where a.event_id=(step->>'event_id')::uuid and a.marked_at=u.saved_at and a.marked_by=u.user_id;
      insert into org_event_attendance select * from jsonb_populate_recordset(null::org_event_attendance,step->'before') on conflict do nothing;
    elsif step->>'t'='rotation' then
      if step->'row'='null'::jsonb then delete from reading_rotation_config where singleton_key=1;
      else update reading_rotation_config c set start_date=o.start_date,start_branch_id=o.start_branch_id from jsonb_populate_record(null::reading_rotation_config,step->'row') o where c.singleton_key=1; end if;
    end if;
  end loop;
  update ai_undo set undone_at=now() where action_id=p_pending_id;
  return jsonb_build_object('ok',true,'message','Đã hoàn tác, dữ liệu trở lại như trước khi lưu.');
end $$;
revoke execute on function public.undo_ai_action(uuid) from public, anon;
grant execute on function public.undo_ai_action(uuid) to authenticated;
