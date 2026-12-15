import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { makeDemoData } from '@/services/demoData'
import { forgetCheckin, rememberCheckin, UNDO_MINUTES, undoTokenFor } from '@/services/myCheckins'
import type { AppData, Attendance, AttendanceStatus, Enrollment, Member, PendingAction, Profile, ReadingRotationConfig, Schedule } from '@/types'
import { normalizeVi } from '@/utils/normalize'
import { isRetiredTask } from '@/utils/kpi'
import { schoolYearOf } from '@/utils/schoolYear'
import { todayISO } from '@/utils/date'
import { listEvents } from '@/services/eventService'

const DEMO_KEY = 'tntt-demo-data-v1'
const DEMO_PROFILE_KEY = 'tntt-demo-profile-v1'
const DEMO_PENDING_KEY = 'tntt-demo-pending-v1'

function readDemo(): AppData {
  const raw = localStorage.getItem(DEMO_KEY)
  // Older demo data predates attendance / self check-in
  if (raw) { const d = JSON.parse(raw); d.attendance ??= []; d.checkins ??= []; d.enrollments ??= demoYears(d); return d }
  const seed = makeDemoData()
  seed.enrollments = demoYears(seed)
  localStorage.setItem(DEMO_KEY, JSON.stringify(seed))
  return seed
}
const demoYears = (d: AppData): Enrollment[] => d.members.map(m => demoYear(m, schoolYearOf(todayISO())))
const demoYear = (m: Member, year: number): Enrollment => ({ memberId: m.id, year, branchId: m.branchId, classId: m.classId ?? null, active: m.active })
/** What the members_record_year trigger does on the server: the person's current class belongs to the current school year */
function recordDemoYear(d: AppData, m: Member, year?: number) {
  const rows = d.enrollments ??= []
  const y = year ?? Math.max(schoolYearOf(todayISO()), ...rows.filter(e => e.memberId === m.id).map(e => e.year))
  d.enrollments = [...rows.filter(e => e.memberId !== m.id || e.year !== y), demoYear(m, y)]
}
/** Former members and classes are kept apart so nothing new is ever offered to them */
const splitFormer = (d: AppData): AppData => ({ ...d, members: d.members.filter(m => m.active), formerMembers: d.members.filter(m => !m.active) })
/** A request returns at most 1000 rows; after a few years the history is longer than that, so read it page by page */
async function allRows(query: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<{ data: any[]; error: any }> {
  const PAGE = 1000, out: any[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1)
    if (error) return { data: out, error }
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return { data: out, error: null }
  }
}
function writeDemo(data: AppData) { localStorage.setItem(DEMO_KEY, JSON.stringify(data)) }

export async function getCurrentProfile(): Promise<Profile | null> {
  if (!isSupabaseConfigured || !supabase) {
    const raw = localStorage.getItem(DEMO_PROFILE_KEY)
    if (raw) return JSON.parse(raw)
    const p: Profile = { id:'demo-super', fullName:'Ban Điều Hành', role:'SUPER_ADMIN', branchId:null }
    localStorage.setItem(DEMO_PROFILE_KEY, JSON.stringify(p))
    return p
  }
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  // No signal is not "signed out": let the caller fall back to the cached profile
  if (userError && isAuthRetryableFetchError(userError)) throw userError
  if (!user) return null
  const { data, error } = await supabase.from('profiles').select('id, full_name, role, branch_id').eq('id', user.id).maybeSingle()
  if (error) throw error
  if (!data) return null
  return { id:data.id, fullName:data.full_name, role:data.role, branchId:data.branch_id }
}

export async function bootstrapProfile(fullName: string): Promise<Profile> {
  if (!supabase) return getCurrentProfile() as Promise<Profile>
  const { data, error } = await supabase.rpc('bootstrap_first_admin', { p_full_name: fullName })
  if (error) throw error
  return { id:data.id, fullName:data.full_name, role:data.role, branchId:data.branch_id }
}

