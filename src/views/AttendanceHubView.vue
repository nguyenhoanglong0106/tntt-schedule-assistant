<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AttendanceHeader from '@/components/AttendanceHeader.vue'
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
// The header's button creates what the open tab lists; meetings are created in Họp tháng, with their documents
const work=ref<InstanceType<typeof EventsView>|null>(null)
const creates=computed(()=>tab.value==='cong-tac'?'công tác':tab.value==='hop'?'họp':undefined)
function create(){if(tab.value==='hop')router.push('/meetings?new=1');else work.value?.newEvent()}
// The thư ký login checks members in instead of marking
onMounted(async()=>{if(!state.profile)await refresh();if(readOnly.value)router.replace('/checkin')})
</script>
<template><div class="page" v-if="state.profile&&!readOnly&&isSuper">
<AttendanceHeader :create="creates" @create="create"/>
<HubTabs :tabs="TABS" :current="tab"/>
<AttendanceView v-if="tab==='phan-cong'" key="schedule" embedded/>
<EventsView v-else-if="tab==='cong-tac'" ref="work" key="work" kind="WORK" embedded/>
<EventsView v-else-if="tab==='hop'" key="meeting" kind="MEETING" embedded/>
</div></template>
