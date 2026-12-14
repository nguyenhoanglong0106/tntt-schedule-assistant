<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AttendanceSheet from '@/components/AttendanceSheet.vue'
import { useApp } from '@/composables/useApp'
import { outboxIds } from '@/services/attendanceOutbox'
import type { Schedule } from '@/types'
import { addDays, todayISO, weekdayLabel } from '@/utils/date'
import { deleteCheckin } from '@/services/dataService'
import { canMark, hasPeople, isRetiredTask, pendingAttendance, pendingCheckins, STATUS_META, timeOf, vnTime } from '@/utils/kpi'
const router=useRouter();const {state,refresh,readOnly}=useApp();const today=todayISO()
// Thư ký ngành cannot mark attendance; it checks members in instead
onMounted(async()=>{await refresh();if(readOnly.value)router.replace('/checkin')})
const open=ref<Schedule|null>(null)
const activeStatus=ref<'pending'|'upcoming'|'recent'>('pending')
// Self check-ins waiting for review; those schedules are left out of "Cần điểm danh" below to avoid listing them twice
const toReview=computed(()=>state.data&&state.profile?pendingCheckins(state.data,state.profile):[])
const pending=computed(()=>{
  const reviewIds=new Set(toReview.value.map(x=>x.schedule.id))
  return state.data&&state.profile?pendingAttendance(state.data,state.profile,today,14).filter(s=>!reviewIds.has(s.id)):[]
})
const upcoming=computed(()=>{
  if(!state.data||!state.profile)return []
  const from=today
  const to=addDays(today,14)
  const pendingIds=new Set(pending.value.map(s=>s.id))
  return state.data.schedules
    .filter(s=>s.date>=from&&s.date<=to&&s.status!=='CANCELLED'&&!isRetiredTask(s.taskCode)&&hasPeople(s,state.data!)&&canMark(s,state.profile!)&&!pendingIds.has(s.id))
    .sort((a,b)=>a.date.localeCompare(b.date)||(timeOf(a,state.data!)||'').localeCompare(timeOf(b,state.data!)||''))
})
const memberName=(id:string)=>state.data?.members.find(m=>m.id===id)?.fullName??'Chưa rõ'
const removing=ref<string|null>(null);const removeError=ref('')
async function removeCheckin(id:string,name:string){
  if(!confirm(`Xóa lượt check-in của ${name}? Dùng khi người này check-in nhầm hoặc không đúng sự thật.`))return
  removing.value=id;removeError.value=''
  try{await deleteCheckin(id);await refresh()}catch(e:any){removeError.value=e?.message??'Không xóa được lượt check-in'}finally{removing.value=null}
}
// Marked in the last 14 days, newest first, so a mistake can still be fixed
const recent=computed(()=>{
  if(!state.data||!state.profile)return[]
  const marked=new Set(state.data.attendance.map(a=>a.scheduleId));const from=addDays(today,-14)
  return state.data.schedules.filter(s=>marked.has(s.id)&&s.date>=from&&canMark(s,state.profile!)).sort((a,b)=>b.date.localeCompare(a.date))
})
function summary(s:Schedule){
  const rows=state.data?.attendance.filter(a=>a.scheduleId===s.id)??[]
  const own=rows.filter(r=>!r.isSubstitute);const ok=own.filter(r=>r.status==='PRESENT'||r.status==='LATE').length;const subs=rows.length-own.length
  return `${ok}/${own.length} có mặt${subs?` · 🔄 ${subs} làm thay`:''}`
}
// Class / whole-branch tasks are marked per person, so the name may not be among the assignees
const nameOf=(s:Schedule,a:{memberId?:string|null;classId?:string|null})=>s.assignees.find(x=>(a.memberId&&x.memberId===a.memberId)||(a.classId&&x.classId===a.classId))?.label??state.data?.members.find(m=>m.id===a.memberId)?.fullName??''
const absentees=(s:Schedule)=>(state.data?.attendance.filter(a=>a.scheduleId===s.id&&!a.isSubstitute&&(a.status==='ABSENT'||a.status==='EXCUSED'))??[]).map(a=>`${STATUS_META[a.status].icon} ${nameOf(s,a)}`)
const who=(s:Schedule)=>s.assignees.length?s.assignees.map(a=>(a.type==='CLASS'?'👥 ':'👤 ')+a.label).join(', '):'👥 Cả ngành'
const branchOf=(s:Schedule)=>state.data?.branches.find(b=>b.id===s.branchId)
const when=(s:Schedule)=>`${s.date===today?'Hôm nay':weekdayLabel(s.date)+' '+s.date.slice(8,10)+'/'+s.date.slice(5,7)}${timeOf(s,state.data!)?' · '+timeOf(s,state.data!):''}`
const isMarked=(s:Schedule)=>!!state.data?.attendance.some(a=>a.scheduleId===s.id)
async function saved(){open.value=null;await refresh()}
</script>
<template><div class="page" v-if="state.data&&state.profile&&!readOnly">
<div class="page-head"><div><div class="eyebrow">LỊCH PHÂN CÔNG</div><h1>📋 Điểm danh phân công</h1></div><div class="head-actions"><button class="kpi-link" @click="router.push('/reports?tab=sieng-nang')"><span>🏆 Siêng năng</span><b>›</b></button><button class="back" @click="router.back()">‹ Quay lại</button></div></div>
<template v-if="toReview.length">
<h2>🙋 Chờ duyệt check-in <span class="count-badge violet">{{toReview.reduce((n,x)=>n+x.checkins.length,0)}}</span></h2>
<p class="note">Thành viên tự báo đã tham gia qua tài khoản thư ký, <b>chưa được tính điểm</b>. Bấm <b>Duyệt</b> để mở điểm danh: người đã check-in có nhãn 🙋, sửa nếu cần rồi Lưu. Ai check-in nhầm hoặc sai sự thật thì bấm 🗑 để xóa.</p>
<p v-if="removeError" class="err">{{removeError}}</p>
<div class="stack"><div v-for="x in toReview" :key="x.schedule.id" class="item review" :style="{'--c':branchOf(x.schedule)?.colorHex}">
  <div class="top"><strong>{{x.schedule.taskIcon}} {{x.schedule.taskName}}</strong><button class="go" @click="open=x.schedule">Duyệt ›</button></div>
  <div class="meta">{{when(x.schedule)}} · {{branchOf(x.schedule)?.name}}<span v-if="isMarked(x.schedule)" class="marked-tag">đã điểm danh, có check-in mới</span></div>
  <div class="ci-list"><div v-for="c in x.checkins" :key="c.id" class="ci-row"><span>🙋 {{memberName(c.memberId)}} <small>{{vnTime(c.checkedInAt)}}</small></span><button class="del" :disabled="removing===c.id" :aria-label="`Xóa check-in của ${memberName(c.memberId)}`" @click="removeCheckin(c.id,memberName(c.memberId))">{{removing===c.id?'…':'🗑'}}</button></div></div>