export async function loadAppData(): Promise<AppData> {
  if (!isSupabaseConfigured || !supabase) {
    const data=readDemo()
    const org=await listEvents()
    return {...splitFormer(data),orgEvents:org.events,orgMarks:org.marks}
  }
  const [branchesR, tasksR, membersR, classesR, schedulesR, rotationR, assigneesR, remindersR, notificationsR, taskTimesR, attendanceR, checkinsR, yearsR] = await Promise.all([
    supabase.from('branches').select('id,code,name,color_hex,rotation_index').order('rotation_index'),
    supabase.from('task_types').select('id,code,name,icon').eq('active', true).order('sort_order'),
    allRows((a,b)=>supabase!.from('members').select('id,branch_id,class_id,full_name,active').order('full_name').order('id').range(a,b)),
    supabase.from('classes').select('id,branch_id,name,active').order('name'),
    allRows((a,b)=>supabase!.from('schedules').select('id,task_type_id,branch_id,scheduled_date,start_time,status,notes,created_by,completed_at,completed_by,task_types(code,name,icon)').order('scheduled_date').order('id').range(a,b)),
    supabase.from('reading_rotation_config').select('start_date,start_branch_id').eq('singleton_key', 1).maybeSingle(),
    allRows((a,b)=>supabase!.from('assignment_assignees').select('id,schedule_id,assignee_type,member_id,class_id,members(full_name),classes(name)').order('id').range(a,b)),
    allRows((a,b)=>supabase!.from('reminders').select('schedule_id,offset_minutes').order('id').range(a,b)),
    supabase.from('notifications').select('id,schedule_id,title,body,read_at,created_at').order('created_at',{ascending:false}).limit(50),
    supabase.from('task_type_branch_times').select('task_type_id,branch_id,start_time,fixed_day_of_week'),
    allRows((a,b)=>supabase!.from('attendance').select('schedule_id,member_id,class_id,status,is_substitute').order('id').range(a,b)),
    supabase.from('attendance_checkins').select('id,schedule_id,member_id,checked_in_at').order('checked_in_at'),
    allRows((a,b)=>supabase!.from('member_years').select('member_id,school_year,branch_id,class_id,active').order('school_year').order('member_id').range(a,b)),
  ])
  for (const r of [branchesR,tasksR,membersR,classesR,schedulesR,rotationR,assigneesR,remindersR,notificationsR,taskTimesR]) if (r.error) throw r.error
  // Attendance is optional: until its migration runs the table is missing (PGRST205) and the rest of the app must still load
  if (attendanceR.error && attendanceR.error.code !== 'PGRST205') throw attendanceR.error
  if (attendanceR.error) console.warn('[loadAppData] attendance table missing – run the attendance migration')
  // Same for self check-in until its migration runs
  if (checkinsR.error && checkinsR.error.code !== 'PGRST205') throw checkinsR.error
  // And for the yearly classes
  if (yearsR.error && yearsR.error.code !== 'PGRST205') throw yearsR.error
  const org=await listEvents()
  const assignees = assigneesR.data ?? []
  const reminders = remindersR.data ?? []
  const members = (membersR.data??[]).map((x:any)=>({id:x.id,branchId:x.branch_id,classId:x.class_id,fullName:x.full_name,active:x.active}))
  const classRows = (classesR.data??[]) as any[]
  const toClass = (x:any)=>({id:x.id,branchId:x.branch_id,name:x.name})
  return {
    branches:(branchesR.data??[]).map((x:any)=>({id:x.id,code:x.code,name:x.name,colorHex:x.color_hex,rotationIndex:x.rotation_index})),
    taskTypes:(tasksR.data??[]).map((x:any)=>({id:x.id,code:x.code,name:x.name,icon:x.icon})),
    members:members.filter(m=>m.active),
    formerMembers:members.filter(m=>!m.active),
    classes:classRows.filter(x=>x.active).map(toClass),
    formerClasses:classRows.filter(x=>!x.active).map(toClass),
    enrollments:(yearsR.data??[]).map((x:any)=>({memberId:x.member_id,year:x.school_year,branchId:x.branch_id,classId:x.class_id,active:x.active})),
    schedules:(schedulesR.data??[]).map((x:any)=>({
      id:x.id,taskTypeId:x.task_type_id,taskCode:x.task_types.code,taskName:x.task_types.name,taskIcon:x.task_types.icon,branchId:x.branch_id,date:x.scheduled_date,
      startTime:x.start_time?.slice(0,5)??null,status:x.status,notes:x.notes,createdBy:x.created_by,
      completedAt:x.completed_at,completedBy:x.completed_by,
      assignees:assignees.filter((a:any)=>a.schedule_id===x.id).map((a:any)=>({id:a.id,type:a.assignee_type,memberId:a.member_id,classId:a.class_id,label:a.members?.full_name??a.classes?.name??'Chưa rõ'})),
      reminderOffsets:reminders.filter((r:any)=>r.schedule_id===x.id).map((r:any)=>r.offset_minutes),
    })),
    rotation: rotationR.data ? {startDate:rotationR.data.start_date,startBranchId:rotationR.data.start_branch_id} : {startDate:'',startBranchId:''},
    notifications:(notificationsR.data??[]).map((n:any)=>({id:n.id,scheduleId:n.schedule_id,title:n.title,body:n.body,readAt:n.read_at,createdAt:n.created_at})),
    taskTypeBranchTimes:(taskTimesR.data??[]).map((x:any)=>({taskTypeId:x.task_type_id,branchId:x.branch_id,startTime:x.start_time?.slice(0,5),fixedDayOfWeek:x.fixed_day_of_week})),
    attendance:(attendanceR.data??[]).map((x:any)=>({scheduleId:x.schedule_id,memberId:x.member_id,classId:x.class_id,status:x.status,isSubstitute:x.is_substitute})),
    checkins:(checkinsR.data??[]).map((x:any)=>({id:x.id,scheduleId:x.schedule_id,memberId:x.member_id,checkedInAt:x.checked_in_at})),
    orgEvents:org.events,
    orgMarks:org.marks,
  }
}

