<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ScheduleCard from '@/components/ScheduleCard.vue'
import EmptyState from '@/components/EmptyState.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useApp } from '@/composables/useApp'
import type { Schedule } from '@/types'
import { addMonths, datesOfMonth, datesOfWeek, formatDate, monthLabel, readingBranchForDate, todayISO, weekLabel } from '@/utils/date'
import { checkinWindow, hasPeople, pendingAttendance, pendingCheckins } from '@/utils/kpi'
import { latestUnseenMeeting } from '@/services/meetingService'
import { breakfastGlance } from '@/services/breakfastService'
import { monthWorkMisses } from '@/services/eventService'
import { absenceWarnings, ABSENCE_LIMIT } from '@/utils/eventReport'
import { eventsToMark } from '@/utils/eventTodo'
import { deadlineDay, isOpen, upcomingBreakfast } from '@/utils/breakfast'

const router=useRouter();const {state,refresh,readOnly,isSuper}=useApp()
const today=todayISO();const selectedDate=ref(today);const monthCursor=ref(today)
// New meeting documents nobody here has opened yet; quietly skipped offline
const newMeeting=ref<{id:string;title:string}|null>(null)
// Sunday breakfast: a leader who hasn't chosen yet, Ban điều hành once choosing has closed, everyone once it's ordered
const bfWeek=upcomingBreakfast(today);const bf=ref<Awaited<ReturnType<typeof breakfastGlance>>|null>(null)
// Members who already missed ABSENCE_LIMIT công tác this month (leaders and Ban điều hành; the thư ký login cannot read them)
const misses=ref<Awaited<ReturnType<typeof monthWorkMisses>>|null>(null)
onMounted(()=>{refresh();latestUnseenMeeting().then(m=>newMeeting.value=m).catch(()=>undefined);breakfastGlance(bfWeek).then(g=>bf.value=g).catch(()=>undefined);monthWorkMisses(today.slice(0,7)).then(r=>misses.value=r).catch(()=>undefined)})
const absentees=computed(()=>{const p=state.profile;if(!misses.value||!p||readOnly.value||p.role!=='SUPER_ADMIN')return 0;return absenceWarnings(misses.value.events,misses.value.marks).length})
const bfBanner=computed(()=>{
  const g=bf.value,p=state.profile;if(!g?.menu||!p)return null
  const dm=(d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}`,st=g.status?.status??'OPEN'
  if(st==='ORDERED')return{todo:false,text:`🍜 Ăn sáng CN ${dm(bfWeek)}:`,bold:g.finalNames.join(', '),go:'Xem ›'}
  if(st==='SKIPPED')return null
  if(isOpen(bfWeek))return p.role==='BRANCH_ADMIN'&&p.branchId&&!g.votedBranchIds.includes(p.branchId)?{todo:true,text:`🍜 Ngành chưa chọn món ăn sáng CN ${dm(bfWeek)}, hạn chót`,bold:`T6 ${dm(deadlineDay(bfWeek))}`,go:'Chọn món ›'}:null
  return p.role==='SUPER_ADMIN'?{todo:true,text:`🍜 Hết hạn chọn món CN ${dm(bfWeek)}:`,bold:`${g.votedBranchIds.length}/${state.data?.branches.length??5} ngành đã chọn`,go:'Chốt món ›'}:null
})
const readingBranchToday=computed(()=>state.data?readingBranchForDate(today,state.data.rotation,state.data.branches):undefined)
const readingCount=computed(()=>{if(!state.data||!readingBranchToday.value)return{done:0,total:4};const days=datesOfWeek(today).filter(d=>[1,2,4,0].includes(new Date(`${d}T12:00:00+07:00`).getDay()));const done=days.filter(d=>state.data!.schedules.some(s=>s.taskCode==='READING'&&s.date===d&&s.branchId===readingBranchToday.value!.id&&s.assignees.length)).length;return{done,total:4}})
const needsAttention=computed(()=>Math.max(0,readingCount.value.total-readingCount.value.done))
const isReadingDay=(d:string)=>[1,2,4,0].includes(new Date(`${d}T12:00:00+07:00`).getDay())
const monthDays=computed(()=>datesOfMonth(monthCursor.value))
function readingBranchOf(d:string){return state.data&&isReadingDay(d)?readingBranchForDate(d,state.data.rotation,state.data.branches):undefined}
const selectedSchedules=computed(()=>state.data?.schedules.filter(s=>s.date===selectedDate.value&&(!readOnly.value||s.branchId===state.profile?.branchId)).sort((a,b)=>(a.startTime||'99:99').localeCompare(b.startTime||'99:99'))??[])
function branchOf(s:Schedule){return state.data?.branches.find(b=>b.id===s.branchId)}
const toMark=computed(()=>state.data&&state.profile?pendingAttendance(state.data,state.profile,today,0).length:0)
// Ban điều hành: công tác already started (last 30 days) that nobody has marked
const workTodo=computed(()=>isSuper.value?eventsToMark(state.data?.orgEvents??[],state.data?.orgMarks??[]).filter(e=>e.kind==='WORK'):[])
const openWork=()=>router.push(workTodo.value.length===1?`/attendance?tab=cong-tac&open=${workTodo.value[0].id}`:'/reminders')
// Leaders: self check-ins waiting for review. Thư ký (members): today's sessions open for check-in
const toReview=computed(()=>state.data&&state.profile?pendingCheckins(state.data,state.profile).reduce((n,x)=>n+x.checkins.length,0):0)
const canCheckIn=computed(()=>!!state.data&&readOnly.value&&state.data.schedules.some(s=>s.branchId===state.profile?.branchId&&hasPeople(s,state.data!)&&checkinWindow(s,state.data!,today)==='open'))
</script>
<template><div class="page" v-if="state.data&&state.profile"><div class="page-head"><div><div class="eyebrow">TNTT SCHEDULE</div><h1>Xin chào, {{state.profile.role==='SUPER_ADMIN'?'Ban Điều Hành':state.profile.fullName}} 👋</h1><div class="subtle">Tuần {{weekLabel(today)}}</div></div><button class="me" aria-label="Cá nhân" @click="router.push('/profile')"><UserAvatar :role="state.profile.role" :branch="state.data.branches.find(b=>b.id===state.profile?.branchId)" :size="44"/></button></div>
<button v-if="newMeeting" class="mark-banner meet" @click="router.push('/meetings')"><span>📁 Tài liệu mới: <b>{{newMeeting.title}}</b></span><span class="go">Xem ›</span></button>
<button v-if="bfBanner" class="mark-banner" :class="bfBanner.todo?'food':'meal'" @click="router.push('/breakfast')"><span>{{bfBanner.text}} <b>{{bfBanner.bold}}</b></span><span class="go">{{bfBanner.go}}</span></button>
<button v-if="canCheckIn" class="mark-banner checkin" @click="router.push('/checkin')"><span>🙋 Đã tham gia công việc hôm nay? <b>Check-in</b> để trưởng ngành ghi nhận</span><span class="go">Check-in ›</span></button>
<button v-if="absentees" class="mark-banner absent" @click="router.push('/attendance?tab=cong-tac')"><span>⚠️ <b>{{absentees}}</b> người đã nghỉ công tác từ {{ABSENCE_LIMIT}} lần trong tháng {{Number(today.slice(5,7))}}</span><span class="go">Xem ›</span></button>
<button v-if="toReview" class="mark-banner checkin" @click="router.push('/attendance/schedules')"><span>🙋 Có <b>{{toReview}}</b> lượt tự check-in chờ duyệt</span><span class="go">Duyệt ›</span></button>
<button v-if="toMark" class="mark-banner" @click="router.push('/attendance/schedules')"><span>📋 Có <b>{{toMark}}</b> công việc hôm nay chưa điểm danh</span><span class="go">Điểm danh ›</span></button>
<button v-if="workTodo.length" class="mark-banner" @click="openWork"><span v-if="workTodo.length===1">🛠️ Chưa điểm danh {{workTodo[0].date===today?'hôm nay':`${workTodo[0].date.slice(8,10)}/${workTodo[0].date.slice(5,7)}`}}: <b>{{workTodo[0].title}}</b></span><span v-else>🛠️ Có <b>{{workTodo.length}}</b> buổi công tác chưa điểm danh</span><span class="go">Điểm danh ›</span></button>
<template v-if="!readOnly"><h2 class="tight">Cần xử lý</h2><div v-if="needsAttention" class="warning">⚠️ Còn {{needsAttention}} ngày đọc sách chưa có người phụ trách trong tuần này.</div><div v-else class="surface">✅ Phân công đọc sách tuần này đã đầy đủ.</div></template>
<section class="surface month-card">
<div class="month-head"><button class="icon-btn" @click="monthCursor=addMonths(monthCursor,-1)">‹</button><strong>{{monthLabel(monthCursor)}}</strong><button class="icon-btn" @click="monthCursor=addMonths(monthCursor,1)">›</button></div>
<div class="weekday-row"><span v-for="w in ['T2','T3','T4','T5','T6','T7','CN']" :key="w">{{w}}</span></div>
<div class="month-grid">
<button v-for="c in monthDays" :key="c.date" class="day-cell" :class="{muted:!c.inMonth,selected:c.date===selectedDate,today:c.date===today}" :style="readingBranchOf(c.date)?{'--c':readingBranchOf(c.date)!.colorHex}:{}" @click="selectedDate=c.date">
<span>{{Number(c.date.slice(8,10))}}</span><i v-if="readingBranchOf(c.date)"></i>
</button>
</div>
</section>
<h2 class="tight">{{selectedDate===today?'Hôm nay':formatDate(selectedDate)}}</h2><div class="stack" v-if="selectedSchedules.length"><ScheduleCard v-for="s in selectedSchedules" :key="s.id" :schedule="s" :branch="branchOf(s)"/></div><EmptyState v-else class="compact" title="Chưa có công việc" :text="readOnly?'Ngày này ngành chưa có lịch.':'Bạn có thể tạo lịch nhanh hoặc hỏi AI.'"/>
</div><div v-else class="page"><div class="surface">Đang tải dữ liệu…</div></div></template>
<style scoped>.mark-banner.absent{border-color:#fecaca;background:#fef2f2;color:#991b1b;margin-bottom:8px}.mark-banner.absent .go{background:#dc2626}.mark-banner.checkin{border-color:#ddd6fe;background:#f5f3ff;color:#4c1d95;margin-bottom:8px}.mark-banner.checkin .go{background:#7c3aed}.me{-webkit-appearance:none;appearance:none;border:0;background:transparent;padding:4px;margin:0;line-height:0;border-radius:50%;box-shadow:none}.mark-banner.meet{border-color:#bfdbfe;background:#eff6ff;color:#1e3a8a;margin-bottom:8px}.mark-banner.meet .go{background:#1d4ed8}.mark-banner.food{border-color:#fde68a;background:#fffbeb;color:#92400e;margin-bottom:8px}.mark-banner.food .go{background:#d97706}.mark-banner.meal{border-color:#a7f3d0;background:#ecfdf5;color:#065f46;margin-bottom:8px}.mark-banner.meal .go{background:#16a34a}.mark-banner{width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;border:1px solid #fed7aa;background:#fff7ed;color:#9a3412;border-radius:15px;padding:11px 12px;margin-bottom:12px;font-weight:700;font-size:.86rem;text-align:left}.mark-banner > span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mark-banner .go{background:#ea580c;color:#fff;border-radius:999px;padding:4px 10px;font-size:.76rem;font-weight:900;white-space:nowrap}.tight{margin:14px 0 8px}:deep(.empty.compact){padding:14px 18px}:deep(.empty.compact .icon){font-size:1.4rem;margin-bottom:4px}.month-card{padding:12px;margin-top:16px}.month-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-weight:800;font-size:.9rem}.month-head .icon-btn{width:28px;height:28px;box-shadow:none;border:1px solid #e2e8f0}.weekday-row{display:grid;grid-template-columns:repeat(7,1fr);text-align:center;font-size:.66rem;font-weight:800;color:#94a3b8;margin-bottom:3px}.month-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}.day-cell{position:relative;aspect-ratio:1/0.8;border:0;background:transparent;border-radius:9px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-weight:700;font-size:.82rem;color:#334155}.day-cell.muted{color:#cbd5e1}.day-cell[style*="--c"]{background:color-mix(in srgb,var(--c) 14%,white)}.day-cell i{width:4px;height:4px;border-radius:50%;background:var(--c,transparent)}.day-cell.today span{text-decoration:underline;text-decoration-color:#94a3b8}.day-cell.selected{background:#1d4ed8!important;color:#fff}.day-cell.selected i{background:#fff!important}</style>
