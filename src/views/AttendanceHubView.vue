<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HubTabs from '@/components/HubTabs.vue'
import { useApp } from '@/composables/useApp'
import EventsView from '@/views/EventsView.vue'
const route=useRoute();const router=useRouter();const {state,refresh,readOnly,isSuper}=useApp()
const TABS=computed(()=>isSuper.value?[{id:'cong-tac',label:'🛠️ Công tác'},{id:'hop',label:'📁 Họp'}]:[{id:'hop',label:'📁 Họp'}])
const tab=computed(()=>isSuper.value?(route.query.tab==='hop'?'hop':'cong-tac'):'hop')
// The thư ký login checks members in instead of marking
onMounted(async()=>{if(!state.profile)await refresh();if(readOnly.value)router.replace('/checkin');else if(!isSuper.value)router.replace('/attendance/schedules')})
</script>
<template><div class="page" v-if="state.profile&&!readOnly&&isSuper">
<div class="page-head"><div><div class="eyebrow">ĐIỂM DANH</div><h1>📋 Điểm danh</h1></div></div>
<HubTabs :tabs="TABS" :current="tab"/>
<EventsView v-if="tab==='cong-tac'" key="work" kind="WORK" embedded/>
<EventsView v-else key="meeting" kind="MEETING" embedded/>
</div></template>