export async function saveSchedule(input: Omit<Schedule,'id'> & {id?:string}): Promise<Schedule> {
  if (!isSupabaseConfigured || !supabase) {
    const data=readDemo(); const id=input.id??crypto.randomUUID(); const schedule={...input,id} as Schedule
    const i=data.schedules.findIndex(s=>s.id===id); if(i>=0)data.schedules[i]=schedule;else data.schedules.push(schedule); writeDemo(data); return schedule
  }
  const row={task_type_id:input.taskTypeId,branch_id:input.branchId,scheduled_date:input.date,start_time:input.startTime||null,status:input.status,notes:input.notes||null,source:'MANUAL'}
  const result=input.id ? await supabase.from('schedules').update(row).eq('id',input.id).select().single() : await supabase.from('schedules').insert(row).select().single()
  if(result.error) throw result.error
  const id=result.data.id
  await supabase.from('assignment_assignees').delete().eq('schedule_id',id)
  if(input.assignees.length){
    const rows=input.assignees.map(a=>({schedule_id:id,assignee_type:a.type,member_id:a.type==='MEMBER'?a.memberId:null,class_id:a.type==='CLASS'?a.classId:null}))
    const {error}=await supabase.from('assignment_assignees').insert(rows); if(error)throw error
  }
  await supabase.from('reminders').delete().eq('schedule_id',id)
  if(input.reminderOffsets.length){ const {error}=await supabase.from('reminders').insert(input.reminderOffsets.map(offset_minutes=>({schedule_id:id,offset_minutes}))); if(error)throw error }
  return {...input,id} as Schedule
}

export async function deleteSchedule(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.schedules=d.schedules.filter(s=>s.id!==id);writeDemo(d);return}
  const {error}=await supabase.from('schedules').delete().eq('id',id);if(error)throw error
}

