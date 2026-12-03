<script setup lang="ts">
import { computed, ref } from 'vue'
import EventExportPanel from '@/components/EventExportPanel.vue'
import { useApp } from '@/composables/useApp'
import { todayISO } from '@/utils/date'
import { exportYearExcel, exportYears } from '@/utils/exportExcel'
// The one place to export Excel: phân công & siêng năng of a year, or công tác / họp attendance of any period
const {state,readOnly}=useApp()
type Kind='SCHEDULE'|'WORK'|'MEETING'
const kind=ref<Kind>('SCHEDULE')
// The thư ký login cannot read công tác / họp attendance
const KINDS=computed(()=>([{id:'SCHEDULE',label:'📋 Phân công & siêng năng'},{id:'WORK',label:'🛠️ Công tác'},{id:'MEETING',label:'📁 Họp'}] as {id:Kind;label:string}[]).filter(k=>!readOnly.value||k.id==='SCHEDULE'))
const years=computed(()=>state.data?exportYears(state.data,todayISO()):[])
const year=ref(todayISO().slice(0,4));const busy=ref(false);const msg=ref('')
async function exportYear(){
  if(!state.data||busy.value)return
  busy.value=true;msg.value=''
  try{await exportYearExcel(state.data,year.value)}catch(e:any){msg.value=e?.message??'Không xuất được file Excel'}finally{busy.value=false}
}
</script>
<template><div class="rep">
  <div class="kinds"><button v-for="k in KINDS" :key="k.id" :class="{on:kind===k.id}" @click="kind=k.id">{{k.label}}</button></div>
  <section v-if="kind==='SCHEDULE'" class="surface year">
    <div class="y-title">📊 Báo cáo phân công &amp; siêng năng cả năm</div>
    <div class="y-row"><select v-model="year"><option v-for="y in years" :key="y" :value="y">Năm {{y}}</option></select><button :disabled="busy" @click="exportYear">{{busy?'Đang tạo file…':'📊 Xuất Excel'}}</button></div>
    <p v-if="msg" class="err">{{msg}}</p>
    <p class="hint">Gồm: xếp hạng siêng năng, lịch phân công cả năm, điểm danh, số lần theo người và theo ngành.</p>
  </section>
  <EventExportPanel v-else :key="kind" :kind="kind"/>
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
</style>
