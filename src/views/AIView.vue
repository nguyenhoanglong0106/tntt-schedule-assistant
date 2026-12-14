<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import ConfirmActionSheet from '@/components/ConfirmActionSheet.vue'
import { useAiChat, type ChatMessage } from '@/composables/useAiChat'
import { useApp } from '@/composables/useApp'
import { confirmAiAction, sendAiMessage } from '@/services/aiService'
import type { AttendanceStatus, OrgEvent, PendingAction } from '@/types'
import { dmw, markPreview, parseAbsentees, quickMarkRows } from '@/services/aiDemoEvents'
import { createEvents, eventMarks, listEvents, saveEventMarks } from '@/services/eventService'
import { normalizeVi } from '@/utils/normalize'
import { addDays, startOfWeek, weekLabel, todayISO } from '@/utils/date'
import { eventBranchIds } from '@/utils/eventScope'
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

const suggestions=computed(()=>{
  const branch=state.profile&&state.profile.role!=='SUPER_ADMIN'?' của ngành mình':''
  const isSuper=state.profile?.role==='SUPER_ADMIN'
  // A few short starters only; anything else can be typed. `steps` ones ask step by step in the app instead of going to the AI.
  const list:{label:string;q:string;lead?:boolean;superOnly?:boolean;steps?:'mark'|'create'}[]=[
    {label:'📅 Hôm nay có gì?',q:`Hôm nay có lịch gì${branch}? Ghi giờ và người phụ trách`},
    {label:'🗓️ Lịch tuần sau',q:`Tuần sau có những lịch gì${branch}? Nhóm theo ngày, ghi giờ và người phụ trách`},
    {label:'📋 Soạn tin tuần này',q:`Soạn tin nhắn lịch tuần này${branch} để gửi nhóm`},
    {lead:true,steps:'mark',label:'✅ Điểm danh nhanh',q:''},
    {lead:true,superOnly:true,steps:'create',label:'🛠️ Tạo công tác',q:''},
    {lead:true,label:'📋 Chưa điểm danh',q:isSuper?'Còn những buổi nào (lịch, công tác, họp) chưa điểm danh?':'Còn những buổi họp hay lịch ngành nào chưa điểm danh?'},
    {label:'🏆 Ai siêng nhất?',q:`Tháng này ai siêng năng nhất${branch}? Soạn tin khen ngắn để gửi nhóm`},
    {label:'🍜 Ăn sáng CN?',q:'Chủ nhật này ăn sáng món gì? Món nào đang dẫn, ngành nào chưa chọn món?'},
    {label:'📥 Xuất Excel',q:'Xuất Excel báo cáo phân công và siêng năng'},
    {label:'📁 Họp tháng',q:'Họp tháng là gì, làm sao tạo buổi họp?'},
    {label:'🔔 Nhắc việc',q:'Bật thông báo nhắc việc điện thoại'},
    {label:'📖 Hướng dẫn',q:'Làm sao tạo lịch phân công?'},
  ]
  // Thư ký ngành cannot act (attendance, creating công tác); creating công tác is Ban điều hành's
  return list.filter(c=>(!readOnly.value||!c.lead)&&(isSuper||!c.superOnly))
})

function pick(s:{q:string;steps?:'mark'|'create'}){
  if(s.steps==='create')startCreate()
  else if(s.steps==='mark')startMark()
  else send(s.q)
}

