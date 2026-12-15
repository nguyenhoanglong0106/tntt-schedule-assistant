import { breakfastDigest, buildAiInsights } from '@/services/aiInsights'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { deleteSchedule, savePendingAction, getPendingAction, saveSchedule } from '@/services/dataService'
import type { AppData, EventMark, PendingAction, Profile, Schedule, TaskCode } from '@/types'
import { nextWeekdayInWeek, readingBranchForDate, startOfWeek, todayISO, weekLabel } from '@/utils/date'
import { normalizeVi } from '@/utils/normalize'
import { demoEventAction, quickMarkRows } from '@/services/aiDemoEvents'
import { breakfastAnswer, demoAnswer, type AppLink } from '@/services/aiDemoAnswers'
import { createEvents, deleteEvent, eventMarks, listEvents, saveEventMarks } from '@/services/eventService'
import { revertMarks, topicsOf } from '@/services/aiSteps'

type AiResult = { kind:'answer'; text:string; link?:AppLink; message?:string } | { kind:'pending'; action:PendingAction } | { kind:'clarify'; text:string; retry?:boolean } | { kind:'share'; text:string }
export type ChatTurn = { from:'user'|'ai'; text:string }

type Draft = { taskCode:TaskCode; date:string; branchId:string; startTime?:string|null; assigneeIds:string[] }

const dayMap: Record<string,number> = { 't2':1,'thu 2':1,'thu hai':1,'t3':2,'thu 3':2,'thu ba':2,'t5':4,'thu 5':4,'thu nam':4,'cn':0,'chu nhat':0 }

function memberMatches(name:string,data:AppData,branchId?:string){ const n=normalizeVi(name); return data.members.filter(m=>(!branchId||m.branchId===branchId)&&normalizeVi(m.fullName).includes(n)) }
function taskFromText(n:string):TaskCode|undefined{ if(n.includes('doc sach'))return'READING';if(n.includes('ban kem'))return'ICE_CREAM';if(n.includes('van phong'))return'OFFICE_DUTY';return undefined }
function taskMeta(code:TaskCode,data:AppData){return data.taskTypes.find(t=>t.code===code)!}

function demoQuery(message:string,data:AppData):AiResult|null{
  const n=normalizeVi(message); const now=new Date().toISOString().slice(0,10); const week=startOfWeek(now)
  if(n.includes('nganh nao')&&n.includes('doc sach')){const b=readingBranchForDate(week,data.rotation,data.branches);return{kind:'answer',text:b?`Tuần ${weekLabel(week)}, Ngành ${b.name} phụ trách đọc sách.`:'Chưa cấu hình vòng đọc sách.'}}
  if(n.includes('ai ban kem')||n.includes('ai truc van phong')){
    const code=n.includes('ban kem')?'ICE_CREAM':'OFFICE_DUTY'; const sunday=nextWeekdayInWeek(week,0)
    const list=data.schedules.filter(s=>s.date===sunday&&s.taskCode===code)
    if(!list.length)return{kind:'answer',text:`Chủ Nhật ${sunday} chưa có lịch ${taskMeta(code,data).name.toLowerCase()}.`}
    return{kind:'answer',text:list.map(s=>{const b=data.branches.find(x=>x.id===s.branchId);return `${b?.name}: ${s.startTime??''} · ${s.assignees.map(a=>a.label).join(', ')||'chưa phân công'}`}).join('\n')}
  }
  if(n.includes('tuan nay')&&n.includes('lam gi')){
    const branch=data.branches.find(b=>n.includes(normalizeVi(b.name))); if(branch){const list=data.schedules.filter(s=>s.branchId===branch.id&&s.date>=week&&s.date<=nextWeekdayInWeek(week,0));return{kind:'answer',text:list.length?list.map(s=>`${s.date} · ${s.taskName} · ${s.assignees.map(a=>a.label).join(', ')||'chưa phân công'}`).join('\n'):`Ngành ${branch.name} chưa có lịch trong tuần này.`}}
  }
  return null
}

