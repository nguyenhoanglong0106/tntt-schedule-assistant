<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import BottomNav from '@/components/BottomNav.vue'
import InstallAppSheet from '@/components/InstallAppSheet.vue'
import SparkleLayer from '@/components/SparkleLayer.vue'
import UpdateNotice from '@/components/UpdateNotice.vue'
import { useApp } from '@/composables/useApp'
import { useInstallApp, wantsInstall } from '@/composables/useInstallApp'
import { flushOutbox, outboxError, outboxIds } from '@/services/attendanceOutbox'
const route=useRoute();const{state,refresh}=useApp();const showNav=computed(()=>route.meta.hideNav!==true)
// Opened from the install QR code (?install): show how to install on whatever page the visit lands
const{installed}=useInstallApp();const closeInstall=()=>{wantsInstall.value=false}
// Attendance marked without signal is sent as soon as the phone is back online
const online=ref(navigator.onLine);const sending=ref(false)
async function sync(){
  if(!outboxIds.value.length||!navigator.onLine||sending.value)return
  sending.value=true
  try{if(await flushOutbox())await refresh()}finally{sending.value=false}
}
function goOnline(){online.value=true;refresh();sync()}
function goOffline(){online.value=false}
function onVisible(){if(document.visibilityState==='visible')sync()}
let timer:ReturnType<typeof setInterval>|undefined
const savedAt=computed(()=>{if(!state.cachedAt)return'';const d=new Date(state.cachedAt);return`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} ${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`})
onMounted(()=>{
  refresh();sync()
  window.addEventListener('online',goOnline);window.addEventListener('offline',goOffline)
  document.addEventListener('visibilitychange',onVisible)
  // Weak signal can report "online" while requests still fail, so keep retrying while something waits
  timer=setInterval(sync,30_000)
  // Load the attendance screen now so it still opens later without signal
  import('@/views/AttendanceView.vue').catch(()=>undefined)
})
onBeforeUnmount(()=>{window.removeEventListener('online',goOnline);window.removeEventListener('offline',goOffline);document.removeEventListener('visibilitychange',onVisible);clearInterval(timer)})
</script>
<template><div class="app-shell"><SparkleLayer/>
<div v-if="outboxError" class="net-bar err"><span>⚠️ {{outboxError}}</span><button @click="outboxError=''">✕</button></div>
<div v-else-if="outboxIds.length" class="net-bar wait"><span>⏳ {{outboxIds.length}} buổi điểm danh đang chờ gửi{{online?'':' · sẽ tự gửi khi có mạng'}}</span><button v-if="online" :disabled="sending" @click="sync">{{sending?'Đang gửi…':'Gửi ngay'}}</button></div>
<div v-else-if="!online||state.offline" class="net-bar off"><span>📶 Đang mất mạng{{savedAt?` · dữ liệu lúc ${savedAt}`:''}}</span></div>
<main :class="{'with-nav':showNav,fill:route.meta.fill===true}"><RouterView/></main><BottomNav v-if="showNav"/>
<UpdateNotice/>
<InstallAppSheet v-if="wantsInstall&&!installed" @close="closeInstall"/>
</div></template>
<style scoped>.app-shell main{flex:1}.net-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 10px 0;padding:7px 10px;border-radius:12px;font-size:.78rem;font-weight:800;line-height:1.3}.net-bar button{flex:none;border:0;border-radius:999px;padding:5px 11px;font-weight:800;font-size:.75rem;background:#fff}.net-bar button:disabled{opacity:.6}.net-bar.wait{background:#fff7ed;color:#9a3412;border:1px solid #fed7aa}.net-bar.wait button{background:#ea580c;color:#fff}.net-bar.off{background:#f1f5f9;color:#475569;border:1px solid #e2e8f0}.net-bar.err{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca}</style>