export async function saveTaskTypeBranchTime(taskTypeId:string,branchId:string,startTime:string,fixedDayOfWeek:number|null):Promise<void>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();const i=d.taskTypeBranchTimes.findIndex(x=>x.taskTypeId===taskTypeId&&x.branchId===branchId)
    const row={taskTypeId,branchId,startTime,fixedDayOfWeek}
    if(i>=0)d.taskTypeBranchTimes[i]=row;else d.taskTypeBranchTimes.push(row)
    writeDemo(d);return
  }
  const {error}=await supabase.from('task_type_branch_times').upsert({task_type_id:taskTypeId,branch_id:branchId,start_time:startTime,fixed_day_of_week:fixedDayOfWeek},{onConflict:'task_type_id,branch_id'});if(error)throw error
}
export async function deleteTaskTypeBranchTime(taskTypeId:string,branchId:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.taskTypeBranchTimes=d.taskTypeBranchTimes.filter(x=>!(x.taskTypeId===taskTypeId&&x.branchId===branchId));writeDemo(d);return}
  const {error}=await supabase.from('task_type_branch_times').delete().eq('task_type_id',taskTypeId).eq('branch_id',branchId);if(error)throw error
}
export async function updateTaskType(id:string,name:string,icon:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const t=d.taskTypes.find(x=>x.id===id);if(t)Object.assign(t,{name,icon:icon||'📌'});writeDemo(d);return}
  const {error}=await supabase.from('task_types').update({name,icon:icon||'📌'}).eq('id',id);if(error)throw error
}
/** Hidden rather than deleted, so schedules already made with it keep their name */
export async function deactivateTaskType(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.taskTypes=d.taskTypes.filter(x=>x.id!==id);writeDemo(d);return}
  const {error}=await supabase.from('task_types').update({active:false}).eq('id',id);if(error)throw error
}
export async function createTaskType(name:string,icon:string):Promise<void>{
  const code=name.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/gi,'d').toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'')||'TASK'
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();d.taskTypes.push({id:crypto.randomUUID(),code:`${code}_${Date.now()}`,name,icon});writeDemo(d);return
  }
  const {data:existing,error:se}=await supabase.from('task_types').select('code').ilike('code',`${code}%`)
  if(se)throw se
  const uniqueCode=existing?.some((x:any)=>x.code===code)?`${code}_${Date.now()}`:code
  const {error}=await supabase.from('task_types').insert({code:uniqueCode,name,icon:icon||'📌',active:true,sort_order:100});if(error)throw error
}
export async function saveRotation(rotation:ReadingRotationConfig):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.rotation=rotation;writeDemo(d);return}
  const {error}=await supabase.from('reading_rotation_config').upsert({singleton_key:1,start_date:rotation.startDate,start_branch_id:rotation.startBranchId},{onConflict:'singleton_key'});if(error)throw error
}

export async function savePendingAction(action:PendingAction):Promise<void>{
  if(!isSupabaseConfigured||!supabase){localStorage.setItem(DEMO_PENDING_KEY,JSON.stringify(action));return}
  const {error}=await supabase.from('ai_pending_actions').insert({id:action.id,user_id:(await supabase.auth.getUser()).data.user?.id,intent:action.intent,payload:action.payload,preview_data:{title:action.previewTitle,lines:action.previewLines},status:'PENDING',expires_at:new Date(Date.now()+15*60_000).toISOString()});if(error)throw error
}
export async function getPendingAction(id:string):Promise<PendingAction|null>{
  if(!isSupabaseConfigured||!supabase){const r=localStorage.getItem(DEMO_PENDING_KEY);const a=r?JSON.parse(r):null;return a?.id===id?a:null}
  const {data,error}=await supabase.from('ai_pending_actions').select('*').eq('id',id).maybeSingle();if(error)throw error;if(!data)return null
  return {id:data.id,intent:data.intent,payload:data.payload,previewTitle:data.preview_data?.title??'Xác nhận',previewLines:data.preview_data?.lines??[],status:data.status}
}

export function resetDemo(){ localStorage.removeItem(DEMO_KEY); localStorage.removeItem(DEMO_PENDING_KEY) }

