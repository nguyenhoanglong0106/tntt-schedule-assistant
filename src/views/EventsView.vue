<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import EventAttendanceSheet from '@/components/EventAttendanceSheet.vue'
import { useApp } from '@/composables/useApp'
import { isNetworkError } from '@/services/attendanceOutbox'
import { createEvents, deleteEvent, listEvents, saveEvent } from '@/services/eventService'
import type { AttendanceStatus, EventMark, OrgEvent } from '@/types'
import { addDays, addMonths, todayISO, weekdayLabel } from '@/utils/date'
import { eventBranchIds, eventIncludesBranch, eventScopeLabel, isScoped } from '@/utils/eventScope'
import { ABSENCE_LIMIT, absenceWarnings, attended, datesBetween, isEventHelperMark, MAX_EVENT_DAYS, MAX_WEEKLY_DAYS, rate, tally, weeklyDates } from '@/utils/eventReport'
import { STATUS_META } from '@/utils/kpi'
import { allClasses, membersOn } from '@/utils/schoolYear'
import { shortNames } from '@/utils/shortName'
import { canEditBranch, homeBranch, textOn } from '@/utils/roles'
// One tab of 📋 Điểm danh: the Đoàn's công tác (created here) or its meetings (created in Họp tháng, marked here or there)
const props=withDefaults(defineProps<{kind?:'WORK'|'MEETING';embedded?:boolean}>(),{kind:'WORK',embedded:false})
const isWork=props.kind==='WORK'
const router=useRouter();const route=useRoute();const {state,refresh,isSuper,readOnly}=useApp();const today=todayISO()
const events=ref<OrgEvent[]>([]);const marks=ref<EventMark[]>([]);const loading=ref(true);const loadError=ref('');const toast=ref('')
async function load(){
  loading.value=true;loadError.value=''
  try{
    const r=await listEvents();events.value=r.events.filter(e=>e.kind===props.kind)
    const ids=new Set(events.value.map(e=>e.id));marks.value=r.marks.filter(m=>ids.has(m.eventId))
  }
  catch(e:any){loadError.value=isNetworkError(e)?`Không có mạng. Cần có mạng để xem điểm danh ${isWork?'công tác':'họp'}.`:(e?.message??'Không tải được danh sách')}
  finally{loading.value=false}
}
onMounted(async()=>{
  if(!state.data)await refresh()
  // Ban điều hành and branch leaders only, not the shared thư ký ngành login
  if(readOnly.value){router.replace('/profile');return}
  if(isWork&&!isSuper.value){router.replace('/attendance?tab=hop');return}
  await load()
  // Opened from Nhắc việc ("Cần điểm danh"): straight to that buổi
  if(typeof route.query.open==='string'&&events.value.some(e=>e.id===route.query.open))openId.value=route.query.open
})
function say(msg:string){toast.value=msg;setTimeout(()=>{if(toast.value===msg)toast.value=''},3500)}
const branches=computed(()=>state.data?.branches??[])
const fmtDate=(d:string)=>`${weekdayLabel(d)} ${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`

