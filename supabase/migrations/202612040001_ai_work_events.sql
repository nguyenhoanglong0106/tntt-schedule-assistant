-- AI can create công tác (Ban điều hành) and quickly mark công tác / meeting attendance (Ban điều hành: every branch;
-- a branch leader: their own branch), through the same preview-then-confirm flow as schedules.
-- Same function as before plus CREATE_WORK_EVENTS and MARK_EVENT_ATTENDANCE.
create or replace function public.confirm_ai_pending_action(p_pending_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.ai_pending_actions%rowtype; operation jsonb; op text; s public.schedules%rowtype; sid uuid; assignee jsonb; reminder jsonb; taskid uuid; bid uuid; sdate date; count_ops int:=0; eid uuid; mark jsonb; mem public.members%rowtype; dates jsonb;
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
    elsif op='UPDATE_SCHEDULE' then
      select * into s from public.schedules where id=(operation->>'schedule_id')::uuid;
      if not found or not public.can_manage_schedule(s.branch_id,s.scheduled_date,s.task_type_id) then raise exception 'Permission denied'; end if;
      taskid:=coalesce(nullif(operation->>'task_type_id','')::uuid,s.task_type_id); bid:=coalesce(nullif(operation->>'branch_id','')::uuid,s.branch_id); sdate:=coalesce(nullif(operation->>'date','')::date,s.scheduled_date);
      if not public.can_manage_schedule(bid,sdate,taskid) then raise exception 'Permission denied'; end if;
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
      delete from public.schedules where id=s.id;
    elsif op='MARK_COMPLETED' then
      select * into s from public.schedules where id=(operation->>'schedule_id')::uuid;
      if not found or not public.can_manage_schedule(s.branch_id,s.scheduled_date,s.task_type_id) then raise exception 'Permission denied'; end if;
      update public.schedules set status='COMPLETED',completed_at=now(),completed_by=auth.uid(),source='AI' where id=s.id;
    elsif op='CREATE_WORK_EVENTS' then
      -- One công tác per date (a weekly cleaning, a several-day trip); Ban điều hành only, as on the Điểm danh công tác page
      if not public.is_super_admin() then raise exception 'Permission denied'; end if;
      dates:=coalesce(operation->'dates','[]'::jsonb);
      if jsonb_array_length(dates)=0 or jsonb_array_length(dates)>60 then raise exception 'Between 1 and 60 dates'; end if;
      if coalesce(trim(operation->>'title'),'')='' then raise exception 'Missing title'; end if;
      insert into public.org_events(kind,title,event_date,notes,created_by)
      select distinct 'WORK',trim(operation->>'title'),d::date,nullif(trim(coalesce(operation->>'notes','')),''),auth.uid()
      from jsonb_array_elements_text(dates) d;
    elsif op='MARK_EVENT_ATTENDANCE' then
      -- Same rights as the attendance sheet: Ban điều hành every branch, a branch leader their own branch's members
      eid:=(operation->>'event_id')::uuid;
      if not exists(select 1 from public.org_events where id=eid) then raise exception 'Event not found'; end if;
      -- "cả ngành có mặt": every active member of these branches present first (a mark already there keeps its branch)
      for bid in select x::uuid from jsonb_array_elements_text(coalesce(operation->'all_present_branch_ids','[]'::jsonb)) x loop
        if not (public.is_super_admin() or bid=public.current_branch_id()) then raise exception 'Permission denied'; end if;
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
        insert into public.org_event_attendance(event_id,member_id,branch_id,status,marked_by,marked_at)
        values(eid,mem.id,mem.branch_id,mark->>'status',auth.uid(),now())
        on conflict(event_id,member_id) do update set status=excluded.status,marked_by=auth.uid(),marked_at=now();
      end loop;
    elsif op='UPDATE_READING_ROTATION' then
      if not public.is_super_admin() then raise exception 'Permission denied'; end if;
      insert into public.reading_rotation_config(singleton_key,start_date,start_branch_id,updated_by) values(1,(operation->>'start_date')::date,(operation->>'start_branch_id')::uuid,auth.uid())
      on conflict(singleton_key) do update set start_date=excluded.start_date,start_branch_id=excluded.start_branch_id,updated_by=auth.uid(),updated_at=now();
    else raise exception 'Unsupported AI operation: %',op;
    end if;
    count_ops:=count_ops+1;
  end loop;
  update public.ai_pending_actions set status='CONFIRMED',confirmed_at=now() where id=p_pending_id;
  return jsonb_build_object('ok',true,'operations',count_ops,'message',format('Đã lưu %s thay đổi.',count_ops));
end $$;
grant execute on function public.confirm_ai_pending_action(uuid) to authenticated;
