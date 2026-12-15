<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import ConfirmActionSheet from '@/components/ConfirmActionSheet.vue'
import { useAiChat, type ChatMessage } from '@/composables/useAiChat'
import { useApp } from '@/composables/useApp'
import { answerFromApp, confirmAiAction, sendAiMessage, undoAi, UNDO_FOR_MS, type Undo } from '@/services/aiService'
import { ASSIGN_TASKS, branchesIn, candidates, findPeople, hasBegun, nextOpenDate, outsidersOf, parseWhen, personAnswer, type Candidate } from '@/services/aiSteps'
import { saveSchedule } from '@/services/dataService'
import { suggestionsFor, type Suggestion } from '@/services/aiSuggestions'
import { isNetworkError } from '@/services/attendanceOutbox'
import type { AttendanceStatus, Branch, Member, OrgEvent, PendingAction, TaskType } from '@/types'
import { dmw, markPreview, parseAbsentees, parseTime, quickMarkRows } from '@/services/aiDemoEvents'
import { createEvents, eventMarks, listEvents, saveEventMarks } from '@/services/eventService'
import { normalizeVi } from '@/utils/normalize'
import { addDays, nextWeekdayInWeek, startOfWeek, weekLabel, todayISO } from '@/utils/date'
import { eventBranchIds, eventScopeLabel, isScoped } from '@/utils/eventScope'
const {state,refresh,readOnly}=useApp();const {messages,reset,history}=useAiChat()
const text=ref('');const busy=ref(false);const pending=ref<PendingAction|null>(null);const listening=ref(false);const copied=ref<number|null>(null);const chat=ref<HTMLElement|null>(null);const input=ref<HTMLTextAreaElement|null>(null)
// A new chat (only the greeting): the suggestions are laid out under it, from the top, instead of the scrolling row
const fresh=computed(()=>messages.value.length===1&&!busy.value)
const scrollDown=(smooth=true)=>nextTick(()=>chat.value?.scrollTo({top:fresh.value?0:chat.value.scrollHeight,behavior:smooth?'smooth':'auto'}))
onMounted(async()=>{scrollDown(false);await refresh();scrollDown(false)})
// The chat only renders once data has loaded, so also scroll when it first appears
watch(chat,el=>{if(el)scrollDown(false)})
watch([()=>messages.value.length,busy],()=>scrollDown())

