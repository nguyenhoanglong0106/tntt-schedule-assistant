<script setup lang="ts">
import { computed, ref } from 'vue'
import EventExportPanel from '@/components/EventExportPanel.vue'
import { useApp } from '@/composables/useApp'
import { addDays, addMonths, formatShortDate, monthLabel, startOfWeek, todayISO, weekdayLabel, weekLabel } from '@/utils/date'
import { exportYearExcel, exportYears } from '@/utils/exportExcel'
import { computeScores, STATUS_META } from '@/utils/kpi'
import { allClasses, allMembers } from '@/utils/schoolYear'
// The one place to export Excel: phân công & siêng năng of a year, or công tác / họp attendance of any period
const {state,readOnly,isSuper}=useApp()
type Kind='SCHEDULE'|'WORK'|'MEETING'
const kind=ref<Kind>('SCHEDULE')
// The thư ký login cannot read công tác / họp attendance
const KINDS=computed(()=>([{id:'SCHEDULE',label:'📋 Phân công & siêng năng'},{id:'WORK',label:'🛠️ Công tác'},{id:'MEETING',label:'📁 Họp'}] as {id:Kind;label:string}[]).filter(k=>isSuper.value||(k.id!=='WORK'&&!readOnly.value)||k.id==='SCHEDULE'))
const years=computed(()=>state.data?exportYears(state.data,todayISO()):[])
const year=ref(todayISO().slice(0,4));const busy=ref(false);const msg=ref('')
type PreviewMode='rank'|'schedule'|'attendance'|'person'|'branch'
const previewMode=ref<PreviewMode>('rank')
type PreviewPeriod='year'|'month'|'week'
const previewPeriod=ref<PreviewPeriod>('year')
const monthValue=ref(todayISO().slice(0,7))
const weekValue=ref(startOfWeek(todayISO()))
const previewRange=computed(()=>{
  if(previewPeriod.value==='month'){
    const from=`${monthValue.value}-01`
    const to=addDays(addMonths(from,1),-1)
    return{from,to,label:`Tháng ${monthValue.value.slice(5,7)}/${monthValue.value.slice(0,4)}`}
  }
  if(previewPeriod.value==='week'){
    const from=startOfWeek(weekValue.value)
    const to=addDays(from,6)
    return{from,to,label:`Tuần ${from.slice(8,10)}/${from.slice(5,7)} – ${to.slice(8,10)}/${to.slice(5,7)}`}
  }
  return{from:`${year.value}-01-01`,to:`${year.value}-12-31`,label:`Năm ${year.value}`}
})
const branchName=(id:string)=>state.data?.branches.find(b=>b.id===id)?.name??''
const schedulesPreview=computed(()=>state.data?.schedules
  .filter(s=>s.date>=previewRange.value.from&&s.date<=previewRange.value.to&&s.status!=='CANCELLED')
  .sort((a,b)=>a.date.localeCompare(b.date)||(a.startTime??'').localeCompare(b.startTime??''))??[])
