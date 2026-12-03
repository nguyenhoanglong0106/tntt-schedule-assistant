<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HubTabs from '@/components/HubTabs.vue'
import { useApp } from '@/composables/useApp'
import AttendanceView from '@/views/AttendanceView.vue'
import EventsView from '@/views/EventsView.vue'
// 📋 Điểm danh: every kind of attendance in one place
//   Phân công: branch schedules (bán kem, trực văn phòng, đọc sách…) and self check-ins to review
//   Công tác:  the Đoàn's công tác (vệ sinh…), created and marked here
//   Họp:       meetings (created with their documents in Họp tháng)
const TABS=[{id:'phan-cong',label:'📋 Phân công'},{id:'cong-tac',label:'🛠️ Công tác'},{id:'hop',label:'📁 Họp'}]
const route=useRoute();const router=useRouter();const {state,refresh,readOnly}=useApp()
const tab=computed(()=>TABS.some(t=>t.id===route.query.tab)?String(route.query.tab):'phan-cong')
// The thư ký login checks members in instead of marking
onMounted(async()=>{if(!state.profile)await refresh();if(readOnly.value)router.replace('/checkin')})
</script>
<template><div class="page" v-if="state.profile&&!readOnly">
<div class="page-head"><div><div class="eyebrow">ĐIỂM DANH</div><h1>📋 Điểm danh</h1></div></div>
<HubTabs :tabs="TABS" :current="tab"/>
<AttendanceView v-if="tab==='phan-cong'" embedded/>
<EventsView v-else-if="tab==='cong-tac'" key="work" kind="WORK" embedded/>
<EventsView v-else key="meeting" kind="MEETING" embedded/>
</div></template>