const add=(m:ChatMessage)=>messages.value.push({...m,at:Date.now()})
const time=(at?:number)=>at?new Date(at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',hour12:false}):''
// Group consecutive messages from the same side, like messaging apps: avatar and time only on the last one
const lastOfGroup=(i:number)=>messages.value[i+1]?.from!==messages.value[i].from

const suggestions=computed(()=>suggestionsFor(state.profile?.role))

function pick(s:Suggestion){
  if(busy.value)return
  // Another button while a step-by-step flow waits means "never mind", not an answer to it
  flow.value=null
  if(s.steps==='create')startCreate()
  else if(s.steps==='mark')startMark()
  else if(s.steps==='person')startPerson()
  else if(s.steps==='assign')startAssign()
  else ask(s.q)
}
function show(r:{kind:string;text:string;link?:{label:string;to:string};message?:string},retry?:string){
  add({from:'ai',text:r.text,share:r.kind==='share',link:r.link,retry})
  if(r.message)add({from:'ai',text:r.message,share:true})
}
async function ask(q:string){
  if(!state.data||!state.profile)return
  pending.value=null;plan.value=null;busy.value=true;add({from:'user',text:q})
  try{
    const r=await answerFromApp(q,state.data,state.profile)
    if(r&&r.kind!=='pending')show(r)
    else add({from:'ai',text:'Tôi chưa trả lời được câu này. Bạn gõ câu hỏi bên dưới nhé.'})
  }catch(e:any){add({from:'ai',text:`⚠️ ${isNetworkError(e)?'Không có mạng, chưa xem được.':(e?.message??'Không tải được dữ liệu')}`})}
  finally{busy.value=false}
}

// ── Step by step, in the app (not the AI), with buttons in the chat ─────────
//   🛠️ Tạo công tác:    name → day & hour → branches → điểm danh luôn? (only once it has begun) → preview → confirm
//   ✅ Điểm danh nhanh: pick a recent công tác or meeting → người vắng / hỗ trợ / Đủ → preview → confirm
//   👤 Xem một người:   name → classes, attendance and points by school year
//   🙋 Xếp người:       job → branch → who did it least → preview → confirm
// Everyone in scope starts present; the people named override.
type Mark={memberId:string;status:AttendanceStatus}
type Draft={title:string;dates:string[];time:string|null;branchIds:string[]|null}
type Flow={step:'title'}|{step:'when';title:string}|{step:'time';title:string;dates:string[]}|{step:'branches';title:string;dates:string[];time:string|null;picked:string[]}|{step:'absent';draft:Draft}
  |{step:'pick';events:OrgEvent[];labels:string[]}|{step:'marks';event:OrgEvent}
  |{step:'person'}|{step:'task';tasks:TaskType[];labels:string[]}|{step:'assignBranch';task:TaskType;branches:Branch[]}|{step:'assignees';task:TaskType;branch:Branch;date:string;people:Candidate[];labels:string[];picked:string[]}
const flow=ref<Flow|null>(null)
const PLACEHOLDER:Record<Flow['step'],string>={title:'Nhập tên công tác…',when:'Ngày, giờ, vd: CN này 19:30',time:'Giờ, vd: 19:30',branches:'Chọn ngành ở trên…',absent:'Người vắng, vd: An, Bình trễ',marks:'Người vắng, vd: An, Bình trễ',pick:'Bấm chọn buổi ở trên…',person:'Nhập tên, vd: Hoàng Long',task:'Bấm chọn việc ở trên…',assignBranch:'Bấm chọn ngành ở trên…',assignees:'Chọn người ở trên…'}
type Plan={t:'event';draft:Draft|null;event:OrgEvent|null;branchIds:string[];marks:Mark[]|null}|{t:'assign';task:TaskType;branch:Branch;date:string;people:Member[]}
const plan=ref<Plan|null>(null)
const LOCAL='LOCAL_STEPS'
const ALL_PRESENT='✅ Đủ, không ai vắng';const ONLY_CREATE='⏭️ Chỉ tạo, chưa điểm danh';const WHOLE='⛪ Cả Đoàn';const DONE='✔️ Xong';const NO_TIME='Không ghi giờ'
/** A công tác about to be created, seen as an event so the same scope rules apply */
const asEvent=(d:Draft):OrgEvent=>({id:'',kind:'WORK',title:d.title,date:d.dates[0],startTime:d.time,notes:null,createdAt:'',branchIds:d.branchIds})
const scopeIds=(event?:OrgEvent)=>{const p=state.profile,d=state.data;if(!p||!d)return[];const allowed=event?eventBranchIds(event,d.branches):d.branches.map(b=>b.id);return p.role==='SUPER_ADMIN'?allowed:allowed.filter(id=>id===p.branchId)}
const scopeText=(event:OrgEvent)=>`${eventScopeLabel(event,state.data?.branches??[])} mặc định có mặt`
const askAbsent=(event:OrgEvent)=>`Nhập tên người vắng, cách nhau bằng dấu phẩy. Ai trễ hoặc có phép thì thêm chữ “trễ” / “có phép” sau tên (vd: An, Bình trễ, Chi có phép).${isScoped(event)?' Người ngành khác đến phụ: “Long hỗ trợ”.':''}`
function begin(label:string){pending.value=null;plan.value=null;add({from:'user',text:label})}
// Choices that are ticked one after another until "Xong"
const multi=computed(()=>flow.value?.step==='branches'||flow.value?.step==='assignees')
const isPicked=(c:string)=>(flow.value?.step==='branches'||flow.value?.step==='assignees')&&flow.value.picked.includes(c)
function choose(c:string){
  const f=flow.value
  if(f&&(f.step==='branches'||f.step==='assignees')&&c!==WHOLE&&c!==DONE){f.picked=f.picked.includes(c)?f.picked.filter(x=>x!==c):[...f.picked,c];return}
  send(c===DONE&&f&&'picked' in f?(f.picked.map(x=>x.split(' · ')[0]).join(', ')||DONE):c)
}
function startCreate(){
  if(state.profile?.role!=='SUPER_ADMIN')return
  if(busy.value)return
  begin('🛠️ Tạo công tác');flow.value={step:'title'}
  add({from:'ai',text:'Tên công tác là gì? (vd: Vệ sinh Nhà Giáo Lý)\nGõ “hủy” để dừng.'})
  nextTick(()=>input.value?.focus())
}
function startPerson(){
  begin('👤 Xem một người');flow.value={step:'person'}
  add({from:'ai',text:'Bạn muốn xem ai? Nhập tên, vd: Hoàng Long.'})
  nextTick(()=>input.value?.focus())
}
function startAssign(){
  const d=state.data;if(!d)return
  begin('🙋 Xếp người')
  const tasks=ASSIGN_TASKS.map(code=>d.taskTypes.find(t=>t.code===code)).filter(Boolean) as TaskType[]
  const labels=tasks.map(t=>`${t.icon} ${t.name}`)
  flow.value={step:'task',tasks,labels}
  add({from:'ai',text:'Xếp người cho việc gì? Tôi gợi ý người ít được giao việc đó nhất trong 60 ngày.',choices:labels})
}
/** After the job and branch are known: the next open day and who to ask */
function offerPeople(task:TaskType,branch:Branch){
  const d=state.data!;const date=nextOpenDate(d,task.code,branch.id,todayISO())
  if(!date){flow.value=null;add({from:'ai',text:task.code==='READING'?`Ngành ${branch.name} chưa có ngày đọc sách nào còn trống trong 6 tuần tới.`:`${task.name} của ngành ${branch.name} đã có người trong 6 tuần tới.`,link:{label:'📅 Mở Lịch',to:'/calendar'}});return}
  const people=candidates(d,task.code,branch.id,date).slice(0,8)
  if(!people.length){flow.value=null;add({from:'ai',text:`Ngành ${branch.name} chưa có thành viên nào.`,link:{label:'👥 Mở Thành viên',to:'/people'}});return}
  const labels=people.map(c=>`${c.member.fullName} · ${c.count} lần${c.last?`, gần nhất ${dmw(c.last)}`:''}${c.busy?' · tuần này đã có việc':''}`)
  flow.value={step:'assignees',task,branch,date,people,labels,picked:[]}
  add({from:'ai',text:`${task.icon} ${task.name} · ngành ${branch.name} · ${dmw(date)}\nChọn một hoặc nhiều người rồi bấm Xong. Người ít được giao nhất ở trên.`,choices:[...labels,DONE]})
}
async function startMark(){
  if(busy.value||!state.profile)return
  begin('✅ Điểm danh nhanh');busy.value=true
  try{
    const {events,marks}=await listEvents();const today=todayISO()
    const done=(e:OrgEvent)=>marks.some(m=>m.eventId===e.id&&scopeIds(e).includes(m.branchId))
    // Last three weeks, not marked first, newest first
    if(state.profile?.role!=='SUPER_ADMIN'){add({from:'ai',text:'Ngành điểm danh lịch phân công trong mục Điểm danh, không điểm danh công tác hoặc họp.'});return}
    const list=events.filter(e=>e.date<=today&&e.date>=addDays(today,-21)&&scopeIds(e).length).sort((a,b)=>Number(done(a))-Number(done(b))||b.date.localeCompare(a.date)).slice(0,6)
    if(!list.length){add({from:'ai',text:'Chưa có buổi công tác hay họp nào trong 3 tuần qua để điểm danh.'});return}
    const labels=list.map(e=>`${e.kind==='MEETING'?'📁':'🛠️'} ${e.title} · ${dmw(e.date)}${done(e)?' · ✓ đã điểm danh':''}`)
    flow.value={step:'pick',events:list,labels}
    add({from:'ai',text:'Bạn điểm danh buổi nào? Bấm chọn bên dưới.',choices:labels})
  }catch(e:any){add({from:'ai',text:`⚠️ ${e?.message??'Không tải được danh sách buổi'}`})}
  finally{busy.value=false}
}
const absentStep=(event:OrgEvent)=>`${scopeText(event)}. ${askAbsent(event)}`
function preview(title:string,lines:string[]){
  pending.value={id:crypto.randomUUID(),intent:LOCAL,payload:{},status:'PENDING',previewTitle:title,previewLines:lines}
  add({from:'ai',text:'Vui lòng kiểm tra bản xem trước và xác nhận.'})
}
const draftLines=(x:Draft)=>{
  const same=(state.data?.orgEvents??[]).filter(e=>e.kind==='WORK'&&x.dates.includes(e.date)&&normalizeVi(e.title)===normalizeVi(x.title))
  return[`“${x.title}” · ${x.dates.map(dmw).join(', ')}${x.time?` · ${x.time}`:''}`,`Ngành: ${eventScopeLabel(asEvent(x),state.data?.branches??[])}`,...(same.length?[`⚠️ Đã có buổi cùng tên ngày ${same.map(e=>dmw(e.date)).join(', ')}`]:[])]
}
function stepAnswer(q:string){
  const d=state.data;const f=flow.value;if(!d||!f)return
  add({from:'user',text:q});text.value=''
  const n=normalizeVi(q);const today=todayISO()
  const again=(text:string,choices?:string[])=>add({from:'ai',text,choices})
  if(/^(huy|thoi|dung)$/.test(n)){flow.value=null;add({from:'ai',text:'Đã hủy, chưa lưu gì.'});return}
  if(f.step==='person'){
    const hits=findPeople(q,d)
    if(!hits.length){again(`Tôi chưa tìm thấy “${q}”. Bạn nhập lại tên giúp tôi nhé.`);return}
    if(hits.length>1&&!hits.every(h=>h.fullName===hits[0].fullName)){again(`Có ${hits.length} người khớp “${q}”. Bạn chọn một người nhé.`,hits.slice(0,8).map(h=>h.fullName));return}
    flow.value=null
    for(const h of hits)add({from:'ai',text:personAnswer(h,d,today)})
    return
  }
  if(f.step==='task'){
    const i=f.labels.indexOf(q);const task=f.tasks[i>=0?i:Number(n)-1]??f.tasks.find(t=>n.includes(normalizeVi(t.name)))
    if(!task){again('Bạn bấm chọn một việc trong danh sách nhé.',f.labels);return}
    const own=state.profile?.role==='SUPER_ADMIN'?null:d.branches.find(b=>b.id===state.profile?.branchId)
    if(own){offerPeople(task,own);return}
    flow.value={step:'assignBranch',task,branches:d.branches}
    again('Ngành nào?',d.branches.map(b=>b.name))
    return
  }
  if(f.step==='assignBranch'){
    const id=branchesIn(q,f.branches)[0];const branch=f.branches.find(b=>b.id===id)
    if(!branch){again('Bạn bấm chọn một ngành nhé.',f.branches.map(b=>b.name));return}
    offerPeople(f.task,branch);return
  }
  if(f.step==='assignees'){
    const typed=q.split(/[,;]|\s+và\s+/iu).map(x=>normalizeVi(x)).filter(Boolean)
    const people=f.picked.length?f.labels.flatMap((l,i)=>f.picked.includes(l)?[f.people[i].member]:[]):typed.flatMap(x=>{const hits=findPeople(x,d).filter(m=>m.active&&m.branchId===f.branch.id);return hits.length===1?hits:[]})
    if(!people.length){again('Bạn chọn ít nhất một người nhé.',[...f.labels,DONE]);return}
    flow.value=null;plan.value={t:'assign',task:f.task,branch:f.branch,date:f.date,people}
    preview('🙋 Xếp người',[`${f.task.icon} ${f.task.name} · ngành ${f.branch.name}`,dmw(f.date),...people.map(m=>`👤 ${m.fullName}`)])
    return
  }
  if(f.step==='title'){
    const title=q.replace(/^\s*(tạo\s+)?(buổi\s+)?(công tác\s*)?/iu,'').replace(/^[:\-\s]+/,'').trim().slice(0,200)
    if(!title){again('Bạn nhập tên công tác giúp tôi nhé.');return}
    flow.value={step:'when',title}
    const sat=nextWeekdayInWeek(today,6),sun=nextWeekdayInWeek(today,0)
    again(`Công tác “${title}” ngày nào, mấy giờ?\nBấm chọn hoặc gõ, vd: “CN này 19:30”, “20/12 và 27/12 lúc 7h”, “mỗi Chủ nhật đến hết tháng 2”.`,[...new Set([`Hôm nay ${dmw(today)}`,`Ngày mai ${dmw(addDays(today,1))}`,...[sat,sun].filter(x=>x>addDays(today,1)).map(dmw)])])
    return
  }
  const askBranches=(title:string,dates:string[],time:string|null)=>{
    flow.value={step:'branches',title,dates,time,picked:[]}
    again(`${dates.map(dmw).join(', ')}${time?` · ${time}`:''}.\nNgành nào tham gia? Chọn một hoặc nhiều ngành rồi bấm Xong.`,[WHOLE,...d.branches.map(b=>b.name),DONE])
  }
  if(f.step==='when'){
    const r=parseWhen(q,today);if('error' in r){again(r.error);return}
    if(r.time){askBranches(f.title,r.dates,r.time);return}
    flow.value={step:'time',title:f.title,dates:r.dates}
    again('Mấy giờ bắt đầu? Bấm chọn hoặc gõ, vd: 18:45.',['07:00','17:30','19:00','19:30',NO_TIME])
    return
  }
  if(f.step==='time'){
    const time=parseTime(n);if(!time&&!/^(khong|ko|k)\b/.test(n)){again('Bạn gõ giờ như 19:30, hoặc bấm “Không ghi giờ”.',['07:00','17:30','19:00','19:30',NO_TIME]);return}
    askBranches(f.title,f.dates,time);return
  }
  if(f.step==='branches'){
    const named=f.picked.length?d.branches.filter(b=>f.picked.includes(b.name)).map(b=>b.id):branchesIn(q,d.branches)
    const whole=q===WHOLE||/ca doan|tat ca|het/.test(n)
    if(!whole&&!named.length){again('Bạn chọn ít nhất một ngành, hoặc Cả Đoàn.',[WHOLE,...d.branches.map(b=>b.name),DONE]);f.picked=[];return}
    const draft:Draft={title:f.title,dates:f.dates,time:f.time,branchIds:whole||named.length===d.branches.length?null:named}
    // Attendance can only be taken once it has begun, for one day at a time
    if(draft.dates.length===1&&hasBegun(draft.dates[0],draft.time)){
      flow.value={step:'absent',draft}
      again(`Buổi này đã tới giờ, bạn điểm danh luôn không?\n${absentStep(asEvent(draft))}`,[ALL_PRESENT,ONLY_CREATE]);return
    }
    flow.value=null;plan.value={t:'event',draft,event:null,branchIds:[],marks:null}
    preview('🛠️ Tạo công tác',draftLines(draft));return
  }
  if(f.step==='pick'){
    const i=f.labels.indexOf(q);const k=i>=0?i:Number(n)-1
    const event=f.events[k];if(!event){again('Bạn bấm chọn một buổi trong danh sách nhé.',f.labels);return}
    flow.value={step:'marks',event}
    again(`${event.kind==='MEETING'?'📁 Họp':'🛠️ Công tác'} “${event.title}” · ${dmw(event.date)}.\n${absentStep(event)}`,[ALL_PRESENT])
    return
  }
  // Who was absent or helped: a button, "đủ" / "không", or names
  const draft=f.step==='absent'?f.draft:null;const event=f.step==='marks'?f.event:asEvent(f.draft)
  const allowed=scopeIds(event);const outsiders=isScoped(event)?outsidersOf(event,d.members):[]
  let marks:Mark[]|null
  if(q===ONLY_CREATE||(draft&&/^(khong|ko|k|chua|khong can|khong diem danh)$/.test(n)))marks=null
  else if(q===ALL_PRESENT||/^(du|du het|co mat het|ca doan co mat|khong ai vang|khong ai)$/.test(n))marks=[]
  else{
    const r=parseAbsentees(q,d.members.filter(m=>allowed.includes(m.branchId)),outsiders);if('error' in r){again(r.error,draft?[ALL_PRESENT,ONLY_CREATE]:[ALL_PRESENT]);return}
    marks=r.marks
  }
  flow.value=null;plan.value={t:'event',draft,event:draft?null:event,branchIds:allowed,marks}
  preview(!draft?'📋 Điểm danh':marks?'🛠️ Tạo công tác & điểm danh':'🛠️ Tạo công tác',[
    ...(draft?draftLines(draft):[`“${event.title}” · ${dmw(event.date)}`]),
    ...(marks?markPreview(allowed,marks,d.branches,d.members,outsiders.map(m=>m.id)):['Chưa điểm danh. Điểm danh sau bằng nút ✅ Điểm danh nhanh.'])])
}
async function confirmSteps():Promise<{message:string;undo?:Undo}>{
  const d=state.data,p=plan.value;if(!d||!p)return{message:''}
  if(p.t==='assign'){
    const saved=await saveSchedule({taskTypeId:p.task.id,taskCode:p.task.code,taskName:p.task.name,taskIcon:p.task.icon,branchId:p.branch.id,date:p.date,startTime:null,status:'ASSIGNED',notes:null,assignees:p.people.map(m=>({type:'MEMBER' as const,memberId:m.id,label:m.fullName})),reminderOffsets:[180],createdBy:state.profile?.id})
    return{message:`Đã xếp ${p.people.map(m=>m.fullName).join(', ')} ${p.task.name.toLowerCase()} ngày ${dmw(p.date)}.`,undo:{t:'local',schedules:[saved.id]}}
  }
  const created=p.draft?await createEvents({kind:'WORK',title:p.draft.title,startTime:p.draft.time,notes:null,branchIds:p.draft.branchIds},p.draft.dates):[]
  const made=p.draft?`Đã tạo ${created.length>1?`${created.length} buổi `:''}công tác “${p.draft.title}”`:''
  if(!p.marks)return{message:`${made}.`,undo:{t:'local',events:created}}
  const id=p.event?.id??created[0];const before=p.event?await eventMarks(id):[]
  const rows=quickMarkRows({allBranchIds:p.branchIds,marks:p.marks},d.members,before)
  await saveEventMarks(id,rows)
  const inScope=new Set(d.members.filter(m=>p.branchIds.includes(m.branchId)).map(m=>m.id))
  const off=p.marks.filter(m=>m.status!=='PRESENT'&&inScope.has(m.memberId)).length;const helpers=p.marks.filter(m=>!inScope.has(m.memberId)).length
  return{message:`${made?`${made} và đ`:'Đ'}ã điểm danh ${rows.length-helpers} người${off?` (${off} vắng/trễ/có phép)`:', tất cả có mặt'}${helpers?`, thêm ${helpers} người hỗ trợ`:''}.`,
    undo:{t:'local',events:created,marks:{eventId:id,before,after:rows.map(r=>({memberId:r.memberId,status:r.status}))}}}
}
async function undo(i:number){
  const m=messages.value[i];if(!m?.undo||busy.value)return
  if(Date.now()-(m.at??0)>UNDO_FOR_MS){m.undo=undefined;add({from:'ai',text:'Đã quá 15 phút nên không hoàn tác được nữa. Bạn sửa trực tiếp ở trang Lịch hoặc Điểm danh nhé.'});return}
  if(!confirmDialog('Hoàn tác thay đổi vừa lưu?'))return
  busy.value=true
  try{const msg=await undoAi(m.undo);m.undo=undefined;add({from:'ai',text:`↩️ ${msg}`});await refresh()}
  catch(e:any){add({from:'ai',text:`Chưa hoàn tác được: ${isNetworkError(e)?'không có mạng.':(e?.message??'lỗi không rõ')}`})}
  finally{busy.value=false}
}
const confirmDialog=(q:string)=>window.confirm(q)
function autoGrow(){const el=input.value;if(!el)return;el.style.height='auto';el.style.height=`${Math.min(el.scrollHeight,110)}px`}
watch(text,()=>nextTick(autoGrow))

/** Typed: the text is the answer, whatever was ticked before */
function submit(){const f=flow.value;if(f&&'picked' in f&&text.value.trim())f.picked=[];send()}
async function send(q=text.value.trim()){
  if(!q||busy.value||!state.data||!state.profile)return
  if(flow.value){stepAnswer(q);return}
  const named=!readOnly.value&&/\S\s+\S/.test(q)?findPeople(q,state.data):[]
  if(named.length===1){add({from:'user',text:q});text.value='';add({from:'ai',text:personAnswer(named[0],state.data,todayISO())});return}
  const past=history()
  add({from:'user',text:q});text.value='';busy.value=true
  try{
    const r=await sendAiMessage(q,state.data,state.profile,past)
    if(r.kind==='pending'){
      pending.value=r.action
      add({from:'ai',text:'Tôi đã hiểu yêu cầu. Vui lòng kiểm tra bản xem trước và xác nhận.',ctx:`[Bản xem trước, chờ xác nhận] ${r.action.previewTitle}\n${r.action.previewLines.join('\n')}`})
    }else show(r,r.kind==='clarify'&&r.retry?q:undefined)
  }catch(e:any){add({from:'ai',text:`⚠️ ${e?.message??'Không xử lý được yêu cầu'}`,retry:q})}
  finally{busy.value=false}
}
// Drop the failed exchange and ask again, so the error turn never reaches the AI as history
function retry(i:number){const q=messages.value[i]?.retry;if(!q||busy.value)return;const u=messages.value[i-1]?.from==='user'?i-1:i;messages.value.splice(u,i-u+1);send(q)}
async function confirm(){
  if(!pending.value||!state.data)return;busy.value=true
  try{
    const r=pending.value.intent===LOCAL?await confirmSteps():await confirmAiAction(pending.value.id,state.data)
    // Only the latest change offers ↩️ Hoàn tác
    for(const m of messages.value)m.undo=undefined
    add({from:'ai',text:`✅ ${r.message}`,undo:r.undo});pending.value=null;plan.value=null;await refresh()
  }catch(e:any){add({from:'ai',text:`Không thể lưu: ${e?.message??'Lỗi xác nhận'}`})}finally{busy.value=false}
}
function cancel(){pending.value=null;plan.value=null;add({from:'ai',text:'Đã hủy, chưa lưu thay đổi nào.'})}
async function copy(i:number,t:string){
  try{await navigator.clipboard.writeText(t)}
  catch{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove()}
  copied.value=i;setTimeout(()=>{if(copied.value===i)copied.value=null},2000)
}
function newChat(){if(busy.value)return;pending.value=null;flow.value=null;plan.value=null;reset()}
function mic(){const SR=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;if(!SR){add({from:'ai',text:'Trình duyệt này chưa hỗ trợ nhập giọng nói. Bạn có thể nhập bằng bàn phím.'});return}const r=new SR();r.lang='vi-VN';r.interimResults=false;r.onstart=()=>listening.value=true;r.onend=()=>listening.value=false;r.onresult=(e:any)=>{text.value=e.results[0][0].transcript};r.start()}
</script>
<template><div class="ai-page" v-if="state.data&&state.profile">
<header><div class="who"><img class="avatar big" src="/ai-avatar.svg" alt="AI"><div><h1>Đoàn TNTT Đaminh Saviô (AI)</h1><small><span class="dot"></span>{{busy?'Đang trả lời…':'Trợ lý TNTT · Tuần '+weekLabel(startOfWeek(todayISO()))}}</small></div></div><div class="head-actions"><div class="safety">✓ Luôn hỏi xác nhận</div><button v-if="messages.length>1" class="new-chat" @click="newChat">＋ Trò chuyện mới</button></div></header>
<main ref="chat" class="chat"><div class="thread" :class="{fresh}">
  <div v-for="(m,i) in messages" :key="i" class="msg" :class="[m.from,{last:lastOfGroup(i)}]">
    <img v-if="m.from==='ai'" class="avatar" :class="{hide:!lastOfGroup(i)}" src="/ai-avatar.svg" alt="">
    <div class="col"><div class="bubble" :class="{share:m.share}">{{i===0&&readOnly?'Chào bạn 👋 Hãy hỏi về lịch của ngành (ai đọc sách, ai bán kem…), hoặc nhờ tôi soạn tin nhắn gửi nhóm.':m.text}}<button v-if="m.share" class="copy" @click="copy(i,m.text)">{{copied===i?'✓ Đã sao chép':'📋 Sao chép'}}</button><RouterLink v-if="m.link" class="go" :to="m.link.to">{{m.link.label}} ›</RouterLink><button v-if="m.retry&&i===messages.length-1" class="retry" :disabled="busy" @click="retry(i)">🔄 Thử lại</button><div v-if="m.choices&&i===messages.length-1&&flow" class="choices"><button v-for="c in m.choices" :key="c" :disabled="busy" :class="{on:isPicked(c),done:c==='✔️ Xong'}" :aria-pressed="multi&&c!=='✔️ Xong'?isPicked(c):undefined" @click="choose(c)">{{isPicked(c)?'☑️ ':''}}{{c}}</button></div><button v-if="m.undo" class="undo" :disabled="busy" @click="undo(i)">↩️ Hoàn tác</button></div><small v-if="lastOfGroup(i)&&m.at" class="time">{{time(m.at)}}</small></div>
  </div>
  <div v-if="fresh" class="starters"><button v-for="s in suggestions" :key="s.label" @click="pick(s)">{{s.label}}</button></div>
  <div v-if="busy" class="msg ai last"><img class="avatar" src="/ai-avatar.svg" alt=""><div class="col"><div class="bubble typing"><i></i><i></i><i></i></div></div></div>
</div></main>
<footer><div v-if="!fresh" class="suggestions"><button v-for="s in suggestions" :key="s.label" :disabled="busy" @click="pick(s)">{{s.label}}</button></div><div class="composer"><button class="mic" :class="{on:listening}" @click="mic">🎤</button><textarea ref="input" v-model="text" rows="1" :placeholder="flow?PLACEHOLDER[flow.step]:'Nhập tin nhắn…'" @keydown.enter.exact.prevent="submit()"></textarea><button class="send" :disabled="busy||!text.trim()" @click="submit()">➤</button></div></footer>
<ConfirmActionSheet v-if="pending" :action="pending" @cancel="cancel" @confirm="confirm"/></div></template>
<style scoped>
.ai-page{flex:1;min-height:0;width:100%;max-width:760px;margin:0 auto;display:flex;flex-direction:column;background:#f1f5f9}
.ai-page header{flex:none;padding:12px 14px;background:#fff;border-bottom:1px solid #e8edf4;display:flex;justify-content:space-between;align-items:center;gap:10px}
.who{display:flex;align-items:center;gap:10px;min-width:0;flex:1}.who>div{min-width:0}.ai-page h1{font-size:clamp(.95rem,4.2vw,1.08rem);line-height:1.25;margin:0}.ai-page header small{color:#64748b;font-size:.74rem;display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dot{width:7px;height:7px;border-radius:50%;background:#22c55e;flex:none}
.head-actions{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none}
/* Small phones: the confirm sheet already guarantees "luôn hỏi xác nhận", so drop the pill for room */
@media(max-width:380px){.safety{display:none}.ai-page header{padding:10px 12px}.avatar.big{width:36px;height:36px}}.safety{font-size:.68rem;background:#ecfdf5;color:#047857;padding:5px 8px;border-radius:999px;font-weight:800;white-space:nowrap}.new-chat{border:1px solid #e2e8f0;background:#fff;color:#475569;border-radius:999px;padding:4px 9px;font-size:.68rem;font-weight:700;white-space:nowrap}
.avatar{width:30px;height:30px;flex:none;border-radius:50%;align-self:flex-end;filter:drop-shadow(0 2px 4px rgba(15,23,42,.15))}.avatar.big{width:42px;height:42px;align-self:center}.avatar.hide{visibility:hidden}
.chat{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:14px 12px 8px}
.thread{min-height:100%;display:flex;flex-direction:column;justify-content:flex-end;gap:3px}.thread.fresh{justify-content:flex-start}
.starters{display:flex;flex-wrap:wrap;gap:8px;padding:4px 0 10px 37px}.starters button{border:1px solid #dbe3ee;background:#fff;color:#1e293b;border-radius:999px;padding:9px 13px;font-size:.84rem;font-weight:700;text-align:left;line-height:1.25;box-shadow:0 1px 2px rgba(15,23,42,.06)}.starters button:active{background:#eff6ff;border-color:#93c5fd}
@media(max-width:360px){.starters{padding-left:0}.starters button{font-size:.8rem;padding:8px 11px}}
.msg{display:flex;gap:7px;max-width:86%}.msg.last{margin-bottom:9px}.msg.ai{align-self:flex-start}.msg.user{align-self:flex-end;justify-content:flex-end}
.col{display:flex;flex-direction:column;min-width:0}.msg.user .col{align-items:flex-end}
.bubble{padding:9px 13px;border-radius:18px;white-space:pre-line;line-height:1.42;overflow-wrap:anywhere;font-size:.93rem}
.msg.ai .bubble{background:#fff;color:#0f172a;box-shadow:0 1px 2px rgba(15,23,42,.08)}.msg.ai.last .bubble{border-bottom-left-radius:5px}
.msg.user .bubble{background:#1d4ed8;color:#fff}.msg.user.last .bubble{border-bottom-right-radius:5px}
.bubble.share{background:#f0fdf4!important;border:1px solid #bbf7d0}
.time{font-size:.66rem;color:#94a3b8;margin:3px 6px 0}
.retry{display:block;margin-top:8px;border:0;background:#1d4ed8;color:#fff;border-radius:10px;padding:7px 12px;font-weight:800;font-size:.8rem}.retry:disabled{opacity:.5}
.choices{display:grid;gap:6px;margin-top:9px}.choices button{border:1px solid #bfdbfe;background:#eff6ff;color:#1e40af;border-radius:12px;padding:9px 11px;font-weight:800;font-size:.86rem;text-align:left}.choices button:disabled{opacity:.5}
.choices button.on{background:#1d4ed8;border-color:#1d4ed8;color:#fff}.choices button.done{background:#16a34a;border-color:#16a34a;color:#fff;text-align:center}
.undo{display:block;margin-top:9px;border:1px solid #fed7aa;background:#fff7ed;color:#9a3412;border-radius:10px;padding:7px 12px;font-weight:800;font-size:.82rem}.undo:disabled{opacity:.5}
.copy{display:block;margin-top:9px;border:0;background:#16a34a;color:#fff;border-radius:10px;padding:7px 11px;font-weight:800;font-size:.8rem}
.go{display:inline-block;margin-top:9px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e40af;border-radius:10px;padding:8px 12px;font-weight:800;font-size:.82rem;text-decoration:none}
.typing{display:flex;gap:4px;padding:13px 14px}.typing i{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:blink 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes blink{0%,60%,100%{opacity:.3;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}
.ai-page footer{flex:none;background:#fff;border-top:1px solid #e2e8f0;padding:8px 10px}
.suggestions{display:flex;gap:7px;overflow:auto;padding-bottom:8px;scrollbar-width:none}.suggestions::-webkit-scrollbar{display:none}.suggestions button{white-space:nowrap;border:1px solid #dbeafe;background:#eff6ff;color:#1e40af;border-radius:999px;padding:6px 9px;font-size:.72rem;font-weight:700}.suggestions button:disabled{opacity:.5}
.composer{display:grid;grid-template-columns:40px 1fr 40px;gap:7px;align-items:end}.composer textarea{resize:none;border:1px solid #dbe3ee;background:#f8fafc;border-radius:20px;padding:10px 14px;min-height:40px;max-height:110px;line-height:1.35;font-size:16px;outline:none}.composer textarea:focus{border-color:#93c5fd;background:#fff}
.mic,.send{border:0;width:40px;height:40px;border-radius:50%}.mic{background:#f1f5f9}.mic.on{background:#fee2e2}.send{background:#1d4ed8;color:#fff}.send:disabled{opacity:.45}
</style>