export async function createMember(branchId:string,classId:string|null,fullName:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const m={id:crypto.randomUUID(),branchId,classId,fullName,active:true};d.members.push(m);recordDemoYear(d,m);writeDemo(d);return}
  const {error}=await supabase.from('members').insert({branch_id:branchId,class_id:classId||null,full_name:fullName,active:true});if(error)throw error
}
export async function createClass(branchId:string,name:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const old=(d.formerClasses??[]).find(c=>c.branchId===branchId&&c.name===name);d.formerClasses=(d.formerClasses??[]).filter(c=>c!==old);d.classes.push(old??{id:crypto.randomUUID(),branchId,name});writeDemo(d);return}
  // A class dropped in an earlier year comes back under its own name instead of clashing with it
  const {error}=await supabase.from('classes').upsert({branch_id:branchId,name,active:true},{onConflict:'branch_id,name'});if(error)throw error
}
export async function findOrCreateMemberByName(branchId:string,fullName:string):Promise<{id:string;fullName:string}>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();let m=d.members.find(x=>x.branchId===branchId&&normalizeVi(x.fullName)===normalizeVi(fullName))
    if(!m){m={id:crypto.randomUUID(),branchId,classId:null,fullName,active:true};d.members.push(m);recordDemoYear(d,m);writeDemo(d)}
    else if(!m.active){m.active=true;recordDemoYear(d,m);writeDemo(d)}
    return {id:m.id,fullName:m.fullName}
  }
  // Someone still here comes before a namesake who left
  const {data:existing,error:se}=await supabase.from('members').select('id,full_name,active').eq('branch_id',branchId).ilike('full_name',fullName).order('active',{ascending:false}).limit(1).maybeSingle()
  if(se)throw se
  if(existing&&!existing.active)await restoreMember(existing.id)
  if(existing)return {id:existing.id,fullName:existing.full_name}
  const {data:created,error:ie}=await supabase.from('members').insert({branch_id:branchId,class_id:null,full_name:fullName,active:true}).select('id,full_name').single()
  if(ie)throw ie
  return {id:created.id,fullName:created.full_name}
}
export type MemberDetails = { fullName:string; classId:string|null }
export async function updateMember(id:string,m:MemberDetails):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const x=d.members.find(y=>y.id===id);if(x){Object.assign(x,m);recordDemoYear(d,x)}writeDemo(d);return}
  const {error}=await supabase.from('members').update({full_name:m.fullName,class_id:m.classId}).eq('id',id);if(error)throw error
}
/** One person's mark in a save. `changed`: the leader changed it from what the list showed (unset counts as changed) */
export type Mark=Omit<Attendance,'scheduleId'>&{changed?:boolean}
const toRow=(r:Mark)=>({member_id:r.memberId??null,class_id:r.classId??null,status:r.status,is_substitute:r.isSubstitute,changed:r.changed??true})
/** Saves a schedule's attendance and marks it done (cancelled schedules keep their status).
 *  Two leaders may mark the same schedule: for each person the later *change* wins, and people the leader did not touch
 *  keep the mark they have (the list may still show the default Có mặt). Every change goes into the history.
 *  `seen`: the marks the list showed when opened. Only a substitute removed with ✕ (or an old class-level mark) is
 *  taken off; someone who left the list keeps their mark.
 *  `reviewedCheckins`: the self check-ins the leader saw while marking; saving settles them, so they are removed.
 *  Only those ids, so a check-in that arrives while this save waits offline still shows up for review. */
