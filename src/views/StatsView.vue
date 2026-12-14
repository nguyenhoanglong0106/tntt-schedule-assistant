<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useApp } from '@/composables/useApp'
import { addDays, addMonths, monthLabel, startOfWeek, todayISO, weekLabel } from '@/utils/date'
import { homeBranch } from '@/utils/roles'

// Shown alone, or as a tab of a hub page (📋 Điểm danh / 📊 Thống kê & báo cáo) that has its own heading
const props=withDefaults(defineProps<{embedded?:boolean}>(),{embedded:false})
const router=useRouter();const {state,refresh,isSuper}=useApp()
type StatsPeriod='week'|'month'|'year'
const period=ref<StatsPeriod>('month')
const month=ref(todayISO().slice(0,7))
const week=ref(startOfWeek(todayISO()))
const year=ref(todayISO().slice(0,4))
const periodRange=computed(()=>{
  if(period.value==='week'){
    const from=startOfWeek(week.value)
    const to=addDays(from,6)
    return{from,to,label:`Tuần ${weekLabel(from)}`}
  }
  if(period.value==='month'){
    const from=`${month.value}-01`
    const to=addDays(addMonths(from,1),-1)
    return{from,to,label:monthLabel(from)}
  }
  const from=`${year.value}-01-01`,to=`${year.value}-12-31`
  return{from,to,label:`Năm ${year.value}`}
})
// Everyone may view every branch ("xem chung"); branch admins start on their own branch.
const ownBranch=()=>homeBranch(state.profile)
const branchId=ref<string|null>(ownBranch())
onMounted(async()=>{await refresh();branchId.value=ownBranch()})
const taskId=ref<string|null>(null)
const allowedTaskCodes=new Set(['READING','ICE_CREAM','OFFICE_DUTY'])
const taskTypes=computed(()=>state.data?.taskTypes.filter(task=>allowedTaskCodes.has(task.code))??[])

const inScope=computed(()=>state.data?.schedules.filter(s=>allowedTaskCodes.has(s.taskCode)&&s.date>=periodRange.value.from&&s.date<=periodRange.value.to&&s.status!=='CANCELLED'&&(!branchId.value||s.branchId===branchId.value)&&(!taskId.value||s.taskTypeId===taskId.value))??[])

