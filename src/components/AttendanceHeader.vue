<script setup lang="ts">
import { useRouter } from 'vue-router'
// Header of 📋 Điểm danh: shared by the hub (Ban điều hành) and the assignment page branch leaders open directly.
// create: what the open tab creates ("công tác", "họp"); without it the button leads to the 🏆 Siêng năng ranking.
defineProps<{create?:string}>()
const emit=defineEmits<{create:[]}>()
const router=useRouter()
</script>
<template><div class="page-head"><h1>📋 Điểm danh</h1><div class="head-actions">
<button v-if="create" class="create" :aria-label="`Tạo buổi ${create}`" @click="emit('create')">＋ Tạo buổi<span class="what">&nbsp;{{create}}</span></button>
<button v-else class="kpi-link" @click="router.push('/reports?tab=sieng-nang')"><span>🏆 Siêng năng</span><b>›</b></button>
<button class="back" @click="router.back()">‹ Quay lại</button></div></div></template>
<style scoped>
.page-head .head-actions{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:6px}
.head-actions button{min-height:36px;border:0;border-radius:12px;padding:7px 10px;font-size:.78rem;font-weight:800;white-space:nowrap}
.back{background:#fff;color:#475569;box-shadow:0 4px 14px rgba(15,23,42,.06)}
.create{background:#1d4ed8;color:#fff;box-shadow:0 4px 12px rgba(29,78,216,.2)}
.kpi-link{display:flex;align-items:center;gap:4px;background:linear-gradient(135deg,#f59e0b,#ea580c);color:#fff;box-shadow:0 4px 12px rgba(234,88,12,.16)}
/* Phones: the open tab already says what is being created */
@media (max-width:480px){.what{display:none}}
/* Narrow phones: keep the title on one line */
@media (max-width:360px){.page-head{gap:6px}.page-head h1{font-size:1rem}.head-actions{gap:4px}.head-actions button{padding:7px;font-size:.7rem}}
</style>
