<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import EventAttendanceSheet from '@/components/EventAttendanceSheet.vue'
import { useApp } from '@/composables/useApp'
import { isNetworkError } from '@/services/attendanceOutbox'
import { deleteEvent, listEvents, saveEvent } from '@/services/eventService'
import type { EventKind, EventMark, OrgEvent } from '@/types'
import { addMonths, todayISO, weekdayLabel } from '@/utils/date'
import { ABSENCE_LIMIT, absenceWarnings, EVENT_KIND, exportEventsExcel, inRange, rate, tally } from '@/utils/eventReport'
import { periodRange } from '@/utils/kpi'
import { canEditBranch, homeBranch, textOn } from '@/utils/roles'
const router=useRouter();const {state,refresh,isSuper,readOnly}=useApp();const today=todayISO()
const events=ref<OrgEvent[]>([]);const marks=ref<EventMark[]>([]);const loading=ref(true);const loadError=ref('');const toast=ref('')
async function load(){
  loading.value=true;loadError.value=''
  try{const r=await listEvents();events.value=r.events;marks.value=r.marks}
  catch(e:any){loadError.value=isNetworkError(e)?'Không có mạng. Cần có mạng để xem điểm danh họp & công tác.':(e?.message??'Không tải được danh sách')}
  finally{loading.value=false}
}
onMounted(async()=>{
  if(!state.data)await refresh()
  // Ban điều hành and branch leaders only, not the shared thư ký ngành login
  if(readOnly.value){router.replace('/profile');return}
  await load()
})
function say(msg:string){toast.value=msg;setTimeout(()=>{if(toast.value===msg)toast.value=''},3500)}
const branches=computed(()=>state.data?.branches??[])
const fmtDate=(d:string)=>`${weekdayLabel(d)} ${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`

// ── List ────────────────────────────────────────────────────────────────────
const filter=ref<EventKind|'ALL'>('ALL')
const shown=computed(()=>filter.value==='ALL'?events.value:events.value.filter(e=>e.kind===filter.value))
const marksOf=(id:string)=>marks.value.filter(m=>m.eventId===id)
const branchTally=(id:string,branchId:string)=>tally(marksOf(id).filter(m=>m.branchId===branchId))
const pct=(r:number|null)=>r===null?'—':`${Math.round(r*100)}%`
const openId=ref<string|null>(null)
const opened=computed(()=>events.value.find(e=>e.id===openId.value)??null)
// Ban điều hành marks every branch; a branch leader helps mark their own (cannot create, edit or delete events)
const canMark=(branchId:string)=>canEditBranch(state.profile,branchId)
const myBranch=computed(()=>homeBranch(state.profile))
const myBranchTodo=(id:string)=>!!myBranch.value&&!marksOf(id).some(m=>m.branchId===myBranch.value)

// ── Nghỉ công tác nhiều: month by month ─────────────────────────────────────
const warnMonth=ref(today.slice(0,7))
const warnLabel=computed(()=>`${Number(warnMonth.value.slice(5,7))}/${warnMonth.value.slice(0,4)}`)
const stepMonth=(d:number)=>{warnMonth.value=addMonths(`${warnMonth.value}-01`,d).slice(0,7)}
const warnings=computed(()=>absenceWarnings(events.value,marks.value).filter(w=>w.month===warnMonth.value))
const workInMonth=computed(()=>events.value.filter(e=>e.kind==='WORK'&&e.date.startsWith(warnMonth.value)).length)
const branchOf=(id:string)=>branches.value.find(b=>b.id===id)

