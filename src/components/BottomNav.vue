<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useApp } from '@/composables/useApp'
const route=useRoute();const {readOnly}=useApp()
// Lịch holds the week's phân công of every branch and the Đoàn's công tác; 📋 Điểm danh gathers every kind of attendance
// (the thư ký login checks members in instead)
const items=computed(()=>[['/','🏠','Trang chủ'],['/calendar','📅','Lịch'],readOnly.value?['/checkin','🙋','Check-in']:['/attendance','📋','Điểm danh'],['/ai','✨','AI'],['/reminders','🔔','Nhắc việc'],['/profile','👤','Cá nhân']])
const isActive=(path:string)=>route.path===path
</script>
<template><nav class="bottom-nav"><RouterLink v-for="i in items" :key="i[0]" :to="i[0]" :class="{active:isActive(i[0]),ai:i[0]==='/ai'}"><span>{{i[1]}}</span><small>{{i[2]}}</small></RouterLink></nav></template>