// ── List ────────────────────────────────────────────────────────────────────
const marksByEvent=computed(()=>{
  const grouped=new Map<string,EventMark[]>()
  for(const mark of marks.value){
    const group=grouped.get(mark.eventId)
    if(group)group.push(mark)
    else grouped.set(mark.eventId,[mark])
  }
  return grouped
})
const marksOf=(id:string)=>marksByEvent.value.get(id)??[]
const scopeOf=(e:OrgEvent)=>eventScopeLabel(e,branches.value)
const statuses:AttendanceStatus[]=['PRESENT','LATE','EXCUSED','ABSENT']
const eventCards=computed(()=>events.value.map(event=>{
  const eventMarks=marksOf(event.id)
  const short=shortNames(eventMarks)
  const expected=new Set(eventBranchIds(event,branches.value))
  const activeMembers=state.data?membersOn(state.data,event.date).filter(member=>member.active):[]
  const expectedMembers=activeMembers.filter(member=>expected.has(member.branchId)).length
  const ownMarks=eventMarks.filter(mark=>expected.has(mark.branchId))
  const attendedCount=ownMarks.filter(mark=>attended(mark.status)).length
  const attendancePercent=ownMarks.length&&expectedMembers?Math.round(attendedCount/expectedMembers*100):null
  const roster=branches.value.flatMap(branch=>{
    const branchMarks=eventMarks.filter(mark=>mark.branchId===branch.id)
    if(!expected.has(branch.id))return[]
    const branchMembers=activeMembers.filter(member=>member.branchId===branch.id).length
    return [{
      branch,
      ratio:branchMembers?`${branchMarks.filter(mark=>attended(mark.status)).length}/${branchMembers}`:'—',
      statuses:isWork?statuses.flatMap(status=>{
        const names=branchMarks.filter(mark=>mark.status===status).map(mark=>short(mark.memberName))
        if(!names.length)return[]
        names.sort((a,b)=>a.localeCompare(b,'vi'))
        return [{status,names:names.join(', ')}]
      }):[],
    }]
  })
  // Helpers from other branches: one line of their own, in branch order, never part of the percentage
  const helpers=branches.value.flatMap(branch=>eventMarks
    .filter(mark=>mark.branchId===branch.id&&attended(mark.status)&&isEventHelperMark(event,mark))
    .sort((a,b)=>short(a.memberName).localeCompare(short(b.memberName),'vi'))
    .map(mark=>`${short(mark.memberName)} (${branch.name}${mark.status==='LATE'?', trễ':''})`)).join(', ')
  return {event,roster,helpers,percent:attendancePercent===null?null:`${attendancePercent}%`}
}))
const openId=ref<string|null>(null)
const opened=computed(()=>events.value.find(e=>e.id===openId.value)??null)
// Ban điều hành marks every branch; a branch leader helps mark their own (cannot create, edit or delete events)
const canMark=(branchId:string)=>canEditBranch(state.profile,branchId)
const myBranch=computed(()=>homeBranch(state.profile))
const canMarkEvent=(e:OrgEvent)=>isSuper.value||eventIncludesBranch(e,myBranch.value)
const myBranchTodo=(e:OrgEvent)=>eventIncludesBranch(e,myBranch.value)&&!marksOf(e.id).some(m=>m.branchId===myBranch.value)

// ── Nghỉ công tác nhiều: month by month ─────────────────────────────────────
const warnMonth=ref(today.slice(0,7))
const warnLabel=computed(()=>`${Number(warnMonth.value.slice(5,7))}/${warnMonth.value.slice(0,4)}`)
const stepMonth=(d:number)=>{warnMonth.value=addMonths(`${warnMonth.value}-01`,d).slice(0,7)}
const warnings=computed(()=>absenceWarnings(events.value,marks.value).filter(w=>w.month===warnMonth.value))
const workInMonth=computed(()=>events.value.filter(e=>e.date.startsWith(warnMonth.value)).length)
const branchOf=(id:string)=>branches.value.find(b=>b.id===id)

