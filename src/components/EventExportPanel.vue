<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useApp } from '@/composables/useApp'
import { isNetworkError } from '@/services/attendanceOutbox'
import { listEvents } from '@/services/eventService'
import type { EventKind, EventMark, OrgEvent } from '@/types'
import { todayISO } from '@/utils/date'
import { byBranch, byPerson, exportEventsExcel, inRange, rate, tally } from '@/utils/eventReport'
import { periodRange, STATUS_META } from '@/utils/kpi'
// Attendance report of one kind for any period. With events/marks given it also shows a summary; without, it loads them on export.
const props=defineProps<{kind:EventKind;events?:OrgEvent[];marks?:EventMark[]}>()
const {state}=useApp();const today=todayISO()
const word=props.kind==='MEETING'?'họp':'công tác'
type Preset='year'|'schoolYear'|'lastYear'|'month'|'custom'
const PRESETS:{id:Preset;label:string}[]=[{id:'year',label:'Năm nay'},{id:'schoolYear',label:'Năm học'},{id:'lastYear',label:'Năm ngoái'},{id:'month',label:'Tháng này'},{id:'custom',label:'Tự chọn'}]
const preset=ref<Preset>('year')
const custom=ref({from:`${today.slice(0,4)}-01-01`,to:today})
type PreviewMode='events'|'branch'|'person'|'detail'
const previewMode=ref<PreviewMode>('events')
const loaded=ref<{events:OrgEvent[];marks:EventMark[]}|null>(props.events&&props.marks?{events:props.events,marks:props.marks}:null)
onMounted(async()=>{if(!loaded.value){try{loaded.value=await listEvents()}catch{loaded.value={events:[],marks:[]}}}})
const range=computed(()=>{
  if(preset.value==='custom')return{...custom.value,label:'Từ ngày đến ngày'}
  if(preset.value==='lastYear'){const y=Number(today.slice(0,4))-1;return{from:`${y}-01-01`,to:`${y}-12-31`,label:`Năm ${y}`}}
  return periodRange(preset.value,today)
})
const previewEvents=computed(()=>inRange((loaded.value?.events??[]).filter(e=>e.kind===props.kind),range.value.from,range.value.to))
const previewMarks=computed(()=>{const ids=new Set(previewEvents.value.map(e=>e.id));return(loaded.value?.marks??[]).filter(m=>ids.has(m.eventId))})
const inPeriod=computed(()=>loaded.value?previewEvents.value:null)
const periodRate=computed(()=>rate(tally(previewMarks.value)))
const branchRows=computed(()=>byBranch(previewEvents.value,previewMarks.value,state.data?.branches??[]))
const personRows=computed(()=>byPerson(previewEvents.value,previewMarks.value,state.data?.branches??[]))
const detailRows=computed(()=>previewMarks.value.map(mark=>{
  const event=previewEvents.value.find(e=>e.id===mark.eventId)
  const branch=state.data?.branches.find(b=>b.id===mark.branchId)
  return{mark,event,branch}
}).sort((a,b)=>(a.event?.date??'').localeCompare(b.event?.date??'')||a.mark.memberName.localeCompare(b.mark.memberName,'vi')))
const pct=(r:number|null)=>r===null?'—':`${Math.round(r*100)}%`
const busy=ref(false);const msg=ref('')
async function doExport(){
  const r=range.value;msg.value=''
  if(!r.from||!r.to||r.from>r.to){msg.value='Ngày bắt đầu phải trước ngày kết thúc.';return}
  busy.value=true
  try{
    const data=props.events&&props.marks?{events:props.events,marks:props.marks}:await listEvents()
    if(!inRange(data.events.filter(e=>e.kind===props.kind),r.from,r.to).length){msg.value=`Không có buổi ${word} nào trong khoảng thời gian này.`;return}
    await exportEventsExcel(data.events,data.marks,state.data?.branches??[],r.from,r.to,r.label,props.kind)
  }catch(e:any){msg.value=isNetworkError(e)?'Không có mạng, chưa xuất được.':(e?.message??'Không xuất được file Excel')}
  finally{busy.value=false}
}
</script>
<template><section class="export surface">
  <div class="ex-title">📊 Báo cáo Excel điểm danh {{word}}</div>
  <div class="chips"><button v-for="p in PRESETS" :key="p.id" :class="{on:preset===p.id}" @click="preset=p.id">{{p.label}}</button></div>
  <div v-if="preset==='custom'" class="dates"><label>Từ ngày<input v-model="custom.from" type="date"/></label><label>Đến ngày<input v-model="custom.to" type="date"/></label></div>
  <p v-if="inPeriod" class="ex-sum"><template v-if="preset!=='custom'">{{range.label}}: </template>{{inPeriod.length}} buổi {{word}} · tham dự {{pct(periodRate)}}</p>
  <div class="preview">
    <div class="preview-tabs">
      <button :class="{on:previewMode==='events'}" @click="previewMode='events'">📅 Buổi {{word}}</button>
      <button :class="{on:previewMode==='branch'}" @click="previewMode='branch'">👥 Theo ngành</button>
      <button :class="{on:previewMode==='person'}" @click="previewMode='person'">👤 Theo người</button>
      <button :class="{on:previewMode==='detail'}" @click="previewMode='detail'">✅ Chi tiết điểm danh</button>
    </div>
    <div v-if="previewMode==='events'" class="table-wrap">
      <table><thead><tr><th>Ngày</th><th>Tên buổi</th><th>Ghi chú</th><th>Đã điểm danh</th><th>Tham dự</th></tr></thead><tbody>
        <tr v-for="event in previewEvents" :key="event.id"><td>{{event.date.slice(8,10)}}/{{event.date.slice(5,7)}}/{{event.date.slice(0,4)}}</td><td><b>{{event.title}}</b></td><td>{{event.notes||'—'}}</td><td>{{previewMarks.filter(m=>m.eventId===event.id).length}}</td><td>{{pct(rate(tally(previewMarks.filter(m=>m.eventId===event.id))))}}</td></tr>
        <tr v-if="!previewEvents.length"><td colspan="5" class="empty">Chưa có buổi {{word}} trong khoảng thời gian này.</td></tr>
      </tbody></table>
    </div>
    <div v-else-if="previewMode==='branch'" class="table-wrap">
      <table><thead><tr><th>Ngành</th><th>Số buổi</th><th>Lượt điểm danh</th><th>Có mặt</th><th>Trễ</th><th>Vắng</th><th>Tham dự</th></tr></thead><tbody>
        <tr v-for="row in branchRows" :key="row.branch.id"><td><b>{{row.branch.name}}</b></td><td>{{row.events}}</td><td>{{row.tally.total}}</td><td>{{row.tally.PRESENT}}</td><td>{{row.tally.LATE}}</td><td>{{row.tally.ABSENT+row.tally.EXCUSED}}</td><td>{{pct(rate(row.tally))}}</td></tr>
        <tr v-if="!branchRows.length"><td colspan="7" class="empty">Chưa có dữ liệu theo ngành.</td></tr>
      </tbody></table>
    </div>
    <div v-else-if="previewMode==='person'" class="table-wrap">
      <table><thead><tr><th>Họ tên</th><th>Ngành</th><th>Có mặt</th><th>Trễ</th><th>Có phép</th><th>Vắng</th><th>Tham dự</th></tr></thead><tbody>
        <tr v-for="row in personRows" :key="row.memberId"><td><b>{{row.name}}</b></td><td>{{state.data?.branches.find(b=>b.id===row.branchId)?.name||''}}</td><td>{{row.tally.PRESENT}}</td><td>{{row.tally.LATE}}</td><td>{{row.tally.EXCUSED}}</td><td>{{row.tally.ABSENT}}</td><td>{{pct(rate(row.tally))}}</td></tr>
        <tr v-if="!personRows.length"><td colspan="7" class="empty">Chưa có dữ liệu theo người.</td></tr>
      </tbody></table>
    </div>
    <div v-else class="table-wrap">
      <table><thead><tr><th>Ngày</th><th>Tên buổi</th><th>Ngành</th><th>Họ tên</th><th>Điểm danh</th></tr></thead><tbody>
        <tr v-for="row in detailRows" :key="`${row.event?.id}-${row.mark.memberId}-${row.mark.status}`"><td>{{row.event?.date.slice(8,10)}}/{{row.event?.date.slice(5,7)}}/{{row.event?.date.slice(0,4)}}</td><td>{{row.event?.title||''}}</td><td>{{row.branch?.name||''}}</td><td><b>{{row.mark.memberName}}</b></td><td :style="{color:STATUS_META[row.mark.status].color}">{{STATUS_META[row.mark.status].icon}} {{STATUS_META[row.mark.status].label}}</td></tr>
        <tr v-if="!detailRows.length"><td colspan="5" class="empty">Chưa có lượt điểm danh.</td></tr>
      </tbody></table>
    </div>
  </div>
  <button class="ex-btn" :disabled="busy" @click="doExport">{{busy?'Đang tạo file…':'📊 Xuất Excel'}}</button>
  <p v-if="msg" class="err">{{msg}}</p>
  <p class="hint">Gồm: tổng hợp theo ngành, theo người<template v-if="kind==='WORK'">, cảnh báo nghỉ</template>, danh sách buổi và chi tiết điểm danh.</p>
