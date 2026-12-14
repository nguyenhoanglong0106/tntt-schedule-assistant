<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useApp } from '@/composables/useApp'
const route=useRoute();const {readOnly,isSuper}=useApp()
// Lịch holds the week's phân công and công tác. Điểm danh opens công tác and meetings.
// (the thư ký login checks members in instead)
const attendancePath=computed(()=>readOnly.value?'/checkin':isSuper.value?'/attendance?tab=phan-cong':'/attendance/schedules')
const items=computed(()=>[['/','🏠','Trang chủ'],['/calendar','📅','Lịch'],[attendancePath.value,'📋','Điểm danh'],['/ai','✨','AI'],['/reminders','🔔','Nhắc việc'],['/profile','👤','Cá nhân']])
const isActive=(path:string)=>route.path===path
</script>
<template><nav class="bottom-nav"><RouterLink v-for="i in items" :key="i[0]" :to="i[0]" :class="{active:isActive(i[0]),ai:i[0]==='/ai'}"><span>{{i[1]}}</span><small>{{i[2]}}</small></RouterLink></nav></template>
