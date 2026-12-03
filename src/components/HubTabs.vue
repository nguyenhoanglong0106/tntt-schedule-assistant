<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
// Tabs of a hub page, kept in the address (?tab=…) so a link or Back returns to the same tab
const props=defineProps<{tabs:{id:string;label:string}[];current:string}>()
const route=useRoute();const router=useRouter()
// Switching tab drops one-off parameters such as ?open=
const go=(id:string)=>{if(id!==props.current)router.replace({path:route.path,query:{tab:id}})}
</script>
<template><div class="hub-tabs" :style="{gridTemplateColumns:`repeat(${tabs.length},1fr)`}"><button v-for="t in tabs" :key="t.id" :class="{on:current===t.id}" @click="go(t.id)">{{t.label}}</button></div></template>
<style scoped>
.hub-tabs{display:grid;gap:4px;background:#eef2f7;border-radius:13px;padding:4px;margin-bottom:12px}
.hub-tabs button{border:0;background:transparent;border-radius:10px;padding:9px 4px;font-weight:800;font-size:.84rem;color:#64748b;white-space:nowrap}
.hub-tabs button.on{background:#fff;color:#0f172a;box-shadow:0 2px 8px rgba(15,23,42,.08)}
</style>