// ── Ban điều hành: create / edit / delete ───────────────────────────────────
const editing=ref<{id?:string;kind:EventKind;title:string;date:string;notes:string}|null>(null)
const busy=ref(false);const formError=ref('')
function newEvent(){editing.value={kind:'MEETING',title:'',date:today,notes:''};formError.value=''}
function edit(e:OrgEvent){editing.value={id:e.id,kind:e.kind,title:e.title,date:e.date,notes:e.notes??''};formError.value=''}
async function submit(){
  const f=editing.value;if(!f)return
  if(!f.title.trim()||!f.date){formError.value='Cần nhập tên buổi và ngày.';return}
  busy.value=true;formError.value=''
  try{
    const id=await saveEvent({id:f.id,kind:f.kind,title:f.title.trim(),date:f.date,notes:f.notes.trim()||null})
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

// ── Excel ───────────────────────────────────────────────────────────────────
type Preset='year'|'schoolYear'|'lastYear'|'month'|'custom'
const PRESETS:{id:Preset;label:string}[]=[{id:'year',label:'Năm nay'},{id:'schoolYear',label:'Năm học'},{id:'lastYear',label:'Năm ngoái'},{id:'month',label:'Tháng này'},{id:'custom',label:'Tự chọn'}]
const preset=ref<Preset>('year')
const custom=ref({from:`${today.slice(0,4)}-01-01`,to:today})
const range=computed(()=>{
  if(preset.value==='custom')return{...custom.value,label:'Từ ngày đến ngày'}
  if(preset.value==='lastYear'){const y=Number(today.slice(0,4))-1;return{from:`${y}-01-01`,to:`${y}-12-31`,label:`Năm ${y}`}}
  return periodRange(preset.value,today)
})
const inPeriod=computed(()=>inRange(events.value,range.value.from,range.value.to))
const periodRate=computed(()=>{const ids=new Set(inPeriod.value.map(e=>e.id));return rate(tally(marks.value.filter(m=>ids.has(m.eventId))))})
const exporting=ref(false)
async function doExport(){
  const r=range.value
  if(!r.from||!r.to||r.from>r.to){say('Ngày bắt đầu phải trước ngày kết thúc');return}
  if(!inPeriod.value.length){say('Không có buổi nào trong khoảng thời gian này');return}
  exporting.value=true
  try{await exportEventsExcel(events.value,marks.value,branches.value,r.from,r.to,r.label)}
  catch(e:any){say(e?.message??'Không xuất được file Excel')}
  finally{exporting.value=false}
}
</script>
<template><div class="page">
<div class="page-head"><div><div class="eyebrow">BAN ĐIỀU HÀNH</div><h1>📌 Điểm danh họp &amp; công tác</h1></div><button class="back" @click="router.back()">‹ Quay lại</button></div>
<p class="note">ℹ️ <template v-if="isSuper">Tạo buổi <b>họp</b> hoặc <b>công tác</b>, rồi điểm danh từng người theo ngành. Cuối năm (hoặc bất kỳ khoảng thời gian nào) bấm <b>Xuất Excel</b> để có báo cáo.</template><template v-else>Ban điều hành tạo các buổi họp và công tác. Bạn bấm vào một buổi để <b>điểm danh giúp ngành mình</b> và xem các ngành khác.</template></p>
<button v-if="isSuper" class="primary-btn add" @click="newEvent">＋ Tạo buổi họp / công tác</button>

<section class="export surface">
  <div class="ex-title">📊 Báo cáo Excel</div>
  <div class="chips"><button v-for="p in PRESETS" :key="p.id" :class="{on:preset===p.id}" @click="preset=p.id">{{p.label}}</button></div>
  <div v-if="preset==='custom'" class="dates"><label>Từ ngày<input v-model="custom.from" type="date"/></label><label>Đến ngày<input v-model="custom.to" type="date"/></label></div>
  <p class="ex-sum"><template v-if="preset!=='custom'">{{range.label}}: </template>{{inPeriod.length}} buổi ({{inPeriod.filter(e=>e.kind==='MEETING').length}} họp, {{inPeriod.filter(e=>e.kind==='WORK').length}} công tác) · tham dự {{pct(periodRate)}}</p>
  <button class="ex-btn" :disabled="exporting||loading" @click="doExport">{{exporting?'Đang tạo file…':'📊 Xuất Excel'}}</button>
  <p class="hint">File gồm 5 trang: tổng hợp theo ngành, theo người, cảnh báo nghỉ, danh sách buổi và chi tiết điểm danh.</p>
</section>

<section class="warn-card" :class="{ok:!warnings.length}">
  <div class="w-head"><button @click="stepMonth(-1)">‹</button><strong>⚠️ Nghỉ công tác từ {{ABSENCE_LIMIT}} lần · tháng {{warnLabel}}</strong><button @click="stepMonth(1)">›</button></div>
  <p v-if="!workInMonth" class="w-empty">Tháng này chưa có buổi công tác nào.</p>
  <p v-else-if="!warnings.length" class="w-empty">✅ Không ai nghỉ từ {{ABSENCE_LIMIT}} buổi công tác trở lên ({{workInMonth}} buổi trong tháng).</p>
  <div v-for="w in warnings" :key="w.memberId" class="w-row">
    <span class="w-name"><b>{{w.name}}</b><span v-if="branchOf(w.branchId)" class="w-br" :style="{'--c':branchOf(w.branchId)!.colorHex,'--t':textOn(branchOf(w.branchId)!.colorHex)}">{{branchOf(w.branchId)!.name}}</span></span>
    <span class="w-n">{{w.absent+w.excused}} lần</span>
    <small>{{[w.absent&&`${w.absent} vắng`,w.excused&&`${w.excused} có phép`].filter(Boolean).join(', ')}} · ngày {{w.dates.map(d=>`${d.slice(8,10)}/${d.slice(5,7)}`).join(', ')}}</small>
  </div>
  <p class="hint">Tính cả vắng có phép và không phép, trong số các buổi <b>công tác</b> của tháng (không tính họp).</p>
</section>

<div class="filter"><button v-for="k in (['ALL','MEETING','WORK'] as const)" :key="k" :class="{on:filter===k}" @click="filter=k">{{k==='ALL'?'Tất cả':`${EVENT_KIND[k].icon} ${EVENT_KIND[k].label}`}}</button></div>
<p v-if="loading&&!events.length" class="subtle center">Đang tải…</p>
<p v-else-if="loadError" class="warning">{{loadError}} <button class="link" @click="load">Thử lại</button></p>
<p v-else-if="!shown.length" class="subtle center">Chưa có buổi nào{{isSuper&&filter==='ALL'?'. Bấm "Tạo buổi họp / công tác" để bắt đầu.':'.'}}</p>
<div class="stack">
  <button v-for="e in shown" :key="e.id" class="ev" @click="openId=e.id">
    <div class="ev-top"><span class="kind" :style="{'--c':EVENT_KIND[e.kind].color}">{{EVENT_KIND[e.kind].icon}} {{EVENT_KIND[e.kind].label}}</span><span class="date">🗓 {{fmtDate(e.date)}}</span></div>
    <strong class="ev-title">{{e.title}}</strong>
    <div v-if="marksOf(e.id).length" class="bchips">
      <span v-for="b in branches" :key="b.id" class="bchip" :style="{'--c':b.colorHex,'--t':textOn(b.colorHex)}"><i>{{b.name}}</i>{{branchTally(e.id,b.id).total?`${branchTally(e.id,b.id).PRESENT+branchTally(e.id,b.id).LATE}/${branchTally(e.id,b.id).total}`:'—'}}</span>
      <span class="all">{{pct(rate(tally(marksOf(e.id))))}}</span>
    </div>
    <span v-else class="todo">{{isSuper||myBranch?'📋 Chưa điểm danh · bấm để điểm danh':'Chưa điểm danh'}}</span>
    <span v-if="!isSuper&&marksOf(e.id).length&&myBranchTodo(e.id)" class="todo">📋 Ngành bạn chưa điểm danh · bấm để điểm danh</span>
  </button>
</div>
<div v-if="toast" class="toast">{{toast}}</div>

<EventAttendanceSheet v-if="opened&&state.data" :key="opened.id" :event="opened" :events="events" :marks="marks" :branches="branches" :members="state.data.members" :classes="state.data.classes" :can-mark="canMark" :can-manage="isSuper" :start-branch="myBranch" @close="openId=null" @saved="onSaved" @edit="edit(opened)" @remove="remove(opened)"/>

<Teleport to="body"><div v-if="editing" class="overlay sheet-overlay edit-overlay" @click.self="editing=null"><section class="sheet">
  <div class="s-head"><strong>{{editing.id?'✏️ Sửa buổi':'📌 Tạo buổi'}}</strong><button class="x" @click="editing=null">✕</button></div>
  <div class="s-body">
    <div class="kinds"><button v-for="k in (['MEETING','WORK'] as const)" :key="k" :class="{on:editing.kind===k}" :style="{'--c':EVENT_KIND[k].color}" @click="editing.kind=k">{{EVENT_KIND[k].icon}} {{EVENT_KIND[k].label}}</button></div>
    <label>Tên buổi<input v-model="editing.title" :placeholder="editing.kind==='MEETING'?'Họp Ban điều hành tháng 12':'Dọn dẹp chuẩn bị Giáng Sinh'"/></label>
    <label>Ngày<input v-model="editing.date" type="date"/></label>
    <label>Ghi chú <small>(không bắt buộc)</small><textarea v-model="editing.notes" rows="3" placeholder="Địa điểm, nội dung…"></textarea></label>
    <p v-if="!editing.id" class="hint">Lưu xong sẽ mở ngay màn hình điểm danh của cả {{branches.length}} ngành.</p>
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
.export{display:grid;gap:9px;margin-bottom:14px;padding:13px}.ex-title{font-weight:900}
.chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.chips button,.filter button{flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:6px 11px;font-size:.8rem;font-weight:700;color:#475569}
.chips button.on,.filter button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}.dates label{display:grid;gap:4px;font-size:.76rem;font-weight:800;color:#475569}
.dates input{width:100%;min-width:0;min-height:42px;border:1px solid #dbe3ee;border-radius:10px;padding:8px;font-size:16px;background:#fff;-webkit-appearance:none;appearance:none}
.ex-sum{margin:0;font-size:.8rem;color:#334155;font-weight:700}
.ex-btn{border:0;background:#16a34a;color:#fff;border-radius:12px;padding:11px;font-weight:900}.ex-btn:disabled{opacity:.6}
.hint{margin:0;font-size:.74rem;color:#64748b}
.filter{display:flex;gap:6px;margin-bottom:10px}
.ev{width:100%;text-align:left;border:1px solid #e7edf5;background:#fff;border-radius:16px;padding:12px 13px;display:grid;gap:7px;color:#0f172a}
.ev-top{display:flex;justify-content:space-between;align-items:center;gap:8px}.date{font-size:.76rem;color:#64748b;font-weight:700}
.kind{background:color-mix(in srgb,var(--c) 12%,white);color:var(--c);border-radius:999px;padding:2px 9px;font-weight:900;font-size:.72rem}
.ev-title{font-size:.96rem;overflow-wrap:anywhere}
.bchips{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.bchip{display:inline-flex;align-items:center;gap:5px;border:1px solid color-mix(in srgb,var(--c) 40%,white);border-radius:999px;padding:2px 8px 2px 2px;font-size:.74rem;font-weight:800;color:#334155}
.bchip i{font-style:normal;background:var(--c);color:var(--t);border-radius:999px;padding:1px 7px}
.all{margin-left:auto;font-weight:900;color:#1d4ed8;font-size:.84rem}
.todo{font-size:.78rem;font-weight:800;color:#b45309}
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
.kinds{display:grid;grid-template-columns:1fr 1fr;gap:8px}.kinds button{border:1.5px solid #e2e8f0;background:#fff;border-radius:12px;padding:11px;font-weight:900;color:#475569}
.kinds button.on{border-color:var(--c);background:color-mix(in srgb,var(--c) 12%,white);color:var(--c)}
.err{margin:0;color:#b91c1c;font-weight:700;font-size:.82rem}
.s-foot{flex:none;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #eef2f7}.s-foot .primary-btn{width:100%;padding:13px}
</style>