// ── Step by step, in the app (not the AI), with buttons in the chat ─────────
//   🛠️ Tạo công tác:    name → điểm danh luôn? (người vắng / Đủ / Chỉ tạo) → preview → confirm
//   ✅ Điểm danh nhanh: pick a recent công tác or meeting → người vắng / Đủ → preview → confirm
// Everyone in scope starts present (Ban điều hành: every branch, a leader: their own); the people named override.
type Mark={memberId:string;status:AttendanceStatus}
type Flow={step:'title'}|{step:'absent';title:string}|{step:'pick';events:OrgEvent[];labels:string[]}|{step:'marks';event:OrgEvent}
const flow=ref<Flow|null>(null)
const plan=ref<{title:string;date:string;eventId:string|null;branchIds:string[];marks:Mark[]|null}|null>(null)
const LOCAL='LOCAL_STEPS'
const ALL_PRESENT='✅ Đủ, không ai vắng';const ONLY_CREATE='⏭️ Chỉ tạo, chưa điểm danh'
const scopeIds=(event?:OrgEvent)=>{const p=state.profile,d=state.data;if(!p||!d)return[];const allowed=event?eventBranchIds(event,d.branches):d.branches.map(b=>b.id);return p.role==='SUPER_ADMIN'?allowed:allowed.filter(id=>id===p.branchId)}
const scopeText=(event?:OrgEvent)=>{const ids=scopeIds(event),d=state.data;if(event?.kind==='WORK'&&event.branchId)return`${d?.branches.find(b=>b.id===event.branchId)?.name??'Ngành phụ trách'} mặc định có mặt`;return state.profile?.role==='SUPER_ADMIN'?'Cả Đoàn mặc định có mặt':'Ngành bạn mặc định có mặt'}
const askAbsent='Nhập tên người vắng, cách nhau bằng dấu phẩy. Ai trễ hoặc có phép thì thêm chữ “trễ” / “có phép” sau tên (vd: An, Bình trễ, Chi có phép).'
function begin(label:string){pending.value=null;plan.value=null;add({from:'user',text:label})}
function startCreate(){
  if(state.profile?.role!=='SUPER_ADMIN')return
  if(busy.value)return
  begin('🛠️ Tạo công tác');flow.value={step:'title'}
  add({from:'ai',text:`Tên công tác là gì? (vd: Vệ sinh Nhà Giáo Lý)\nCông tác được tạo cho hôm nay, ${dmw(todayISO())}. Gõ “hủy” để dừng.`})
  nextTick(()=>input.value?.focus())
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
function stepAnswer(q:string){
  const d=state.data;const f=flow.value;if(!d||!f)return
  add({from:'user',text:q});text.value=''
  const n=normalizeVi(q)
  if(/^(huy|thoi|dung)$/.test(n)){flow.value=null;add({from:'ai',text:'Đã hủy, chưa lưu gì.'});return}
  if(f.step==='title'){
    const title=q.replace(/^\s*(tạo\s+)?(buổi\s+)?(công tác\s*)?/iu,'').replace(/^[:\-\s]+/,'').trim().slice(0,200)
    if(!title){add({from:'ai',text:'Bạn nhập tên công tác giúp tôi nhé.'});return}
    flow.value={step:'absent',title}
    add({from:'ai',text:`Công tác “${title}” · ${dmw(todayISO())}.\nBạn có muốn điểm danh luôn không? ${scopeText()}.\n${askAbsent}`,choices:[ALL_PRESENT,ONLY_CREATE]})
    return
  }
  if(f.step==='pick'){
    const i=f.labels.indexOf(q);const k=i>=0?i:Number(n)-1
    const event=f.events[k];if(!event){add({from:'ai',text:'Bạn bấm chọn một buổi trong danh sách nhé.',choices:f.labels});return}
    flow.value={step:'marks',event}
    add({from:'ai',text:`${event.kind==='MEETING'?'📁 Họp':'🛠️ Công tác'} “${event.title}” · ${dmw(event.date)}.\n${scopeText(event)}. ${askAbsent}`,choices:[ALL_PRESENT]})
    return
  }
  // Who was absent: a button, "đủ" / "không", or names
  let marks:Mark[]|null
  if(q===ONLY_CREATE||(f.step==='absent'&&/^(khong|ko|k|chua|khong can|khong diem danh)$/.test(n)))marks=null
  else if(q===ALL_PRESENT||/^(du|du het|co mat het|ca doan co mat|khong ai vang|khong ai)$/.test(n))marks=[]
  else{
    const allowed=f.step==='marks'?scopeIds(f.event):scopeIds()
    const pool=d.members.filter(m=>allowed.includes(m.branchId))
    const r=parseAbsentees(q,pool);if('error' in r){add({from:'ai',text:r.error,choices:f.step==='absent'?[ALL_PRESENT,ONLY_CREATE]:[ALL_PRESENT]});return}
    marks=r.marks
  }
  const branchIds=f.step==='absent'?d.branches.map(b=>b.id):scopeIds(f.event)
  const title=f.step==='absent'?f.title:f.event.title,date=f.step==='absent'?todayISO():f.event.date
  flow.value=null;plan.value={title,date,eventId:f.step==='marks'?f.event.id:null,branchIds,marks}
  pending.value={id:crypto.randomUUID(),intent:LOCAL,payload:{},status:'PENDING',
    previewTitle:f.step==='marks'?'📋 Điểm danh':marks?'🛠️ Tạo công tác & điểm danh':'🛠️ Tạo công tác',
    previewLines:[`“${title}” · ${dmw(date)}`,...(marks?markPreview(branchIds,marks,d.branches,d.members):['Chưa điểm danh. Điểm danh sau bằng nút ✅ Điểm danh nhanh.'])]}
  add({from:'ai',text:'Vui lòng kiểm tra bản xem trước và xác nhận.'})
}
async function confirmSteps(){
  const d=state.data,p=plan.value;if(!d||!p)return''
  const id=p.eventId??(await createEvents({kind:'WORK',title:p.title,notes:null},[p.date]))[0]
  const made=p.eventId?'':`Đã tạo công tác “${p.title}”`
  if(!p.marks)return`${made}.`
  const rows=quickMarkRows({allBranchIds:p.branchIds,marks:p.marks},d.members,p.eventId?await eventMarks(id):[])
  await saveEventMarks(id,rows)
  const off=p.marks.filter(m=>m.status!=='PRESENT').length
  return`${made?`${made} và đ`:'Đ'}ã điểm danh ${rows.length} người${off?` (${off} vắng/trễ/có phép)`:', tất cả có mặt'}.`
}
function autoGrow(){const el=input.value;if(!el)return;el.style.height='auto';el.style.height=`${Math.min(el.scrollHeight,110)}px`}
watch(text,()=>nextTick(autoGrow))

async function send(q=text.value.trim()){
  if(!q||busy.value||!state.data||!state.profile)return
  if(flow.value){stepAnswer(q);return}
  const past=history()
  add({from:'user',text:q});text.value='';busy.value=true
  try{
    const r=await sendAiMessage(q,state.data,state.profile,past)
    if(r.kind==='pending'){
      pending.value=r.action
      add({from:'ai',text:'Tôi đã hiểu yêu cầu. Vui lòng kiểm tra bản xem trước và xác nhận.',ctx:`[Bản xem trước, chờ xác nhận] ${r.action.previewTitle}\n${r.action.previewLines.join('\n')}`})
    }else add({from:'ai',text:r.text,share:r.kind==='share',retry:r.kind==='clarify'&&r.retry?q:undefined})
  }catch(e:any){add({from:'ai',text:`⚠️ ${e?.message??'Không xử lý được yêu cầu'}`,retry:q})}
  finally{busy.value=false}
}
// Drop the failed exchange and ask again, so the error turn never reaches the AI as history
function retry(i:number){const q=messages.value[i]?.retry;if(!q||busy.value)return;const u=messages.value[i-1]?.from==='user'?i-1:i;messages.value.splice(u,i-u+1);send(q)}
async function confirm(){
  if(!pending.value||!state.data)return;busy.value=true
  try{
    const msg=pending.value.intent===LOCAL?await confirmSteps():(await confirmAiAction(pending.value.id,state.data)).message
    add({from:'ai',text:`✅ ${msg}`});pending.value=null;plan.value=null;await refresh()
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
    <div class="col"><div class="bubble" :class="{share:m.share}">{{i===0&&readOnly?'Chào bạn 👋 Hãy hỏi về lịch của ngành (ai đọc sách, ai bán kem…), hoặc nhờ tôi soạn tin nhắn gửi nhóm.':m.text}}<button v-if="m.share" class="copy" @click="copy(i,m.text)">{{copied===i?'✓ Đã sao chép':'📋 Sao chép'}}</button><button v-if="m.retry&&i===messages.length-1" class="retry" :disabled="busy" @click="retry(i)">🔄 Thử lại</button><div v-if="m.choices&&i===messages.length-1&&flow" class="choices"><button v-for="c in m.choices" :key="c" :disabled="busy" @click="send(c)">{{c}}</button></div></div><small v-if="lastOfGroup(i)&&m.at" class="time">{{time(m.at)}}</small></div>
  </div>
  <div v-if="fresh" class="starters"><button v-for="s in suggestions" :key="s.label" @click="pick(s)">{{s.label}}</button></div>
  <div v-if="busy" class="msg ai last"><img class="avatar" src="/ai-avatar.svg" alt=""><div class="col"><div class="bubble typing"><i></i><i></i><i></i></div></div></div>
</div></main>
<footer><div v-if="!fresh" class="suggestions"><button v-for="s in suggestions" :key="s.label" :disabled="busy" @click="pick(s)">{{s.label}}</button></div><div class="composer"><button class="mic" :class="{on:listening}" @click="mic">🎤</button><textarea ref="input" v-model="text" rows="1" :placeholder="flow?.step==='title'?'Nhập tên công tác…':flow?.step==='absent'||flow?.step==='marks'?'Người vắng, vd: An, Bình trễ':flow?.step==='pick'?'Bấm chọn buổi ở trên…':'Nhập tin nhắn…'" @keydown.enter.exact.prevent="send()"></textarea><button class="send" :disabled="busy||!text.trim()" @click="send()">➤</button></div></footer>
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
.copy{display:block;margin-top:9px;border:0;background:#16a34a;color:#fff;border-radius:10px;padding:7px 11px;font-weight:800;font-size:.8rem}
.typing{display:flex;gap:4px;padding:13px 14px}.typing i{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:blink 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes blink{0%,60%,100%{opacity:.3;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}
.ai-page footer{flex:none;background:#fff;border-top:1px solid #e2e8f0;padding:8px 10px}
.suggestions{display:flex;gap:7px;overflow:auto;padding-bottom:8px;scrollbar-width:none}.suggestions::-webkit-scrollbar{display:none}.suggestions button{white-space:nowrap;border:1px solid #dbeafe;background:#eff6ff;color:#1e40af;border-radius:999px;padding:6px 9px;font-size:.72rem;font-weight:700}.suggestions button:disabled{opacity:.5}
.composer{display:grid;grid-template-columns:40px 1fr 40px;gap:7px;align-items:end}.composer textarea{resize:none;border:1px solid #dbe3ee;background:#f8fafc;border-radius:20px;padding:10px 14px;min-height:40px;max-height:110px;line-height:1.35;font-size:16px;outline:none}.composer textarea:focus{border-color:#93c5fd;background:#fff}
.mic,.send{border:0;width:40px;height:40px;border-radius:50%}.mic{background:#f1f5f9}.mic.on{background:#fee2e2}.send{background:#1d4ed8;color:#fff}.send:disabled{opacity:.45}
</style>