export async function saveAttendance(scheduleId:string,rows:Mark[],reviewedCheckins:string[]=[],seen:Mark[]=[]):Promise<void>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();d.attendance=[...d.attendance.filter(a=>a.scheduleId!==scheduleId),...rows.map(r=>({...r,scheduleId}))]
    d.checkins=d.checkins.filter(c=>!reviewedCheckins.includes(c.id))
    const s=d.schedules.find(x=>x.id===scheduleId);if(s&&s.status!=='CANCELLED'){s.status='COMPLETED';s.completedAt=new Date().toISOString()}
    writeDemo(d);return
  }
  const {error:re}=await supabase.rpc('save_schedule_attendance',{p_schedule:scheduleId,p_rows:rows.map(toRow),p_seen:seen.map(toRow),p_checkins:reviewedCheckins})
  if(!re)return
  // Until the 202612110001 migration runs the function is missing: save the old way (replace the whole list)
  if(re.code!=='PGRST202')throw re
  const {error:de}=await supabase.from('attendance').delete().eq('schedule_id',scheduleId);if(de)throw de
  if(rows.length){const {error}=await supabase.from('attendance').insert(rows.map(r=>{const {changed:_,...row}=toRow(r);return{schedule_id:scheduleId,...row}}));if(error)throw error}
  const {data:{user}}=await supabase.auth.getUser()
  const {error}=await supabase.from('schedules').update({status:'COMPLETED',completed_at:new Date().toISOString(),completed_by:user?.id??null}).eq('id',scheduleId).neq('status','CANCELLED');if(error)throw error
  if(reviewedCheckins.length){const {error:ce}=await supabase.from('attendance_checkins').delete().in('id',reviewedCheckins);if(ce)throw ce}
}
/** One change of one person's mark: old null = newly marked, new null = taken off the list */
export interface AttendanceChange { targetName:string; oldStatus:AttendanceStatus|null; newStatus:AttendanceStatus|null; oldSubstitute:boolean|null; newSubstitute:boolean|null; by:string|null; at:string }
/** Who marked what on a schedule, newest first. Empty in the demo, and before the 202612110001 migration runs. */
export async function loadAttendanceHistory(scheduleId:string):Promise<AttendanceChange[]>{
  if(!isSupabaseConfigured||!supabase)return[]
  const {data,error}=await supabase.from('attendance_history').select('target_name,old_status,new_status,old_substitute,new_substitute,changed_by_name,changed_at').eq('schedule_id',scheduleId).order('changed_at',{ascending:false}).order('target_name').limit(500)
  if(error){if(error.code==='PGRST205')return[];throw error}
  return(data??[]).map((x:any)=>({targetName:x.target_name,oldStatus:x.old_status,newStatus:x.new_status,oldSubstitute:x.old_substitute,newSubstitute:x.new_substitute,by:x.changed_by_name,at:x.changed_at}))
}
/** A member checks in for a schedule today (thư ký login); the server checks the branch, the day and the time window.
 *  This phone keeps the undo token so it can take the check-in back for a few minutes; the leader gets a push. */
export async function selfCheckIn(scheduleId:string,memberId:string):Promise<void>{
  // Local time, not the server's: the undo button follows this phone's clock (the server still enforces the window)
  const at=new Date().toISOString()
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo()
    if(!d.checkins.some(c=>c.scheduleId===scheduleId&&c.memberId===memberId)){const id=crypto.randomUUID();d.checkins.push({id,scheduleId,memberId,checkedInAt:at});rememberCheckin(id,crypto.randomUUID(),at)}
    writeDemo(d);return
  }
  const {data,error}=await supabase.rpc('self_check_in',{p_schedule:scheduleId,p_member:memberId});if(error)throw error
  if(data?.id)rememberCheckin(data.id,data.undo_token??null,at)
  // Best effort: a push failing (function not deployed, push not set up) must not fail the check-in
  supabase.functions.invoke('notify-checkin',{body:{schedule_id:scheduleId}}).catch(()=>undefined)
}
/** Takes back a check-in this phone made, within the undo window */
export async function undoCheckIn(id:string):Promise<void>{
  const token=undoTokenFor(id)
  if(!token)throw new Error(`Đã quá ${UNDO_MINUTES} phút, không hủy được nữa. Nhờ trưởng ngành xóa giúp.`)
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.checkins=d.checkins.filter(c=>c.id!==id);writeDemo(d);forgetCheckin(id);return}
  const {error}=await supabase.rpc('undo_self_check_in',{p_checkin:id,p_token:token});if(error)throw error
  forgetCheckin(id)
}
/** The leader removes a mistaken or untrue check-in without marking the session */
export async function deleteCheckin(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.checkins=d.checkins.filter(c=>c.id!==id);writeDemo(d);return}
  // RLS silently skips a row the caller may not delete, so ask for it back to tell the difference
  const {data,error}=await supabase.from('attendance_checkins').delete().eq('id',id).select('id');if(error)throw error
  if(!data?.length)throw new Error('Không xóa được lượt check-in này (có thể đã được duyệt hoặc bạn không có quyền). Hãy tải lại trang.')
}
export async function deactivateMember(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const m=d.members.find(x=>x.id===id);if(m){m.active=false;recordDemoYear(d,m)}writeDemo(d);return}
  const {error}=await supabase.from('members').update({active:false}).eq('id',id);if(error)throw error
}
/** Someone who left comes back as the same person, with everything they did before */
export async function restoreMember(id:string,classId?:string|null):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();const m=d.members.find(x=>x.id===id);if(m){m.active=true;if(classId!==undefined)m.classId=classId;recordDemoYear(d,m)}writeDemo(d);return}
  const {error}=await supabase.from('members').update({active:true,...(classId!==undefined?{class_id:classId}:{})}).eq('id',id);if(error)throw error
}
export type YearRow={id:string|null;fullName:string;branchId:string;className:string|null}
/** The yearly Excel list: everyone's branch and class of one school year, saved all at once or not at all. Ban điều hành only */
export async function importSchoolYear(year:number,rows:YearRow[],leave:string[]):Promise<void>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo()
    for(const r of rows){
      let c=r.className?d.classes.find(x=>x.branchId===r.branchId&&x.name===r.className):undefined
      if(r.className&&!c)d.classes.push(c=d.formerClasses?.find(x=>x.branchId===r.branchId&&x.name===r.className)??{id:crypto.randomUUID(),branchId:r.branchId,name:r.className})
      let m=r.id?d.members.find(x=>x.id===r.id):undefined
      if(!m)d.members.push(m={id:crypto.randomUUID(),branchId:r.branchId,fullName:r.fullName,active:true})
      Object.assign(m,{branchId:r.branchId,classId:c?.id??null,active:true});recordDemoYear(d,m,year)
    }
    for(const m of d.members)if(leave.includes(m.id)){m.active=false;recordDemoYear(d,m,year)}
    writeDemo(d);return
  }
  const {error}=await supabase.rpc('import_school_year',{p_year:year,p_rows:rows.map(r=>({id:r.id,full_name:r.fullName,branch_id:r.branchId,class_name:r.className})),p_leave:leave})
  if(error)throw error
}
export async function deactivateClass(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){const d=readDemo();d.formerClasses=[...(d.formerClasses??[]),...d.classes.filter(x=>x.id===id)];d.classes=d.classes.filter(x=>x.id!==id);writeDemo(d);return}
  const {error}=await supabase.from('classes').update({active:false}).eq('id',id);if(error)throw error
}
export function setDemoProfile(profile:Profile){localStorage.setItem(DEMO_PROFILE_KEY,JSON.stringify(profile))}