function demoCommand(message:string,data:AppData,profile:Profile):AiResult{
  const n=normalizeVi(message); const taskCode=taskFromText(n)
  if(!taskCode)return{kind:'clarify',text:'(Chế độ demo, chưa nối AI thật) Tôi hiểu được: hỏi lịch hôm nay / ngày mai / tuần sau, soạn tin tuần này, buổi chưa điểm danh, ai siêng nhất, điểm danh nhanh, tạo công tác, và xếp lịch như “T2 An đọc sách”.'}
  const currentWeek=startOfWeek(new Date().toISOString().slice(0,10))
  let branchId=profile.branchId
  for(const b of data.branches) if(n.includes(normalizeVi(b.name))) branchId=b.id
  if(taskCode==='READING') branchId=readingBranchForDate(currentWeek,data.rotation,data.branches)?.id??branchId
  if(!branchId)return{kind:'clarify',text:'Tôi chưa xác định được Ngành phụ trách.'}
  if(profile.role==='BRANCH_SECRETARY')return{kind:'answer',text:'Tài khoản thư ký ngành chỉ xem được lịch, không thay đổi được. Hãy nhờ trưởng ngành nhé.'}
  if(profile.role==='BRANCH_ADMIN'&&branchId!==profile.branchId)return{kind:'answer',text:'Bạn có thể xem lịch Ngành khác nhưng chỉ được chỉnh sửa dữ liệu của Ngành mình.'}

  const drafts:Draft[]=[]
  const dayPattern=/(t2|thứ\s*2|thứ hai|t3|thứ\s*3|thứ ba|t4|thứ\s*4|thứ tư|t5|thứ\s*5|thứ năm|t6|thứ\s*6|thứ sau|t7|thứ\s*7|thứ bay|cn|chủ nhật)\s+([^,.;]+)/iu
  let match:RegExpExecArray|null
  while((match=dayPattern.exec(message))){
    const dayKey=normalizeVi(match[1]).replace(/\s+/g,' '); const weekday=dayMap[dayKey]; if(weekday===undefined)continue
    let segment=match[2].trim(); segment=segment.replace(/đọc sách|bán kem|trực văn phòng|vệ sinh( nhà giáo lý)?/giu,'').trim()
    const time=segment.match(/(\d{1,2})(?:h|:)(\d{2})?\s*(?:đến|toi|-)\s*(\d{1,2})(?:h|:)(\d{2})?/iu)
    let startTime:null|string=null
    if(time){startTime=`${time[1].padStart(2,'0')}:${(time[2]||'00').padStart(2,'0')}`;segment=segment.replace(time[0],'')}
    const branchName=data.branches.find(b=>b.id===branchId)?.name; if(branchName) segment=segment.replace(new RegExp(branchName,'giu'),''); segment=segment.replace(/phụ trách|phu trach|đọc|doc/giu,'').trim()
    const tokens=segment.split(/\s+(?:và|voi|với|\+)\s+/iu).map(s=>s.trim()).filter(Boolean)
    const ids:string[]=[]
    for(const token of tokens){ const hits=memberMatches(token,data,branchId); if(hits.length>1)return{kind:'clarify',text:`Tôi tìm thấy nhiều người phù hợp với “${token}”: ${hits.map(h=>h.fullName).join(', ')}. Vui lòng nói rõ tên.`}; if(hits.length===1)ids.push(hits[0].id) }
    if(!ids.length){const hits=memberMatches(segment,data,branchId);if(hits.length>1)return{kind:'clarify',text:`Có nhiều người phù hợp với “${segment}”: ${hits.map(h=>h.fullName).join(', ')}.`};if(hits.length===1)ids.push(hits[0].id)}
    drafts.push({taskCode,date:nextWeekdayInWeek(currentWeek,weekday),branchId,startTime,assigneeIds:ids})
  }
  if(!drafts.length)return{kind:'clarify',text:'Tôi đã nhận ra công việc nhưng chưa hiểu ngày/người phụ trách. Ví dụ: “T2 Minh Thư đọc sách, T3 Đức”.'}
  const task=taskMeta(taskCode,data); const branch=data.branches.find(b=>b.id===branchId)!
    const lines=drafts.map(d=>{const names=d.assigneeIds.map(id=>data.members.find(m=>m.id===id)?.fullName).filter(Boolean).join(', ')||'chưa xác định người';return `${d.date} · ${d.startTime??''} ${names}`.trim()})
  const action:PendingAction={id:crypto.randomUUID(),intent:'CREATE_ASSIGNMENTS',payload:{drafts},previewTitle:`${task.icon} ${task.name} · Ngành ${branch.name}`,previewLines:[`Tuần ${weekLabel(currentWeek)}`,...lines],status:'PENDING'}
  return{kind:'pending',action}
}

/** The starter questions, answered from the app's data in every mode; null = not one it knows */
export async function answerFromApp(message:string,data:AppData,profile:Profile):Promise<AiResult|null>{
  if(/an sang/.test(normalizeVi(message)))return breakfastAnswer(await breakfastDigest(data,todayISO()))
  // Without signal, the công tác loaded last time still answer the question
  const {events,marks}=await listEvents().catch(()=>({events:data.orgEvents??[],marks:data.orgMarks??[]}))
  return demoAnswer(message,{data,profile,today:todayISO(),events,marks,now:Date.now()})
}

