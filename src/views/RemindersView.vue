<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import EmptyState from '@/components/EmptyState.vue'
import BranchBadge from '@/components/BranchBadge.vue'
import AttendanceSheet from '@/components/AttendanceSheet.vue'
import InstallAppSheet from '@/components/InstallAppSheet.vue'
import { isRetiredTask, pendingAttendance, pendingCheckins } from '@/utils/kpi'
import { listEvents } from '@/services/eventService'
import { useRouter } from 'vue-router'
import { useApp } from '@/composables/useApp'
import { deleteNotification, deleteReadNotifications, markNotificationRead } from '@/services/dataService'
import { addDays, formatDate, todayISO } from '@/utils/date'
import { eventIncludesBranch, eventScopeLabel } from '@/utils/eventScope'
import type { EventMark, OrgEvent, Schedule } from '@/types'
import { registerPushSubscription, unregisterPushSubscription } from '@/utils/pushNotifications'
import { isSupabaseConfigured } from '@/lib/supabase'

type PushState='unavailable'|'unsupported'|'blocked'|'off'|'on'
const PUSH_FLAG='tntt-push-on'
const readFlag=()=>{try{return localStorage.getItem(PUSH_FLAG)==='1'}catch{return false}}
const writeFlag=(on:boolean)=>{try{on?localStorage.setItem(PUSH_FLAG,'1'):localStorage.removeItem(PUSH_FLAG)}catch{}}
const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)
// Resolved synchronously so the card renders its real state immediately instead of flipping after network calls
function initialPushState():PushState{
  if(!isSupabaseConfigured||!import.meta.env.VITE_FIREBASE_API_KEY?.trim())return'unavailable'
  if(!('PushManager' in window)||typeof Notification==='undefined')return'unsupported'
  if(Notification.permission==='denied')return'blocked'
  return Notification.permission==='granted'&&readFlag()?'on':'off'
}
const pushState=ref<PushState>(initialPushState());const pushBusy=ref(false);const pushError=ref('');const showInstall=ref(false)
const {state,refresh,readOnly,isSuper}=useApp();const router=useRouter()
// Công tác and meetings of the Đoàn (the thư ký login sees only the công tác). Quietly skipped offline.
const orgEvents=ref<OrgEvent[]>([]);const orgMarks=ref<EventMark[]>([])
onMounted(()=>{
  // The thư ký login sees the Đoàn's công tác (not meetings or attendance), so it is loaded for everyone
  refresh().then(()=>{if(state.profile)listEvents().then(r=>{orgEvents.value=r.events;orgMarks.value=r.marks}).catch(()=>undefined)})
  // keep the server copy of this device's token fresh; only surface a change if it actually fails
  if(pushState.value==='on')registerPushSubscription().then(ok=>{if(!ok){pushState.value=initialPushState()==='blocked'?'blocked':'off';writeFlag(false)}})
})
async function togglePush(){
  if(pushBusy.value)return
  pushBusy.value=true;pushError.value=''
  try{
    if(pushState.value==='on'){
      await unregisterPushSubscription()
      writeFlag(false);pushState.value='off'
    }else{
      const ok=await registerPushSubscription()
      if(ok){writeFlag(true);pushState.value='on'}
      else if(Notification.permission==='denied')pushState.value='blocked'
      else pushError.value='Chưa bật được thông báo. Vui lòng thử lại.'
    }
  }finally{pushBusy.value=false}
}
const pushStatus=computed(()=>pushBusy.value
  ?(pushState.value==='on'?'Đang tắt…':'Đang bật…')
  :pushState.value==='on'?'Đang bật · nhận nhắc việc kể cả khi đóng app'
  :'Đang tắt · bật để nhận nhắc việc trên điện thoại')
