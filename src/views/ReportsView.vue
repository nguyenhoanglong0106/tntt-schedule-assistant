<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HubTabs from '@/components/HubTabs.vue'
import ReportExportPanel from '@/components/ReportExportPanel.vue'
import KpiView from '@/views/KpiView.vue'
import StatsView from '@/views/StatsView.vue'
import { useApp } from '@/composables/useApp'
// 📊 Thống kê & báo cáo: diligence ranking, who was assigned how often, and every Excel export
const {isSuper}=useApp()
const TABS=computed(()=>{
  const tabs=[{id:'sieng-nang',label:'🏆 Siêng năng'},{id:'phan-cong',label:'📊 Phân công'}]
  if(isSuper.value)tabs.push({id:'excel',label:'📥 Xuất Excel'})
  return tabs
})
const route=useRoute();const router=useRouter()
const tab=computed(()=>{
  const requested=typeof route.query.tab==='string'?route.query.tab:'sieng-nang'
  if(requested==='excel'&&!isSuper.value)return'sieng-nang'
  return TABS.value.some(t=>t.id===requested)?requested:'sieng-nang'
})
</script>
<template><div class="page">
<div class="page-head"><div><div class="eyebrow">ĐÁNH GIÁ</div><h1>📊 Thống kê &amp; báo cáo</h1></div><button class="back" @click="router.back()">‹ Quay lại</button></div>
<HubTabs :tabs="TABS" :current="tab"/>
<KpiView v-if="tab==='sieng-nang'" embedded/>
<StatsView v-else-if="tab==='phan-cong'" embedded/>
<ReportExportPanel v-else/>
</div></template>
<style scoped>.back{border:0;background:#fff;border-radius:12px;padding:9px 11px;font-weight:800;color:#475569;box-shadow:0 4px 14px rgba(15,23,42,.06)}</style>
