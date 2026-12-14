<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HubTabs from '@/components/HubTabs.vue'
import { useApp } from '@/composables/useApp'
import EventsView from '@/views/EventsView.vue'
import AttendanceView from '@/views/AttendanceView.vue'
const route=useRoute();const router=useRouter();const {state,refresh,readOnly,isSuper}=useApp()
const TABS=computed(()=>isSuper.value?[{id:'phan-cong',label:'📋 Phân công'},{id:'cong-tac',label:'🛠️ Công tác'},{id:'hop',label:'📁 Họp'}]:[{id:'phan-cong',label:'📋 Phân công'}])
const tab=computed(()=>{
  if(!isSuper.value)return'phan-cong'
  if(route.query.tab==='hop')return'hop'
  if(route.query.tab==='cong-tac')return'cong-tac'
  return'phan-cong'
})
// The thư ký login checks members in instead of marking
onMounted(async()=>{if(!state.profile)await refresh();if(readOnly.value)router.replace('/checkin')})
</script>
<template><div class="page" v-if="state.profile&&!readOnly&&isSuper">
<div class="page-head"><div><div class="eyebrow">ĐIỂM DANH</div><h1>📋 Điểm danh</h1></div></div>
<HubTabs :tabs="TABS" :current="tab"/>
<AttendanceView v-if="tab==='phan-cong'" key="schedule" />
<EventsView v-else-if="tab==='cong-tac'" key="work" kind="WORK" embedded/>
<EventsView v-else-if="tab==='hop'" key="meeting" kind="MEETING" embedded/>
</div></template>