// Thư ký ngành follows its own branch; Vệ sinh is a công tác of the Đoàn now, listed with the công tác below
const upcoming=computed(()=>state.data?.schedules.filter(s=>s.date>=todayISO()&&s.status!=='COMPLETED'&&s.status!=='CANCELLED'&&!isRetiredTask(s.taskCode)&&(!readOnly.value||s.branchId===state.profile?.branchId)).sort((a,b)=>(a.date+(timeOf(a)??'99:99')).localeCompare(b.date+(timeOf(b)??'99:99'))).slice(0,30)??[])
// The Đoàn's công tác and meetings of the next two weeks, shown on their day with the schedules
const upcomingEvents=computed(()=>orgEvents.value.filter(e=>isSuper.value||e.kind==='MEETING').filter(e=>e.date>=todayISO()&&e.date<=addDays(todayISO(),14)&&(!readOnly.value||!e.branchId||e.branchId===state.profile?.branchId)))
// Group by day so the date is shown once as a heading
const upcomingByDay=computed(()=>{
  const dates=[...new Set([...upcoming.value.map(s=>s.date),...upcomingEvents.value.map(e=>e.date)])].sort()
  return dates.map(date=>({date,items:upcoming.value.filter(s=>s.date===date),events:upcomingEvents.value.filter(e=>e.date===date)}))
})
// Công tác / meetings of the last 30 days not marked yet: by anyone (Ban điều hành), or for my branch (a branch leader)
const eventTodo=computed(()=>{
  const p=state.profile;if(!p||readOnly.value)return[]
  const mine=p.role==='SUPER_ADMIN'?null:p.branchId
  return orgEvents.value
    .filter(e=>isSuper.value)
    .filter(e=>e.date<=todayISO()&&e.date>=addDays(todayISO(),-30))
    .filter(e=>!mine||eventIncludesBranch(e,mine))
    .filter(e=>{const own=orgMarks.value.filter(m=>m.eventId===e.id);return mine?!own.some(m=>m.branchId===mine):!own.length})
    .sort((a,b)=>b.date.localeCompare(a.date))
})
const openEvent=(e:OrgEvent)=>router.push(`/attendance?tab=${e.kind==='MEETING'?'hop':'cong-tac'}&open=${e.id}`)
const eventWhen=(e:OrgEvent)=>e.date===todayISO()?'Hôm nay':formatDate(e.date)
const eventScope=(e:OrgEvent)=>eventScopeLabel(e,state.data?.branches??[])
const WEEKDAYS=['Chủ nhật','Thứ 2','Thứ 3','Thứ 4','Thứ 5','Thứ 6','Thứ 7']
const dayHeading=(d:string)=>`${d===todayISO()?'Hôm nay':d===addDays(todayISO(),1)?'Ngày mai':WEEKDAYS[new Date(`${d}T12:00:00+07:00`).getDay()]} · ${formatDate(d)}`
const unread=computed(()=>state.data?.notifications.filter(n=>!n.readAt)??[])
const allReadNotifications=computed(()=>state.data?.notifications.filter(n=>n.readAt)??[])
const showAllRead=ref(true)
const readNotifications=computed(()=>showAllRead.value?allReadNotifications.value:allReadNotifications.value.slice(0,10))
// Schedules without their own time are reminded at the branch default, so show that.
const timeOf=(s:Schedule)=>s.startTime??state.data?.taskTypeBranchTimes.find(t=>t.taskTypeId===s.taskTypeId&&t.branchId===s.branchId)?.startTime??null
async function read(id:string){await markNotificationRead(id);await refresh()}
async function removeReadNotification(id:string){
  if(!confirm('Xóa thông báo đã đọc này?'))return
  await deleteNotification(id);await refresh()
}
async function removeAllReadNotifications(){
  if(!confirm(`Xóa tất cả ${allReadNotifications.value.length} thông báo đã xem?`))return
  await deleteReadNotifications();await refresh()
}
const toReview=computed(()=>state.data&&state.profile?pendingCheckins(state.data,state.profile):[])
const checkinCount=computed(()=>toReview.value.reduce((count,item)=>count+item.checkins.length,0))
const toMark=computed(()=>{
  if(!state.data||!state.profile)return[]
  const reviewIds=new Set(toReview.value.map(item=>item.schedule.id))
  return pendingAttendance(state.data,state.profile,todayISO(),0).filter(schedule=>!reviewIds.has(schedule.id))
})
const marking=ref<Schedule|null>(null)
async function marked(){marking.value=null;await refresh()}
const markWhen=(s:Schedule)=>`${s.date===todayISO()?'Hôm nay':formatDate(s.date)}${timeOf(s)?' · '+timeOf(s)!.slice(0,5):''}`
</script>
<template><div class="page" v-if="state.data"><div class="eyebrow">NHẮC VIỆC</div><h1>Thông báo 🔔</h1>
<div class="push-card" :class="pushState" v-if="pushState!=='unavailable'">
  <template v-if="pushState==='on'||pushState==='off'">
    <label class="push-row">
      <div class="push-info"><strong>📲 Thông báo điện thoại</strong><small><span class="dot"></span>{{pushStatus}}</small></div>
      <button type="button" role="switch" class="switch" :aria-checked="pushState==='on'" :disabled="pushBusy" @click="togglePush"><span class="knob"></span></button>
    </label>
    <p v-if="pushError" class="push-error">{{pushError}}</p>
  </template>
  <div v-else-if="pushState==='blocked'" class="push-info"><strong>📲 Thông báo điện thoại · Đang bị chặn</strong><small>Trình duyệt đang chặn thông báo của trang này. Mở cài đặt trang (biểu tượng 🔒 cạnh địa chỉ) → Thông báo → Cho phép, rồi tải lại trang.</small></div>
  <div v-else-if="pushState==='unsupported'" class="push-info"><strong>📲 Thông báo điện thoại · Chưa hỗ trợ</strong><small>{{isIOS?'Trên iPhone/iPad: bấm Chia sẻ → “Thêm vào MH chính”, rồi mở app từ màn hình chính để bật thông báo.':'Trình duyệt này không hỗ trợ thông báo đẩy. Hãy dùng Chrome, Edge hoặc Firefox.'}}</small><button v-if="isIOS" class="install-guide" @click="showInstall=true">📲 Xem từng bước cài app</button></div>
