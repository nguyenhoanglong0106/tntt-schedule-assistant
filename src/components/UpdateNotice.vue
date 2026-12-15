<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { isTyping, useUpdateChecker } from '@/composables/useUpdateChecker'
// A new version never loads by itself: a card says so when the app is opened, with "Cập nhật ngay" / "Để sau".
// Put off, or found while the app is in use, it stays as a bar at the bottom. After updating, a note says it is done.
const {updateAvailable,latestNumber,asking,updating,updateError,updatedTo,applyUpdate,later}=useUpdateChecker()
// While the keyboard is up (Android and Zalo shrink the screen to the part above it) the notice could sit on the field
// being typed in, so it waits until no field has focus.
const typing=ref(false);const onFocusChange=()=>setTimeout(()=>{typing.value=isTyping()})
onMounted(()=>{document.addEventListener('focusin',onFocusChange);document.addEventListener('focusout',onFocusChange)})
onBeforeUnmount(()=>{document.removeEventListener('focusin',onFocusChange);document.removeEventListener('focusout',onFocusChange)})
</script>
<template>
<Teleport to="body">
  <div v-if="updateAvailable&&(asking||updating||updateError)&&(!typing||updating)" class="sheet-overlay update-overlay">
    <section class="sheet update-card" role="dialog" aria-labelledby="update-title">
      <template v-if="updating"><div class="ico spin">⏳</div><h3 id="update-title">Đang cập nhật…</h3><p>App sẽ tự mở lại sau vài giây.</p></template>
      <template v-else>
        <div class="ico">✨</div><h3 id="update-title">Có bản cập nhật mới</h3><p v-if="latestNumber" class="num">📦 Phiên bản {{latestNumber}}</p>
        <p v-if="updateError" class="bad">{{updateError}}</p>
        <p v-else>Bấm <b>Cập nhật ngay</b>, app sẽ mở lại sau vài giây. Dữ liệu vẫn giữ nguyên và không phải đăng nhập lại.</p>
        <button class="now" @click="applyUpdate">🔄 {{updateError?'Thử lại':'Cập nhật ngay'}}</button><button class="later" @click="later">Để sau</button>
      </template>
    </section>
  </div>
</Teleport>
<div v-if="updateAvailable&&!asking&&!updating&&!updateError&&!typing" class="update-bar"><span>✨ Có bản cập nhật mới</span><button @click="applyUpdate">Cập nhật ngay</button></div>
<div v-else-if="updatedTo" class="update-bar done" role="status"><span>✅ Đã cập nhật lên phiên bản {{updatedTo}}</span><button aria-label="Đóng" @click="updatedTo=''">✕</button></div>
</template>
<style scoped>.update-overlay{z-index:1000}.update-card{width:min(360px,100%);background:#fff;padding:22px 20px 16px;display:grid;gap:9px;text-align:center;box-shadow:0 20px 50px rgba(15,23,42,.3)}.ico{font-size:2.3rem;line-height:1.1}.spin{animation:turn 1.6s ease-in-out infinite}@keyframes turn{to{transform:rotate(360deg)}}h3{margin:0;font-size:1.15rem;color:#0f172a}p{margin:0;font-size:.88rem;line-height:1.5;color:#475569}.num{font-weight:800;color:#1d4ed8;font-variant-numeric:tabular-nums}.bad{background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:12px;padding:8px 10px}.now{margin-top:6px;border:0;border-radius:14px;padding:14px;background:#1d4ed8;color:#fff;font-weight:900;font-size:1rem}.later{border:0;background:transparent;color:#64748b;font-weight:800;padding:10px}
.update-bar{position:fixed;bottom:calc(78px + env(safe-area-inset-bottom));left:12px;right:12px;max-width:460px;margin:0 auto;background:#1d4ed8;color:#fff;padding:10px 10px 10px 16px;border-radius:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;box-shadow:0 8px 24px rgba(29,78,216,.3);z-index:90;font-size:.85rem;font-weight:700}.update-bar button{flex:none;background:#fff;color:#1d4ed8;border:0;border-radius:999px;padding:8px 14px;font-weight:800;font-size:.8rem}.update-bar.done{background:#15803d;box-shadow:0 8px 24px rgba(21,128,61,.3)}.update-bar.done button{background:rgba(255,255,255,.2);color:#fff;padding:8px 12px}</style>
