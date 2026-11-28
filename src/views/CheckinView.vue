<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import CheckinSheet from '@/components/CheckinSheet.vue'
import { useApp } from '@/composables/useApp'
import type { Schedule } from '@/types'
import { todayISO } from '@/utils/date'
import { checkinOpensAt, checkinStatus, checkinWindow, expectedPeople, hasPeople, timeOf, vnTime } from '@/utils/kpi'
// Members check themselves in here through the branch's shared thư ký login; leaders review it in Điểm danh
const router=useRouter();const {state,refresh,readOnly}=useApp()
onMounted(async()=>{await refresh();if(state.profile&&!readOnly.value)router.replace('/attendance')})
// Re-evaluate "opens at HH:MM" while the page stays open
const now=ref(new Date());const timer=setInterval(()=>now.value=new Date(),30_000);onUnmounted(()=>clearInterval(timer))
const today=computed(()=>{void now.value;return todayISO()})
const sessions=computed(()=>{
  const d=state.data,p=state.profile;if(!d||!p)return[]
  return d.schedules.filter(s=>s.date===today.value&&s.status!=='CANCELLED'&&s.branchId===p.branchId&&hasPeople(s,d))
    .sort((a,b)=>(timeOf(a,d)??'').localeCompare(timeOf(b,d)??''))
})
const windowOf=(s:Schedule)=>checkinWindow(s,state.data!,today.value,now.value)
const counts=(s:Schedule)=>{
  const d=state.data!;const ids=new Set([...expectedPeople(s,d).map(x=>x.member.id),...(d.checkins??[]).filter(c=>c.scheduleId===s.id).map(c=>c.memberId)])
  let pending=0,confirmed=0
  for(const id of ids){const st=checkinStatus(s,d,id);if(st==='pending')pending++;else if(st==='confirmed')confirmed++}
  return {pending,confirmed}
}
const branch=computed(()=>state.data?.branches.find(b=>b.id===state.profile?.branchId))
const open=ref<Schedule|null>(null)
</script>
<template><div class="page" v-if="state.data&&state.profile">
<div class="page-head"><div><div class="eyebrow">SINH HOẠT</div><h1>🙋 Check-in</h1></div><button class="back" @click="router.back()">‹ Quay lại</button></div>
<p class="note">Đã tham gia công việc hôm nay của <b :style="{color:branch?.colorHex}">Ngành {{branch?.name}}</b>? Chọn công việc, tìm tên mình và bấm <b>Tôi đã tham gia</b>. Check-in mở <b>1 tiếng trước giờ bắt đầu</b> tới hết ngày. Trưởng ngành sẽ kiểm tra lại trước khi tính điểm siêng năng.</p>
<div v-if="sessions.length" class="stack">
  <button v-for="s in sessions" :key="s.id" class="item" :class="windowOf(s)" :style="{'--c':branch?.colorHex}" :disabled="windowOf(s)!=='open'" @click="open=s">
    <div class="top"><strong>{{s.taskIcon}} {{s.taskName}}</strong><span v-if="windowOf(s)==='open'" class="go">Check-in ›</span><span v-else class="later">Mở lúc {{vnTime(checkinOpensAt(s,state.data))}}</span></div>
    <div class="meta">Hôm nay{{timeOf(s,state.data)?' · '+timeOf(s,state.data):''}} · {{s.assignees.length?s.assignees.map(a=>(a.type==='CLASS'?'👥 ':'👤 ')+a.label).join(', '):'👥 Cả ngành'}}</div>
    <div v-if="counts(s).pending||counts(s).confirmed" class="who"><span v-if="counts(s).pending">🙋 {{counts(s).pending}} chờ duyệt</span><span v-if="counts(s).confirmed">✅ {{counts(s).confirmed}} đã xác nhận</span></div>
  </button>
</div>
<p v-else class="subtle empty">Hôm nay ngành chưa có công việc nào để check-in.</p>
<CheckinSheet v-if="open" :schedule="open" :data="state.data" @close="open=null"/>
</div><div v-else class="page"><div class="surface">Đang tải dữ liệu…</div></div></template>
<style scoped>
.back{border:0;background:#fff;border-radius:12px;padding:9px 11px;font-weight:800;color:#475569;box-shadow:0 4px 14px rgba(15,23,42,.06)}
.note{margin:0 0 12px;background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;border-radius:12px;padding:9px 11px;font-size:.8rem;line-height:1.45;font-weight:600}
.item{width:100%;text-align:left;border:1px solid #e7edf5;border-left:5px solid var(--c);background:#fff;border-radius:14px;padding:11px 12px;display:grid;gap:4px;color:#0f172a}
.item.open{border-color:#ddd6fe;border-left-color:var(--c);background:#faf8ff}.item:disabled{opacity:.75}
.top{display:flex;justify-content:space-between;align-items:center;gap:8px}.top strong{font-size:.95rem}
.go{font-size:.78rem;font-weight:900;color:#fff;background:#7c3aed;border-radius:999px;padding:5px 10px;white-space:nowrap}
.later{font-size:.74rem;font-weight:800;color:#64748b;background:#f1f5f9;border-radius:999px;padding:4px 9px;white-space:nowrap}
.meta{font-size:.78rem;color:#64748b;font-weight:700}.who{display:flex;gap:10px;font-size:.78rem;font-weight:800;color:#6d28d9}
.empty{background:#fff;border-radius:14px;padding:14px;text-align:center}
</style>