</div>
<section v-if="toMark.length||eventTodo.length||toReview.length" class="mark"><div class="mark-head"><strong>📋 Cần điểm danh <span class="mark-count">{{toMark.length+eventTodo.length+toReview.length}}</span></strong><RouterLink v-if="toMark.length" to="/attendance/schedules">Xem lịch hôm nay ›</RouterLink></div>
<button v-if="checkinCount" class="mark-item" @click="router.push('/attendance/schedules')"><div class="mark-main"><strong>🙋 Chờ duyệt check-in</strong><small>{{checkinCount}} lượt tự check-in</small></div><span class="mark-go">Duyệt</span></button>
<button v-for="e in eventTodo.slice(0,5)" :key="e.id" class="mark-item" @click="openEvent(e)"><div class="mark-main"><strong>{{e.kind==='MEETING'?'📁':'🛠️'}} {{e.title}}</strong><small>{{eventWhen(e)}} · {{e.kind==='MEETING'?'Họp':'Công tác'}} · {{eventScope(e)}}</small></div><span class="mark-go">Điểm danh</span></button>
<button v-for="s in toMark.slice(0,5)" :key="s.id" class="mark-item" @click="marking=s"><div class="mark-main"><strong>{{s.taskIcon}} {{s.taskName}}</strong><small>{{markWhen(s)}} · {{state.data.branches.find(b=>b.id===s.branchId)?.name}} · {{s.assignees.length?`${s.assignees.length} người/lớp`:"cả ngành"}}</small></div><span class="mark-go">Điểm danh</span></button></section>
<div class="stack" v-if="unread.length"><button class="notice" v-for="n in unread" :key="n.id" @click="read(n.id)"><strong>{{n.title}}</strong><span>{{n.body}}</span><small>Nhấn để đánh dấu đã xem</small></button></div><div v-else class="surface subtle">Không có thông báo mới.</div>
<section v-if="allReadNotifications.length" class="read-notices">
  <div class="read-notices-head">
    <strong>Thông báo đã xem <span>{{allReadNotifications.length}}</span></strong>
    <div class="read-actions">
      <button type="button" @click="showAllRead=true">Xem tất cả ({{allReadNotifications.length}})</button>
      <button type="button" class="delete-all" @click="removeAllReadNotifications">🗑 Xóa tất cả</button>
    </div>
  </div>
  <div class="read-list">
    <div v-for="n in readNotifications" :key="n.id" class="read-row">
      <div><strong>{{n.title}}</strong><small>{{n.body}}</small></div>
      <button type="button" :aria-label="`Xóa thông báo ${n.title}`" @click.stop="removeReadNotification(n.id)">🗑</button>
    </div>
  </div>