// ── Ban điều hành: create / edit / delete ───────────────────────────────────
// One event per day: a single day, every day of a range (a công tác lasting several days),
// or every chosen weekday of a range (weekly cleaning); days in `skip` are left out
type Mode='one'|'range'|'weekly'
const MODES:{id:Mode;label:string}[]=[{id:'one',label:'📅 Một ngày'},{id:'range',label:'🗓️ Nhiều ngày'},{id:'weekly',label:'🔁 Hằng tuần'}]
const WEEKDAYS=[{d:1,l:'T2'},{d:2,l:'T3'},{d:3,l:'T4'},{d:4,l:'T5'},{d:5,l:'T6'},{d:6,l:'T7'},{d:0,l:'CN'}]
const editing=ref<{id?:string;title:string;date:string;startTime:string;notes:string;branchIds:string[];mode:Mode;to:string;weekdays:number[];skip:string[]}|null>(null)
const busy=ref(false);const formError=ref('')
function newEvent(){editing.value={title:'',date:today,startTime:'08:00',notes:'',branchIds:[],mode:'one',to:addDays(today,6),weekdays:[0],skip:[]};formError.value=''}
// Embedded, the button sits in the hub's header
defineExpose({newEvent})
function edit(e:OrgEvent){editing.value={id:e.id,title:e.title,date:e.date,startTime:e.startTime??'08:00',notes:e.notes??'',branchIds:[...(e.branchIds??[])],mode:'one',to:e.date,weekdays:[0],skip:[]};formError.value=''}
// A sensible end date for each mode: a week for a stretch of days, about three months for a weekly repeat
function setMode(m:Mode){const f=editing.value;if(!f)return;f.mode=m;f.skip=[];if(m==='range')f.to=addDays(f.date,6);if(m==='weekly')f.to=addDays(f.date,90)}
// Branches responsible for the công tác; none picked, or every one of them, is the whole Đoàn
function toggleBranch(id:string){
  const f=editing.value;if(!f)return
  const next=f.branchIds.includes(id)?f.branchIds.filter(x=>x!==id):[...f.branchIds,id]
  f.branchIds=next.length===branches.value.length?[]:branches.value.map(b=>b.id).filter(x=>next.includes(x))
}
function toggleWeekday(d:number){const w=editing.value?.weekdays;if(!w)return;const i=w.indexOf(d);if(i>=0)w.splice(i,1);else w.push(d)}
const days=computed(()=>{const f=editing.value;if(!f)return[];return f.mode==='range'?datesBetween(f.date,f.to):f.mode==='weekly'?weeklyDates(f.date,f.to,f.weekdays):[]})
const picked=computed(()=>days.value.filter(d=>!editing.value?.skip.includes(d)))
const rangeError=computed(()=>{
  const f=editing.value;if(!f||f.mode==='one'||!f.date||!f.to||days.value.length)return''
  if(f.to<f.date)return'Ngày kết thúc phải sau ngày bắt đầu.'
  if(f.mode==='range')return`Tối đa ${MAX_EVENT_DAYS} ngày mỗi lần tạo.`
  if(!f.weekdays.length)return'Chọn ít nhất một thứ trong tuần.'
  if(f.to>addDays(f.date,MAX_WEEKLY_DAYS-1))return'Lặp hằng tuần tối đa khoảng 6 tháng mỗi lần tạo.'
  return'Không có ngày nào khớp thứ đã chọn.'
})
function toggleDay(d:string){const s=editing.value?.skip;if(!s)return;const i=s.indexOf(d);if(i>=0)s.splice(i,1);else s.push(d)}
const dm=(d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}`
async function submit(){
  const f=editing.value;if(!f)return
  if(!f.title.trim()||!f.date||!f.startTime){formError.value='Cần nhập tên buổi, ngày và giờ bắt đầu.';return}
  const dates=f.id||f.mode==='one'?[f.date]:picked.value
  if(!dates.length){formError.value=rangeError.value||'Chọn ít nhất một ngày.';return}
  busy.value=true;formError.value=''
  try{
    const base={kind:'WORK' as const,title:f.title.trim(),startTime:f.startTime,notes:f.notes.trim()||null,branchIds:f.branchIds.length?f.branchIds:null}
    if(dates.length>1){
      await createEvents(base,dates);editing.value=null;await load()
      say(`Đã tạo ${dates.length} buổi, từ ${dm(dates[0])} đến ${dm(dates[dates.length-1])}. Bấm vào từng ngày để điểm danh.`)
      return
    }
    const id=await saveEvent({id:f.id,...base,date:dates[0]})
    const isNew=!f.id;editing.value=null;await load()
    // A new event goes straight to marking
    if(isNew)openId.value=id
  }
  catch(e:any){formError.value=isNetworkError(e)?'Không có mạng, chưa lưu được.':(e?.message??'Không lưu được')}
  finally{busy.value=false}
}
async function remove(e:OrgEvent){
  const n=marksOf(e.id).length
  if(!confirm(`Xoá "${e.title}"${n?` cùng ${n} lượt điểm danh`:''}? Không thể hoàn tác.`))return
  try{await deleteEvent(e.id);openId.value=null;await load();say('Đã xoá buổi')}catch(err:any){say(err?.message??'Không xoá được')}
}
async function onSaved(){openId.value=null;await load();say('Đã lưu điểm danh')}
async function onBranchCleared(){await load();say('Đã bỏ điểm danh cả ngành')}

</script>
<template><div v-if="!isWork||isSuper" :class="{page:!embedded}">
<div v-if="!embedded" class="page-head"><div><div class="eyebrow">ĐIỂM DANH</div><h1>{{isWork?'🛠️ Công tác':'📁 Họp'}}</h1></div><button class="back" @click="router.back()">‹ Quay lại</button></div>
<p class="note">ℹ️ <template v-if="!isWork">Buổi họp tạo ở <b>📁 Họp tháng</b> (cùng tài liệu). Bấm vào một buổi để {{isSuper?'điểm danh theo ngành':'điểm danh giúp ngành mình'}}.</template><template v-else-if="isSuper">Tạo buổi <b>công tác</b> cho cả Đoàn, một hoặc nhiều ngành. Người hỗ trợ từ ngành khác vẫn được thêm riêng khi điểm danh, nhưng ngành của họ không bị tính vắng.</template><template v-else>Ban điều hành tạo các buổi công tác. Bạn điểm danh các buổi thuộc <b>ngành mình</b>; người ngoài phạm vi không bị tính vắng.</template> Xuất Excel ở <b>Cá nhân → 📊 Thống kê &amp; báo cáo</b>.</p>
<button v-if="!embedded&&isSuper&&isWork" class="primary-btn add" @click="newEvent">＋ Tạo buổi công tác</button>
<button v-if="!embedded&&isSuper&&!isWork" class="primary-btn add" @click="router.push('/meetings?new=1')">＋ Tạo buổi họp</button>

<section v-if="isWork" class="warn-card" :class="{ok:!warnings.length}">
  <div class="w-head"><button @click="stepMonth(-1)">‹</button><strong>⚠️ Nghỉ công tác từ {{ABSENCE_LIMIT}} lần · tháng {{warnLabel}}</strong><button @click="stepMonth(1)">›</button></div>
  <p v-if="!workInMonth" class="w-empty">Tháng này chưa có buổi công tác nào.</p>
  <p v-else-if="!warnings.length" class="w-empty">✅ Không ai nghỉ từ {{ABSENCE_LIMIT}} buổi công tác trở lên ({{workInMonth}} buổi trong tháng).</p>
  <div v-for="w in warnings" :key="w.memberId" class="w-row">
    <span class="w-name"><b>{{w.name}}</b><span v-if="branchOf(w.branchId)" class="w-br" :style="{'--c':branchOf(w.branchId)!.colorHex,'--t':textOn(branchOf(w.branchId)!.colorHex)}">{{branchOf(w.branchId)!.name}}</span></span>
    <span class="w-n">{{w.absent+w.excused}} lần</span>
    <small>{{[w.absent&&`${w.absent} vắng`,w.excused&&`${w.excused} có phép`].filter(Boolean).join(', ')}} · ngày {{w.dates.map(d=>`${d.slice(8,10)}/${d.slice(5,7)}`).join(', ')}}</small>
  </div>
  <p class="hint">Tính cả vắng có phép và không phép, trong số các buổi công tác của tháng.</p>
</section>

<p v-if="loading&&!events.length" class="subtle center">Đang tải…</p>
<p v-else-if="loadError" class="warning">{{loadError}} <button class="link" @click="load">Thử lại</button></p>
<p v-else-if="!events.length" class="subtle center">Chưa có buổi {{isWork?'công tác':'họp'}} nào{{isSuper&&isWork?'. Bấm "Tạo buổi công tác" để bắt đầu.':'.'}}</p>
<div class="stack">
  <button v-for="{event:e,roster,helpers,percent} in eventCards" :key="e.id" class="ev" @click="openId=e.id">
    <span class="date">🗓 {{fmtDate(e.date)}}<template v-if="e.startTime"> · 🕒 {{e.startTime}}</template></span>
    <strong class="ev-title">{{e.title}}</strong>
    <span v-if="isWork" class="scope-row"><span class="scope">👥 {{scopeOf(e)}}</span><span v-if="percent" class="all">{{percent}}</span></span>
    <span v-if="e.meetingId" class="doc-link" role="button" @click.stop="router.push(`/meetings?open=${e.meetingId}`)">📁 Tài liệu họp ›</span>
    <span v-if="percent" :class="isWork?'work-roster':'bchips'">
      <span v-for="group in roster" :key="group.branch.id" :class="{'branch-roster':isWork}">
        <span class="bchip" :style="{'--c':group.branch.colorHex,'--t':textOn(group.branch.colorHex)}"><i>{{group.branch.name}}</i>{{group.ratio}}</span>
        <span v-for="{status,names} in group.statuses" :key="status" class="roster-status" :class="`roster-${status.toLowerCase()}`">
          <b>{{STATUS_META[status].icon}} {{STATUS_META[status].short}}</b>
          <span>{{names}}</span>
        </span>
      </span>
      <span v-if="!isWork" class="all">{{percent}}</span>
    </span>
    <span v-else class="todo">{{canMarkEvent(e)?'📋 Chưa điểm danh · bấm để điểm danh':'Chưa điểm danh'}}</span>
    <span v-if="helpers||(isScoped(e)&&percent)" class="roster-status roster-helper"><b>🤝 Hỗ trợ</b><span :class="{none:!helpers}">{{helpers||'Chưa có'}}</span></span>
    <span v-if="!isSuper&&marksOf(e.id).length&&myBranchTodo(e)" class="todo">📋 Ngành bạn chưa điểm danh · bấm để điểm danh</span>
  </button>
</div>
<div v-if="toast" class="toast">{{toast}}</div>

<EventAttendanceSheet v-if="opened&&state.data" :key="opened.id" :event="opened" :events="events" :marks="marks" :branches="branches" :members="membersOn(state.data,opened.date)" :classes="allClasses(state.data)" :can-mark="canMark" :can-manage="isSuper&&isWork" :start-branch="myBranch" @close="openId=null" @saved="onSaved" @branch-cleared="onBranchCleared" @edit="edit(opened)" @remove="remove(opened)"/>

<Teleport to="body"><div v-if="editing" class="overlay sheet-overlay edit-overlay" @click.self="editing=null"><section class="sheet">
  <div class="s-head"><strong>{{editing.id?'✏️ Sửa buổi công tác':'🛠️ Tạo buổi công tác'}}</strong><button class="x" @click="editing=null">✕</button></div>
  <div class="s-body">
    <label>Tên buổi<input v-model="editing.title" :placeholder="editing.mode==='weekly'?'Vệ sinh Nhà Giáo Lý':'Dọn dẹp chuẩn bị Giáng Sinh'"/></label>
    <label>Giờ bắt đầu<input v-model="editing.startTime" type="time" required/></label>
    <div class="when"><span>Phạm vi điểm danh</span><div class="scope-pick"><button :class="{on:!editing.branchIds.length}" @click="editing.branchIds=[]">👥 Cả Đoàn</button><button v-for="b in branches" :key="b.id" :class="{on:editing.branchIds.includes(b.id)}" :aria-pressed="editing.branchIds.includes(b.id)" :style="{'--c':b.colorHex}" @click="toggleBranch(b.id)">{{b.name}}</button></div><p class="hint">Chọn được <b>nhiều ngành</b>; bấm lại để bỏ. Chỉ người trong phạm vi được nạp mặc định. Người từ ngành khác có thể thêm riêng làm người hỗ trợ.</p></div>
    <div v-if="!editing.id" class="when"><span>Ngày áp dụng</span><div class="mode"><button v-for="m in MODES" :key="m.id" :class="{on:editing.mode===m.id}" @click="setMode(m.id)">{{m.label}}</button></div></div>
    <label v-if="editing.mode==='one'">Ngày<input v-model="editing.date" type="date"/></label>
    <template v-else>
      <div class="dates"><label>Từ ngày<input v-model="editing.date" type="date"/></label><label>Đến ngày<input v-model="editing.to" type="date" :min="editing.date"/></label></div>
      <div v-if="editing.mode==='weekly'" class="when"><span>Lặp vào các thứ</span><div class="wdays"><button v-for="w in WEEKDAYS" :key="w.d" :class="{on:editing.weekdays.includes(w.d)}" @click="toggleWeekday(w.d)">{{w.l}}</button></div></div>
      <p v-if="rangeError" class="err">{{rangeError}}</p>
      <template v-else>
        <div class="days"><button v-for="d in days" :key="d" :class="{off:editing.skip.includes(d)}" @click="toggleDay(d)"><small>{{weekdayLabel(d)}}</small>{{dm(d)}}</button></div>
        <p class="hint">Bấm vào ngày để <b>bỏ</b> (ví dụ ngày nghỉ, ngày lễ). Sẽ tạo <b>{{picked.length}}</b> buổi cùng tên, mỗi ngày điểm danh riêng.</p>
      </template>
    </template>
    <label>Ghi chú <small>(không bắt buộc)</small><textarea v-model="editing.notes" rows="3" placeholder="Địa điểm, nội dung…"></textarea></label>
    <p v-if="!editing.id&&editing.mode==='one'" class="hint">Lưu xong sẽ mở ngay màn hình điểm danh {{editing.branchIds.length?'của ngành đã chọn':'của cả Đoàn'}}.</p>
    <p v-if="editing.id" class="hint">Sửa buổi này chỉ đổi ngày {{dm(editing.date)}}. Các ngày khác của cùng đợt công tác giữ nguyên.</p>
    <p v-if="formError" class="err">{{formError}}</p>
  </div>
  <div class="s-foot"><button class="primary-btn" :disabled="busy" @click="submit">{{busy?'Đang lưu…':'💾 Lưu'}}</button></div>
</section></div></Teleport>
</div></template>
<style scoped>
.back{border:0;background:#fff;border-radius:12px;padding:9px 11px;font-weight:800;color:#475569;box-shadow:0 4px 14px rgba(15,23,42,.06)}
.note{margin:0 0 12px;background:#eff6ff;border:1px solid #dbeafe;color:#1e3a8a;border-radius:12px;padding:8px 10px;font-size:.78rem;line-height:1.45;font-weight:600}
.add{width:100%;margin-bottom:12px;padding:12px}
.center{text-align:center}.link{border:0;background:none;color:#1d4ed8;font-weight:800;text-decoration:underline;padding:0}
.dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}.dates label{display:grid;gap:4px;font-size:.76rem;font-weight:800;color:#475569}
.dates input{width:100%;min-width:0;min-height:42px;border:1px solid #dbe3ee;border-radius:10px;padding:8px;font-size:16px;background:#fff;-webkit-appearance:none;appearance:none}
.hint{margin:0;font-size:.74rem;color:#64748b}
.ev{width:100%;text-align:left;border:1px solid #e7edf5;background:#fff;border-radius:16px;padding:12px 13px;display:grid;gap:7px;color:#0f172a}
.date{font-size:.76rem;color:#64748b;font-weight:700}
.ev-title{font-size:.96rem;overflow-wrap:anywhere}
.scope-row{display:flex;align-items:center;gap:8px}
.scope{justify-self:start;background:#f0fdfa;color:#0f766e;border-radius:999px;padding:3px 9px;font-size:.74rem;font-weight:800}
.bchips{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.bchip{display:inline-flex;align-items:center;gap:5px;border:1px solid color-mix(in srgb,var(--c) 40%,white);border-radius:999px;padding:2px 8px 2px 2px;font-size:.74rem;font-weight:800;color:#334155}
.bchip i{font-style:normal;background:var(--c);color:var(--t);border-radius:999px;padding:1px 7px}
.work-roster{display:grid;gap:8px}
.branch-roster{min-width:0;display:grid;gap:4px;justify-items:start;padding-top:7px;border-top:1px solid #edf2f7}
.roster-status{display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px;width:100%;color:#334155;font-size:.8rem;line-height:1.4;overflow-wrap:anywhere}
.roster-present b{color:#15803d}.roster-late b,.roster-excused b{color:#92400e}.roster-absent b{color:#b91c1c}.roster-helper b{color:#1d4ed8}.roster-helper .none{color:#94a3b8}
.all{margin-left:auto;font-weight:900;color:#1d4ed8;font-size:.84rem}
.todo{font-size:.78rem;font-weight:800;color:#b45309}
.doc-link{justify-self:start;border:1px solid #c7d2fe;background:#eef2ff;color:#4338ca;border-radius:999px;padding:3px 10px;font-size:.76rem;font-weight:800}
.warn-card{background:#fef2f2;border:1px solid #fecaca;border-radius:16px;padding:11px 12px;margin-bottom:14px;display:grid;gap:8px}.warn-card.ok{background:#fff;border-color:#e7edf5}
.w-head{display:grid;grid-template-columns:32px 1fr 32px;align-items:center;gap:6px;text-align:center}.w-head strong{font-size:.86rem;color:#991b1b}.warn-card.ok .w-head strong{color:#334155}
.w-head button{border:1px solid #e2e8f0;background:#fff;border-radius:10px;height:32px;font-size:1.1rem;color:#475569}
.w-empty{margin:0;font-size:.8rem;color:#475569;font-weight:700;text-align:center}
.w-row{background:#fff;border:1px solid #fecaca;border-radius:12px;padding:8px 10px;display:grid;grid-template-columns:1fr auto;gap:3px 8px;align-items:center}
.w-name{display:flex;align-items:center;gap:6px;min-width:0;font-size:.9rem}.w-name b{overflow-wrap:anywhere}
.w-br{flex:none;background:var(--c);color:var(--t);border-radius:999px;padding:1px 7px;font-size:.68rem;font-weight:800}
.w-n{background:#dc2626;color:#fff;border-radius:999px;padding:2px 9px;font-size:.76rem;font-weight:900}
.w-row small{grid-column:1/-1;color:#64748b;font-weight:600;font-size:.74rem}
.toast{position:fixed;left:12px;right:12px;bottom:calc(var(--nav-h) + 12px);background:#0f172a;color:#fff;border-radius:14px;padding:12px 14px;font-size:.84rem;font-weight:700;z-index:120;box-shadow:0 10px 30px rgba(15,23,42,.3);max-width:560px;margin:0 auto}
/* Editing opens on top of the attendance sheet */
.edit-overlay{z-index:105}
.sheet{width:100%;max-width:560px;max-height:100%;background:#fff;border-radius:22px 22px 0 0;display:flex;flex-direction:column;overflow:hidden}
.s-head{flex:none;display:flex;justify-content:space-between;align-items:center;padding:14px 14px 4px}.x{border:0;background:#f1f5f9;width:34px;height:34px;border-radius:50%}
.s-body{flex:1;min-height:0;overflow-y:auto;padding:8px 14px;display:grid;gap:12px}
.s-body label{display:grid;gap:6px;font-size:.82rem;font-weight:800;color:#475569}.s-body label small{font-weight:600;color:#94a3b8}
.s-body input,.s-body textarea{width:100%;min-width:0;border:1px solid #dbe3ee;border-radius:12px;padding:10px 12px;font-size:16px;background:#fff;color:#0f172a;font-weight:500;-webkit-appearance:none;appearance:none}
.s-body input[type=date]{min-height:44px}.s-body textarea{resize:vertical}
.when{display:grid;gap:6px}.when>span{font-size:.82rem;font-weight:800;color:#475569}
.scope-pick{display:flex;flex-wrap:wrap;gap:6px}.scope-pick button{border:1.5px solid color-mix(in srgb,var(--c,#0d9488) 35%,#e2e8f0);background:#fff;color:#475569;border-radius:999px;padding:7px 11px;font-size:.78rem;font-weight:800}.scope-pick button.on{border-color:var(--c,#0d9488);background:color-mix(in srgb,var(--c,#0d9488) 12%,white);color:var(--c,#0d9488)}
.mode{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:#f1f5f9;border-radius:12px;padding:4px}
.mode button{border:0;background:transparent;border-radius:9px;padding:8px 2px;font-weight:800;color:#64748b;font-size:.8rem}.mode button.on{background:#fff;color:#1d4ed8;box-shadow:0 2px 8px rgba(15,23,42,.08)}
.wdays{display:grid;grid-template-columns:repeat(7,1fr);gap:5px}.wdays button{border:1.5px solid #e2e8f0;background:#fff;border-radius:10px;padding:8px 0;font-weight:900;font-size:.8rem;color:#64748b}.wdays button.on{border-color:#0d9488;background:#0d9488;color:#fff}
.days{display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:6px}
.days button{border:1.5px solid #0d9488;background:#f0fdfa;color:#0f766e;border-radius:10px;padding:5px 2px;display:grid;justify-items:center;font-weight:900;font-size:.82rem}
.days button small{font-size:.66rem;font-weight:800}
.days button.off{border-color:#e2e8f0;background:#fff;color:#cbd5e1;text-decoration:line-through}
.err{margin:0;color:#b91c1c;font-weight:700;font-size:.82rem}
.s-foot{flex:none;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #eef2f7}.s-foot .primary-btn{width:100%;padding:13px}
</style>