export async function sendAiMessage(message:string,data:AppData,profile:Profile,history:ChatTurn[]=[]):Promise<AiResult>{
  if(isSupabaseConfigured&&supabase){
    const topics=topicsOf(message,history)
    const insights=await buildAiInsights(data,profile,todayISO(),topics).catch(()=>null)
    const{data:result,error}=await supabase.functions.invoke('ai-chat',{body:{message,history,week_start:startOfWeek(todayISO()),insights,topics}})
    if(error){
      // A refusal carries its reason in the response body; error.message only says "non-2xx status code"
      const response=(error as any).context as Response|undefined
      const reason=typeof response?.json==='function'?await response.json().then((b:any)=>String(b?.error??b?.message??'')).catch(()=>''):''
      if(response?.status===401||/unauthorized/i.test(reason||error.message))throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
      throw new Error(response?.status?`AI đang gặp lỗi, bạn thử lại sau ít giây nhé.${reason?` (${reason.slice(0,120)})`:''}`:'Không kết nối được AI. Hãy kiểm tra mạng rồi thử lại.')
    }
    return result as AiResult
  }
  // Questions first (today, next week, group message, unmarked, most diligent), so "chưa điểm danh?" is never taken as marking
  const ans=await answerFromApp(message,data,profile); if(ans)return ans
  const {events}=await listEvents()
  // Công tác (vệ sinh…) and quick attendance are the whole Đoàn's, so no branch is asked for
  const ev=demoEventAction(message,{today:todayISO(),profile,branches:data.branches,members:data.members,events})
  if(ev){if(ev.kind==='pending')await savePendingAction(ev.action);return ev}
  const query=demoQuery(message,data); if(query)return query
  const result=demoCommand(message,data,profile); if(result.kind==='pending')await savePendingAction(result.action); return result
}

/** What to put back for ↩️ Hoàn tác: the server keeps its own copy, the in-app steps bring theirs */
export type Undo={t:'server';id:string}|{t:'local';events?:string[];schedules?:string[];marks?:{eventId:string;before:EventMark[];after:{memberId:string;status:string}[]}}
export const UNDO_FOR_MS=15*60_000
export async function undoAi(u:Undo):Promise<string>{
  if(u.t==='server'){const{data,error}=await supabase!.rpc('undo_ai_action',{p_pending_id:u.id});if(error)throw error;return data?.message??'Đã hoàn tác.'}
  if(u.marks){
    const now=await eventMarks(u.marks.eventId)
    const {restore,remove}=revertMarks(u.marks.before,u.marks.after,now)
    // A công tác made just now goes away as a whole, unless someone else has marked it meanwhile
    if(u.events?.includes(u.marks.eventId)&&remove.length<now.length)throw new Error('Buổi này đã có người điểm danh thêm. Hãy xóa ở trang Công tác nếu cần.')
    await saveEventMarks(u.marks.eventId,restore,remove)
  }
  for(const id of u.events??[]){if(!u.marks&&(await eventMarks(id)).length)throw new Error('Buổi này đã được điểm danh. Hãy xóa ở trang Công tác nếu cần.');await deleteEvent(id)}
  for(const id of u.schedules??[])await deleteSchedule(id)
  return 'Đã hoàn tác, dữ liệu trở lại như trước khi lưu.'
}

export async function confirmAiAction(id:string,data:AppData):Promise<{message:string;undo?:Undo}>{
  if(isSupabaseConfigured&&supabase){const{data:result,error}=await supabase.functions.invoke('ai-confirm-action',{body:{pending_action_id:id}});if(error)throw error;return{message:result.message,undo:result.undo?{t:'server',id}:undefined}}
  const action=await getPendingAction(id);if(!action||action.status!=='PENDING')throw new Error('Yêu cầu xác nhận không còn hiệu lực.')
  const p=action.payload as any
  if(p.workEvents){const events=await createEvents({kind:'WORK',title:p.workEvents.title,startTime:p.workEvents.startTime??null,notes:null,branchIds:p.workEvents.branchIds??null},p.workEvents.dates);return{undo:{t:'local',events},message:`Đã tạo ${p.workEvents.dates.length} buổi công tác "${p.workEvents.title}".`}}
  if(p.mark){const before=await eventMarks(p.mark.eventId);const rows=quickMarkRows(p.mark,data.members,before);await saveEventMarks(p.mark.eventId,rows);return{undo:{t:'local',marks:{eventId:p.mark.eventId,before,after:rows.map(r=>({memberId:r.memberId,status:r.status}))}},message:`Đã lưu điểm danh ${rows.length} người.`}}
  const drafts=(action.payload.drafts??[]) as Draft[]
  const schedules:string[]=[]
  for(const d of drafts){const task=taskMeta(d.taskCode,data);const assignees=d.assigneeIds.map(memberId=>({type:'MEMBER' as const,memberId,label:data.members.find(m=>m.id===memberId)?.fullName??'Không rõ'}));const saved=await saveSchedule({taskTypeId:task.id,taskCode:task.code,taskName:task.name,taskIcon:task.icon,branchId:d.branchId,date:d.date,startTime:d.startTime,status:assignees.length?'ASSIGNED':'UNASSIGNED',notes:null,assignees,reminderOffsets:[180]});schedules.push(saved.id)}
  return{undo:{t:'local',schedules},message:`Đã lưu ${drafts.length} phân công.`}
}