export async function markNotificationRead(id:string):Promise<void>{ if(!isSupabaseConfigured||!supabase)return; const{error}=await supabase.from('notifications').update({read_at:new Date().toISOString()}).eq('id',id);if(error)throw error }
export async function deleteNotification(id:string):Promise<void>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();d.notifications=d.notifications.filter(n=>n.id!==id);writeDemo(d);return
  }
  const {error}=await supabase.from('notifications').delete().eq('id',id);if(error)throw error
}
export async function deleteReadNotifications():Promise<void>{
  if(!isSupabaseConfigured||!supabase){
    const d=readDemo();d.notifications=d.notifications.filter(n=>!n.readAt);writeDemo(d);return
  }
  const {error}=await supabase.from('notifications').delete().not('read_at','is',null);if(error)throw error
}


export async function copyWeek(sourceWeekStart:string,targetWeekStart:string,branchId:string|null):Promise<number>{
  const data=await loadAppData();const srcEnd=new Date(new Date(`${sourceWeekStart}T12:00:00+07:00`).getTime()+6*86400000).toISOString().slice(0,10)
  const items=data.schedules.filter(s=>s.date>=sourceWeekStart&&s.date<=srcEnd&&(!branchId||s.branchId===branchId)&&s.taskCode!=='READING'&&!isRetiredTask(s.taskCode)&&s.status!=='CANCELLED')
  let count=0
  for(const s of items){
    const offset=Math.round((new Date(`${s.date}T12:00:00+07:00`).getTime()-new Date(`${sourceWeekStart}T12:00:00+07:00`).getTime())/86400000)
    const date=new Date(new Date(`${targetWeekStart}T12:00:00+07:00`).getTime()+offset*86400000).toISOString().slice(0,10)
    const duplicate=data.schedules.some(x=>x.date===date&&x.branchId===s.branchId&&x.taskCode===s.taskCode&&x.startTime===s.startTime)
    if(duplicate)continue
    await saveSchedule({...s,id:undefined,date,status:s.assignees.length?'ASSIGNED':'UNASSIGNED',completedAt:null,completedBy:null})
    count++
  }
  return count
}