type Row={key:string;name:string;icon:string;total:number}
const rows=computed(()=>{
  const map=new Map<string,Row>()
  for(const s of inScope.value)for(const a of s.assignees){
    const key=a.type==='MEMBER'?`M:${a.memberId}`:`C:${a.classId}`
    const r=map.get(key)??{key,name:a.label,icon:a.type==='MEMBER'?'👤':'👥',total:0}
    r.total++
    map.set(key,r)
  }
  return [...map.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name))
})
const maxTotal=computed(()=>Math.max(1,...rows.value.map(r=>r.total)))
// Active members of the chosen branch with no assignment this month — candidates for the next turn.
const idle=computed(()=>{
  if(!branchId.value||!state.data)return []
  const used=new Set(rows.value.map(r=>r.key))
  return state.data.members.filter(m=>m.active&&m.branchId===branchId.value&&!used.has(`M:${m.id}`)).map(m=>m.fullName).sort((a,b)=>a.localeCompare(b))
})
</script>
<template><div :class="{page:!props.embedded}" v-if="state.data&&state.profile">
<div v-if="!props.embedded" class="page-head"><div><div class="eyebrow">THỐNG KÊ</div><h1>Phân công</h1></div><button class="back" @click="router.back()">‹ Quay lại</button></div>
<div class="period-picker"><button :class="{on:period==='week'}" @click="period='week'">Tuần</button><button :class="{on:period==='month'}" @click="period='month'">Tháng</button><button :class="{on:period==='year'}" @click="period='year'">Năm</button></div>
<div v-if="period==='week'" class="period-nav"><button @click="week=addDays(startOfWeek(week),-7)">‹</button><strong>{{periodRange.label}}</strong><button @click="week=addDays(startOfWeek(week),7)">›</button></div>
<div v-else-if="period==='month'" class="period-nav"><button @click="month=addMonths(`${month}-01`,-1).slice(0,7)">‹</button><strong>{{periodRange.label}}</strong><button @click="month=addMonths(`${month}-01`,1).slice(0,7)">›</button></div>
<div v-else class="period-nav"><button @click="year=String(Number(year)-1)">‹</button><strong>{{periodRange.label}}</strong><button @click="year=String(Number(year)+1)">›</button></div>
<div class="chips"><button v-if="isSuper" :class="{on:!branchId}" @click="branchId=null">Tất cả ngành</button><button v-for="b in state.data.branches.filter(x=>isSuper||x.id===ownBranch())" :key="b.id" :class="{on:branchId===b.id}" :style="{'--c':b.colorHex}" @click="branchId=b.id">{{b.name}}</button></div>
<div class="chips"><button :class="{on:!taskId}" @click="taskId=null">Mọi công việc</button><button v-for="t in taskTypes" :key="t.id" :class="{on:taskId===t.id}" @click="taskId=t.id">{{t.icon}} {{t.name}}</button></div>
<div class="stats-table-wrap"><table><thead><tr><th>Ngày</th><th>Công việc</th><th>Ngành</th><th>Người / lớp phụ trách</th><th>Mô tả</th></tr></thead><tbody><tr v-for="s in inScope" :key="s.id"><td>{{s.date.slice(8,10)}}/{{s.date.slice(5,7)}}/{{s.date.slice(0,4)}}</td><td>{{s.taskIcon}} {{s.taskName}}</td><td>{{state.data.branches.find(b=>b.id===s.branchId)?.name||''}}</td><td>{{s.assignees.map(a=>a.label).join(', ')||'Cả ngành'}}</td><td>{{s.notes||'—'}}</td></tr><tr v-if="!inScope.length"><td colspan="5" class="stats-empty">Chưa có lịch phân công trong {{periodRange.label.toLowerCase()}}.</td></tr></tbody></table></div>
</div></template>
<style scoped>.period-picker{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}.period-picker button{border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:7px 8px;font-size:.78rem;font-weight:800;color:#475569}.period-picker button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}.period-nav{display:grid;grid-template-columns:44px 1fr 44px;align-items:center;text-align:center;gap:6px;margin-bottom:10px}.period-nav button{height:36px;border:1px solid #e2e8f0;background:#fff;border-radius:10px;color:#475569;font-size:1rem;font-weight:900}.period-nav strong{font-size:.78rem;color:#475569}.export{display:grid;grid-template-columns:auto 1fr;gap:8px;margin-bottom:12px}.export select{border:1px solid #e2e8f0;border-radius:12px;padding:9px 10px;font-weight:800;background:#fff}.export button{border:0;background:#16a34a;color:#fff;border-radius:12px;padding:10px 12px;font-weight:800;white-space:nowrap}.export button:disabled{opacity:.6}.back{border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:8px 12px;font-weight:700;color:#475569}.month-switch{display:grid;grid-template-columns:44px 1fr 44px;align-items:center;gap:8px;margin-bottom:10px;text-align:center}.month-switch button{border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:6px;font-size:1.2rem;color:#475569}.month-switch strong{text-transform:capitalize}.chips{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;margin-bottom:6px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}.chips button{flex-shrink:0;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:6px 11px;font-size:.8rem;font-weight:700;color:#475569}.chips button.on{border-color:var(--c,#2563eb);background:color-mix(in srgb,var(--c,#2563eb) 12%,white);color:#0f172a}.stats-table-wrap{width:100%;min-height:280px;max-height:70vh;overflow-y:auto;overflow-x:auto;border:1px solid #e2e8f0;border-radius:12px;background:#fff;margin:8px 0 12px;box-sizing:border-box}.stats-table-wrap table{width:100%;border-collapse:collapse;min-width:680px;font-size:.76rem}
.stats-table-wrap th,.stats-table-wrap td{border-right:1px solid #eef2f7;border-bottom:1px solid #eef2f7;padding:7px 8px;text-align:left;white-space:nowrap}.stats-table-wrap th,.stats-table-wrap td{border-right:1px solid #eef2f7;border-bottom:1px solid #eef2f7;padding:7px 8px;text-align:left}.stats-table-wrap th{position:sticky;top:0;background:#1d4ed8;color:#fff;font-weight:900}.stats-table-wrap td:last-child,.stats-table-wrap th:last-child{border-right:0}.stats-table-wrap tbody tr:last-child td{border-bottom:0}.stats-empty{text-align:center!important;color:#64748b;padding:16px!important}.tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:8px}.tile{background:#fff;border:1px solid #e7edf5;border-radius:14px;padding:10px;text-align:center}.tile b{display:block;font-size:1.35rem}.tile span{font-size:.75rem;color:#64748b;font-weight:700}.list{display:grid;gap:12px}.who{display:flex;justify-content:space-between;gap:8px;font-size:.88rem;font-weight:700}.bar{height:6px;background:#f1f5f9;border-radius:99px;margin-top:5px;overflow:hidden}.bar i{display:block;height:100%;background:#3b82f6;border-radius:99px}.hint{margin:0 0 8px}.idle{display:flex;flex-wrap:wrap;gap:6px}.idle span{background:#f1f5f9;border-radius:999px;padding:5px 10px;font-size:.8rem;font-weight:600;color:#334155}</style>