</div></div>
</template>
<template v-if="pending.length">
<h2 style="margin:10px 0 6px">Cần điểm danh <span class="count-badge">{{pending.length}}</span></h2>
<div class="stack"><button v-for="s in pending" :key="s.id" class="item todo" :style="{'--c':branchOf(s)?.colorHex}" @click="open=s"><div class="top"><strong>{{s.taskIcon}} {{s.taskName}}</strong><span class="go">Điểm danh ›</span></div><div class="meta">{{when(s)}} · {{branchOf(s)?.name}}</div><div class="who">{{who(s)}}</div></button></div>
</template>
<h2>Sắp tới <span v-if="upcoming.length" class="count-badge">{{upcoming.length}}</span></h2>
<div v-if="upcoming.length" class="stack"><button v-for="s in upcoming" :key="s.id" class="item upcoming" :style="{'--c':branchOf(s)?.colorHex}" @click="open=s"><div class="top"><strong>{{s.taskIcon}} {{s.taskName}}</strong><span class="go">Xem lịch ›</span></div><div class="meta">{{when(s)}} · {{branchOf(s)?.name}}</div><div class="who">{{who(s)}}</div></button></div>
<p v-else class="subtle">Không có lịch phân công mới trong 14 ngày tới.</p>
<h2>Đã điểm danh (14 ngày qua)</h2>
<div v-if="recent.length" class="stack"><button v-for="s in recent" :key="s.id" class="item" :style="{'--c':branchOf(s)?.colorHex}" @click="open=s"><div class="top"><strong>{{s.taskIcon}} {{s.taskName}}</strong><span class="ok">{{summary(s)}}</span></div><div class="meta">{{when(s)}} · {{branchOf(s)?.name}}<span v-if="outboxIds.includes(s.id)" class="wait">⏳ Chờ gửi</span></div><div v-if="absentees(s).length" class="who">{{absentees(s).join(' · ')}}</div></button></div>
<p v-else class="subtle">Chưa có buổi nào được điểm danh.</p>
<AttendanceSheet v-if="open" :schedule="open" :data="state.data" @close="open=null" @saved="saved"/>
</div></template>
<style scoped>
.back{border:0;background:#fff;border-radius:12px;padding:7px 9px;font-weight:800;color:#475569;box-shadow:0 4px 14px rgba(15,23,42,.06)}
.head-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px}
.kpi-link{display:flex;align-items:center;gap:4px;border:0;background:linear-gradient(135deg,#f59e0b,#ea580c);color:#fff;border-radius:10px;padding:7px 9px;font-size:.76rem;font-weight:900;box-shadow:0 4px 12px rgba(234,88,12,.16);white-space:nowrap}
.count-badge{background:#dc2626;color:#fff;border-radius:999px;padding:1px 8px;font-size:.78rem;vertical-align:middle}
.item{width:100%;text-align:left;border:1px solid #e7edf5;border-left:5px solid var(--c);background:#fff;border-radius:14px;padding:8px 10px;display:grid;gap:3px;color:#0f172a}
.item.todo{border-color:#fed7aa;border-left-color:var(--c);background:#fffbf5}
.item.upcoming{border-color:#bfdbfe;border-left-color:var(--c);background:#eff6ff}.item.upcoming .go{background:#2563eb}
.top{display:flex;justify-content:space-between;align-items:center;gap:8px}.top strong{font-size:.93rem}
.go{font-size:.76rem;font-weight:900;color:#fff;background:#ea580c;border-radius:999px;padding:4px 9px;white-space:nowrap}
.ok{font-size:.76rem;font-weight:800;color:#15803d;white-space:nowrap}
.meta{font-size:.78rem;color:#64748b;font-weight:700}.wait{margin-left:6px;color:#c2410c;background:#fff7ed;border-radius:999px;padding:1px 7px;font-weight:800;white-space:nowrap}.who{font-size:.8rem;color:#475569}
.note{margin:0;background:#eff6ff;border:1px solid #dbeafe;color:#1e3a8a;border-radius:12px;padding:8px 10px;font-size:.76rem;line-height:1.45;font-weight:600}
.count-badge.violet{background:#7c3aed}.item.review{border-color:#ddd6fe;border-left-color:var(--c);background:#faf8ff}.item.review .go{border:0;background:#7c3aed}
.marked-tag{margin-left:6px;color:#6d28d9;background:#f5f3ff;border-radius:999px;padding:1px 7px;font-weight:800;white-space:nowrap}
.ci-list{display:grid;gap:5px;margin-top:3px}.ci-row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:.86rem;font-weight:700;color:#334155}.ci-row small{color:#64748b;font-weight:700}
.del{flex:none;border:0;background:#fef2f2;color:#b91c1c;border-radius:9px;width:34px;height:32px;font-size:.9rem}.del:disabled{opacity:.5}
.err{margin:0 0 8px;color:#b91c1c;font-weight:700;font-size:.82rem}
</style>