const rankPreview=computed(()=>state.data?.branches.flatMap(branch=>{
  const scores=computeScores(state.data!,{from:previewRange.value.from,to:previewRange.value.to,branchId:branch.id,today:todayISO()})
    .filter(score=>score.assigned||score.substitutes)
  return scores.map((score,index)=>({score,index,branch}))
}).sort((a,b)=>b.score.points-a.score.points||a.score.member.fullName.localeCompare(b.score.member.fullName,'vi'))??[])
const attendancePreview=computed(()=>{
  if(!state.data)return []
  const scheduleIds=new Set(schedulesPreview.value.map(s=>s.id))
  return state.data.attendance.filter(mark=>scheduleIds.has(mark.scheduleId)).map(mark=>{
    const schedule=schedulesPreview.value.find(s=>s.id===mark.scheduleId)!
    const name=mark.memberId?allMembers(state.data!).find(m=>m.id===mark.memberId)?.fullName??'Chưa rõ':mark.classId?`Lớp ${allClasses(state.data!).find(c=>c.id===mark.classId)?.name??''}`:'Chưa rõ'
    return {mark,schedule,name}
  }).sort((a,b)=>a.schedule.date.localeCompare(b.schedule.date)||(a.schedule.startTime??'').localeCompare(b.schedule.startTime??'')||a.name.localeCompare(b.name,'vi'))
})
const personPreview=computed(()=>{
  if(!state.data)return []
  const rows=new Map<string,{name:string;branchId:string;count:number}>()
  for(const schedule of schedulesPreview.value){
    for(const assignee of schedule.assignees){
      const id=assignee.memberId??assignee.classId??assignee.label
      const row=rows.get(id)??{name:assignee.label,branchId:schedule.branchId,count:0}
      row.count++
      rows.set(id,row)
    }
  }
  return [...rows.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'vi'))
})
const branchPreview=computed(()=>state.data?.branches.map(branch=>{
  const schedules=schedulesPreview.value.filter(s=>s.branchId===branch.id)
  const assigned=schedules.reduce((sum,s)=>sum+s.assignees.length,0)
  return {branch,schedules:schedules.length,assigned}
}).sort((a,b)=>b.schedules-a.schedules||a.branch.name.localeCompare(b.branch.name,'vi'))??[])
const pct=(rate:number|null)=>rate===null?'—':`${Math.round(rate*100)}%`
async function exportYear(){
  if(!state.data||busy.value)return
  busy.value=true;msg.value=''
  try{await exportYearExcel(state.data,year.value)}catch(e:any){msg.value=e?.message??'Không xuất được file Excel'}finally{busy.value=false}
}
</script>
<template><div class="rep">
  <div class="kinds"><button v-for="k in KINDS" :key="k.id" :class="{on:kind===k.id}" @click="kind=k.id">{{k.label}}</button></div>
  <section v-if="kind==='SCHEDULE'&&isSuper" class="surface year">
    <div class="y-title">📊 Báo cáo phân công &amp; siêng năng cả năm</div>
    <div class="period-picker">
      <button :class="{on:previewPeriod==='week'}" @click="previewPeriod='week'">Tuần</button>
      <button :class="{on:previewPeriod==='month'}" @click="previewPeriod='month'">Tháng</button>
      <button :class="{on:previewPeriod==='year'}" @click="previewPeriod='year'">Năm</button>
      <button class="excel-button" :disabled="busy" @click="exportYear">{{busy?'Đang tạo…':'📊 Xuất Excel'}}</button>
    </div>
    <div v-if="previewPeriod==='month'" class="period-nav"><button @click="monthValue=addMonths(`${monthValue}-01`,-1).slice(0,7)">‹</button><strong>{{monthLabel(`${monthValue}-01`)}}</strong><button @click="monthValue=addMonths(`${monthValue}-01`,1).slice(0,7)">›</button></div>
    <div v-else-if="previewPeriod==='week'" class="period-nav"><button @click="weekValue=addDays(startOfWeek(weekValue),-7)">‹</button><strong>Tuần {{weekLabel(weekValue)}}</strong><button @click="weekValue=addDays(startOfWeek(weekValue),7)">›</button></div>
    <div v-else class="period-nav"><button @click="year=String(Number(year)-1)">‹</button><strong>Năm {{year}}</strong><button @click="year=String(Number(year)+1)">›</button></div>
    <p v-if="msg" class="err">{{msg}}</p>
    <p class="hint">Gồm: xếp hạng siêng năng, lịch phân công cả năm, điểm danh, số lần theo người và theo ngành.</p>
    <div class="preview">
      <div class="preview-tabs">
        <button :class="{on:previewMode==='rank'}" @click="previewMode='rank'">🏆 Xếp hạng</button>
        <button :class="{on:previewMode==='schedule'}" @click="previewMode='schedule'">📅 Lịch năm</button>
        <button :class="{on:previewMode==='attendance'}" @click="previewMode='attendance'">✅ Điểm danh</button>
        <button :class="{on:previewMode==='person'}" @click="previewMode='person'">👤 Theo người</button>
        <button :class="{on:previewMode==='branch'}" @click="previewMode='branch'">👥 Theo ngành</button>
      </div>
      <div v-if="previewMode==='rank'" class="table-wrap">
        <table>
          <thead><tr><th>Họ tên</th><th>Ngành</th><th>Buổi</th><th>Có mặt</th><th>Trễ</th><th>Phép</th><th>Vắng</th><th>Làm thay</th><th>Chuyên cần</th><th>Điểm</th></tr></thead>
          <tbody>
            <tr v-for="row in rankPreview" :key="row.score.member.id">
              <td><b>{{row.score.member.fullName}}</b></td><td>{{row.branch.name}}</td><td>{{row.score.assigned}}</td><td>{{row.score.present}}</td><td>{{row.score.late}}</td><td>{{row.score.excused}}</td><td>{{row.score.absent}}</td><td>{{row.score.substitutes}}</td><td>{{pct(row.score.rate)}}</td><td><b>{{row.score.points}}</b></td>
            </tr>
            <tr v-if="!rankPreview.length"><td colspan="10" class="empty">Chưa có dữ liệu siêng năng năm {{year}}.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-else-if="previewMode==='schedule'" class="table-wrap">
        <table>
          <thead><tr><th>Ngày</th><th>Giờ</th><th>Thứ</th><th>Công việc</th><th>Mô tả công việc</th><th>Ngành</th><th>Người / lớp phụ trách</th><th>Trạng thái</th></tr></thead>
          <tbody>
            <tr v-for="schedule in schedulesPreview" :key="schedule.id">
              <td>{{schedule.date.slice(8,10)}}/{{schedule.date.slice(5,7)}}/{{schedule.date.slice(0,4)}}</td>
              <td>{{schedule.startTime||'—'}}</td><td>{{weekdayLabel(schedule.date)}}</td><td>{{schedule.taskIcon}} {{schedule.taskName}}</td><td>{{schedule.notes||'—'}}</td><td>{{branchName(schedule.branchId)}}</td><td>{{schedule.assignees.map(a=>a.label).join(', ')||'Cả ngành'}}</td><td>{{schedule.status==='CANCELLED'?'Đã hủy':schedule.status==='COMPLETED'?'Hoàn thành':'Đã phân công'}}</td>
            </tr>
            <tr v-if="!schedulesPreview.length"><td colspan="8" class="empty">Chưa có lịch phân công năm {{year}}.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-else-if="previewMode==='attendance'" class="table-wrap">
        <table>
          <thead><tr><th>Ngày</th><th>Công việc</th><th>Ngành</th><th>Người</th><th>Điểm danh</th><th>Làm thay</th></tr></thead>
          <tbody>
            <tr v-for="row in attendancePreview" :key="`${row.schedule.id}-${row.name}-${row.mark.memberId??row.mark.classId}`">
              <td>{{row.schedule.date.slice(8,10)}}/{{row.schedule.date.slice(5,7)}}/{{row.schedule.date.slice(0,4)}}</td>
              <td>{{row.schedule.taskIcon}} {{row.schedule.taskName}}</td><td>{{branchName(row.schedule.branchId)}}</td><td><b>{{row.name}}</b></td>
              <td :style="{color:STATUS_META[row.mark.status].color}">{{STATUS_META[row.mark.status].icon}} {{STATUS_META[row.mark.status].label}}</td><td>{{row.mark.isSubstitute?'Có':'—'}}</td>
            </tr>
            <tr v-if="!attendancePreview.length"><td colspan="6" class="empty">Chưa có điểm danh năm {{year}}.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-else-if="previewMode==='person'" class="table-wrap">
        <table>
          <thead><tr><th>Họ tên / Lớp</th><th>Ngành</th><th>Số lần phân công</th></tr></thead>
          <tbody>
            <tr v-for="row in personPreview" :key="row.name"><td><b>{{row.name}}</b></td><td>{{branchName(row.branchId)}}</td><td>{{row.count}}</td></tr>
            <tr v-if="!personPreview.length"><td colspan="3" class="empty">Chưa có lịch phân công năm {{year}}.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th>Ngành</th><th>Số buổi</th><th>Lượt được phân công</th></tr></thead>
          <tbody>
            <tr v-for="row in branchPreview" :key="row.branch.id"><td><b>{{row.branch.name}}</b></td><td>{{row.schedules}}</td><td>{{row.assigned}}</td></tr>
            <tr v-if="!branchPreview.length"><td colspan="3" class="empty">Chưa có lịch phân công năm {{year}}.</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
  <EventExportPanel v-else-if="kind==='WORK'||kind==='MEETING'" :key="kind" :kind="kind"/>