</section>
<h2>Lịch sắp tới</h2><div v-if="upcomingByDay.length" class="days"><section v-for="g in upcomingByDay" :key="g.date"><h3 class="day-head">{{dayHeading(g.date)}}</h3><div class="stack"><article class="surface up doan" v-for="e in g.events" :key="e.id"><div class="up-top"><strong class="up-title">{{e.kind==='MEETING'?'📁':'🛠️'}} {{e.title}}</strong><span class="doan-tag">{{eventScope(e)}}</span></div><div class="up-line">{{e.kind==='MEETING'?'Họp':'Công tác'}}<template v-if="e.notes"> · {{e.notes}}</template></div></article><article class="surface up" v-for="s in g.items" :key="s.id"><div class="up-top"><strong class="up-title">{{s.taskIcon}} {{s.taskName}}</strong><BranchBadge small :branch="state.data.branches.find(b=>b.id===s.branchId)"/></div><div class="up-line"><b v-if="timeOf(s)">{{timeOf(s)}} · </b>{{s.assignees.map(a=>a.label).join(', ')||'Cả ngành'}}</div></article></div></section></div><EmptyState v-else title="Chưa có lịch sắp tới"/>
<AttendanceSheet v-if="marking" :schedule="marking" :data="state.data" @close="marking=null" @saved="marked"/><InstallAppSheet v-if="showInstall" @close="showInstall=false"/></div></template>
<style scoped>.mark{background:#fff7ed;border:1px solid #fed7aa;border-radius:16px;padding:11px;display:grid;gap:7px;margin-bottom:12px}.mark-head{display:flex;justify-content:space-between;align-items:center;color:#9a3412}.mark-head a{font-size:.78rem;font-weight:800;color:#ea580c;text-decoration:none}.mark-count{background:#dc2626;color:#fff;border-radius:999px;padding:1px 7px;font-size:.74rem}.mark-item{display:flex;align-items:center;gap:8px;border:0;background:#fff;border-radius:12px;padding:9px 10px;text-align:left;color:#0f172a}.mark-main{flex:1;min-width:0;display:grid}.mark-main strong{font-size:.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mark-main small{color:#64748b;font-size:.74rem}.mark-go{background:#ea580c;color:#fff;border-radius:999px;padding:5px 10px;font-size:.76rem;font-weight:900;white-space:nowrap}
.up.doan{border-color:#99f6e4;background:#f0fdfa}.doan-tag{flex:none;background:#0d9488;color:#fff;border-radius:999px;padding:2px 8px;font-size:.7rem;font-weight:800}
.notice{border:1px solid #bfdbfe;background:#eff6ff;border-radius:15px;padding:12px;text-align:left;color:#1e3a8a}.notice strong,.notice span,.notice small{display:block}.notice span{margin-top:4px}.notice small{color:#64748b;margin-top:6px}.read-notices{margin-top:10px;border:1px solid #e2e8f0;background:#fff;border-radius:14px;padding:8px 10px}.read-notices-head{display:flex;justify-content:space-between;align-items:center;gap:8px}.read-notices-head>strong{font-size:.82rem;color:#475569}.read-notices-head>strong span{background:#e2e8f0;border-radius:999px;padding:1px 7px;font-size:.72rem}.read-actions{display:flex;justify-content:flex-end;gap:6px}.read-actions button{border:1px solid #bfdbfe;background:#eff6ff;color:#1d4ed8;border-radius:999px;padding:5px 9px;font-size:.72rem;font-weight:800}.read-actions .delete-all{border-color:#fecaca;background:#fef2f2;color:#b91c1c}.read-list{display:grid;gap:5px;margin-top:7px}.read-row{display:grid;grid-template-columns:minmax(0,1fr) 34px;gap:8px;align-items:center;border-top:1px solid #eef2f7;padding-top:7px}.read-row div{min-width:0;display:grid}.read-row strong{font-size:.78rem;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.read-row small{font-size:.72rem;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.read-row button{width:34px;height:34px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:9px}.days{display:grid;gap:14px}.day-head{margin:0 0 7px;font-size:.8rem;font-weight:800;color:#475569;letter-spacing:.01em}.up{padding:12px 15px;min-width:0}.up-top{display:flex;align-items:center;gap:8px;min-width:0}.up-title{flex:1;min-width:0;font-size:.95rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.up-line{margin-top:6px;font-size:.84rem;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.up-line b{color:#1e293b}.push-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;padding:12px 14px;margin-bottom:12px;transition:background .2s,border-color .2s}.push-card.on{background:#ecfdf5;border-color:#a7f3d0}.push-card.blocked{background:#fff7ed;border-color:#fed7aa}
.install-guide{margin-top:8px;border:0;border-radius:999px;padding:7px 12px;background:#eef2ff;color:#3730a3;font-weight:800;font-size:.78rem}.push-row{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer}.push-info strong{display:block;font-size:.88rem}.push-info small{display:flex;align-items:flex-start;gap:6px;font-size:.76rem;color:#64748b;margin-top:4px;line-height:1.4}.dot{flex-shrink:0;width:8px;height:8px;margin-top:.3em;border-radius:50%;background:#94a3b8}.push-card.on .dot{background:#10b981}.push-card.on small{color:#047857;font-weight:600}.switch{flex-shrink:0;position:relative;width:52px;height:30px;border:0;border-radius:999px;background:#cbd5e1;padding:0;transition:background .2s}.switch[aria-checked="true"]{background:#10b981}.switch:disabled{opacity:.6}.switch:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}.knob{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .2s}.switch[aria-checked="true"] .knob{transform:translateX(22px)}.push-error{margin:8px 0 0;font-size:.76rem;color:#b91c1c}</style>
