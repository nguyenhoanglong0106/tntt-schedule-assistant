<script setup lang="ts">
import { computed, ref } from 'vue'
import { useApp } from '@/composables/useApp'
import { isNetworkError } from '@/services/attendanceOutbox'
import { listEvents } from '@/services/eventService'
import type { EventKind, EventMark, OrgEvent } from '@/types'
import { todayISO } from '@/utils/date'
import { exportEventsExcel, inRange, rate, tally } from '@/utils/eventReport'
import { periodRange } from '@/utils/kpi'
// Attendance report of one kind for any period. With events/marks given it also shows a summary; without, it loads them on export.
const props=defineProps<{kind:EventKind;events?:OrgEvent[];marks?:EventMark[]}>()
const {state}=useApp();const today=todayISO()
const word=props.kind==='MEETING'?'họp':'công tác'
type Preset='year'|'schoolYear'|'lastYear'|'month'|'custom'
const PRESETS:{id:Preset;label:string}[]=[{id:'year',label:'Năm nay'},{id:'schoolYear',label:'Năm học'},{id:'lastYear',label:'Năm ngoái'},{id:'month',label:'Tháng này'},{id:'custom',label:'Tự chọn'}]
const preset=ref<Preset>('year')
const custom=ref({from:`${today.slice(0,4)}-01-01`,to:today})
const range=computed(()=>{
  if(preset.value==='custom')return{...custom.value,label:'Từ ngày đến ngày'}
  if(preset.value==='lastYear'){const y=Number(today.slice(0,4))-1;return{from:`${y}-01-01`,to:`${y}-12-31`,label:`Năm ${y}`}}
  return periodRange(preset.value,today)
})
const inPeriod=computed(()=>props.events?inRange(props.events.filter(e=>e.kind===props.kind),range.value.from,range.value.to):null)
const periodRate=computed(()=>{if(!inPeriod.value||!props.marks)return null;const ids=new Set(inPeriod.value.map(e=>e.id));return rate(tally(props.marks.filter(m=>ids.has(m.eventId))))})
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
</style>