</div></template>
<style scoped>
.rep{display:grid;gap:10px}
.kinds{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.kinds::-webkit-scrollbar{display:none}
.kinds button{flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:7px 12px;font-size:.82rem;font-weight:800;color:#475569}
.kinds button.on{border-color:#16a34a;background:#f0fdf4;color:#15803d}
.year{display:grid;gap:9px;padding:13px}.y-title{font-weight:900}
.y-row{display:grid;grid-template-columns:auto 1fr;gap:8px}.y-row select{border:1px solid #e2e8f0;border-radius:12px;padding:9px 10px;font-weight:800;background:#fff}
.y-row button{border:0;background:#16a34a;color:#fff;border-radius:12px;padding:10px 12px;font-weight:900}.y-row button:disabled{opacity:.6}
.hint{margin:0;font-size:.74rem;color:#64748b}.err{margin:0;color:#b91c1c;font-weight:700;font-size:.8rem}
.preview{display:grid;gap:8px;min-width:0}
.preview-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}
.preview-tabs::-webkit-scrollbar{display:none}
.preview-tabs button{flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:7px 10px;font-weight:800;font-size:.76rem;color:#475569}
.preview-tabs button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.period-picker{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.period-picker button{min-width:0;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:7px 6px;font-size:.76rem;font-weight:800;color:#475569}
.period-picker button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.period-picker button.excel-button{border-color:#16a34a;background:#16a34a;color:#fff}
.period-nav{display:grid;grid-template-columns:44px 1fr 44px;align-items:center;text-align:center;gap:6px;margin:-2px 0 8px}.period-nav button{height:36px;border:1px solid #e2e8f0;background:#fff;border-radius:10px;color:#475569;font-size:1rem;font-weight:900}.period-nav strong{font-size:.78rem;color:#475569}
.period-input{display:flex;align-items:center;gap:8px}
.period-input label{flex:1;display:grid;grid-template-columns:auto 1fr;align-items:center;gap:8px;font-size:.78rem;font-weight:800;color:#475569}
.week-picker{grid-template-columns:1fr auto!important;border:1px solid #e2e8f0;border-radius:10px;padding:6px 8px;background:#fff}
.week-picker span{font-size:.78rem;color:#334155}
.week-picker input{width:38px!important;border:0!important;padding:0!important;background:transparent!important}
.week-step{width:34px;height:34px;flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:10px;color:#475569;font-size:1.1rem;font-weight:900}
.period-input select,.period-input input{width:100%;min-width:0;border:1px solid #e2e8f0;border-radius:10px;background:#fff;padding:8px 9px;font-size:16px;font-weight:700;color:#334155}
.period-input small{color:#64748b;font-size:.72rem;font-weight:700;white-space:nowrap}
.table-wrap{width:100%;min-height:240px;max-height:calc(100vh - 360px);overflow-y:auto;overflow-x:auto;border:1px solid #e2e8f0;border-radius:12px;background:#fff;box-sizing:border-box}
table{width:100%;border-collapse:collapse;min-width:0;font-size:.76rem}
th,td{border-right:1px solid #eef2f7;border-bottom:1px solid #eef2f7;padding:7px 8px;text-align:left;white-space:nowrap}
th{position:sticky;top:0;background:#1d4ed8;color:#fff;font-weight:900;z-index:1}
td b{color:#0f172a}
td:last-child,th:last-child{border-right:0}
tbody tr:last-child td{border-bottom:0}
.empty{text-align:center;color:#64748b;padding:16px!important;white-space:normal}
</style>