</section></template>
<style scoped>
.export{display:grid;gap:9px;margin-bottom:14px;padding:13px}.ex-title{font-weight:900}
.chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.chips button{flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:6px 11px;font-size:.8rem;font-weight:700;color:#475569}
.chips button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}.dates label{display:grid;gap:4px;font-size:.76rem;font-weight:800;color:#475569}
.dates input{width:100%;min-width:0;min-height:42px;border:1px solid #dbe3ee;border-radius:10px;padding:8px;font-size:16px;background:#fff;-webkit-appearance:none;appearance:none}
.ex-sum{margin:0;font-size:.8rem;color:#334155;font-weight:700}
.ex-btn{border:0;background:#16a34a;color:#fff;border-radius:12px;padding:11px;font-weight:900}.ex-btn:disabled{opacity:.6}
.hint{margin:0;font-size:.74rem;color:#64748b}.err{margin:0;color:#b91c1c;font-weight:700;font-size:.8rem}
.preview{display:grid;gap:8px;min-width:0}
.preview-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.preview-tabs::-webkit-scrollbar{display:none}
.preview-tabs button{flex:none;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:7px 10px;font-size:.76rem;font-weight:800;color:#475569}
.preview-tabs button.on{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.table-wrap{width:100%;max-height:45vh;overflow-y:auto;overflow-x:auto;border:1px solid #e2e8f0;border-radius:12px;background:#fff;box-sizing:border-box}
table{width:100%;border-collapse:collapse;min-width:620px;font-size:.76rem}
th,td{border-right:1px solid #eef2f7;border-bottom:1px solid #eef2f7;padding:7px 8px;text-align:left;white-space:nowrap}
th{position:sticky;top:0;background:#1d4ed8;color:#fff;font-weight:900}
tbody tr:last-child td{border-bottom:0}td:last-child,th:last-child{border-right:0}
.empty{text-align:center;color:#64748b;padding:16px!important;white-space:normal}
</style>
