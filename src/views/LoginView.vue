<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import InstallAppSheet from '@/components/InstallAppSheet.vue'
import { useAuth } from '@/composables/useAuth'
import { useInstallApp } from '@/composables/useInstallApp'
import { bootstrapProfile, getCurrentProfile } from '@/services/dataService'
import { appVersionLabel } from '@/utils/appVersion'
import { keyboardReport, keyboardShown, reopenKeyboard } from '@/utils/keyboard'
import { usernameToAuthEmail } from '@/utils/username'
// Shown at the bottom, so someone who can't sign in can still say which version their phone runs
const version=appVersionLabel()
const router=useRouter();const{signIn,busy,error}=useAuth();const username=ref('');const password=ref('');const fullName=ref('Ban Điều Hành');const firstSetup=ref(false)
// Members arrive here from the link in the Zalo group, so this is where installing is offered first
const {installed,promptInstall}=useInstallApp();const showInstall=ref(false)
async function install(){if(!await promptInstall())showInstall.value=true}
// Enter / "Tiếp" on the phone keyboard moves from the name to the password instead of signing in without one
const passwordInput=ref<HTMLInputElement|null>(null)
const usernameInput=ref<HTMLInputElement|null>(null)
const showPassword=ref(false)
// Only with a mouse: on a phone this gives the field focus without a keyboard, and a tap on a field that already has focus may not open it
onMounted(async()=>{await nextTick();if(matchMedia('(hover:hover) and (pointer:fine)').matches)usernameInput.value?.focus()})
async function login(){try{await signIn(usernameToAuthEmail(username.value),password.value);let p=await getCurrentProfile();if(!p){firstSetup.value=true;return}router.replace('/')}catch{} }
async function bootstrap(){try{await bootstrapProfile(fullName.value);router.replace('/')}catch(e:any){alert(e.message)}}
function togglePassword(){showPassword.value=!showPassword.value}
/** Last resort when tapping a field brings no keyboard: the password once a name is typed, else the name. Still none: show what to report */
const report=ref('')
function openKeyboard(){
  const el=username.value.trim()?passwordInput.value:usernameInput.value;if(!el)return
  reopenKeyboard(el);setTimeout(()=>{report.value=keyboardShown()?'':keyboardReport()},1500)
}
</script>
<template><div class="login"><div class="brand"><img class="logo" src="/doan-logo-192.png" alt="Logo Đoàn TNTT Đaminh Saviô" /><h1>Đoàn TNTT Đaminh Saviô</h1><p>Lịch công tác · Nhắc việc · Điểm danh</p></div><form class="card" v-if="!firstSetup" @submit.prevent="login"><input ref="usernameInput" v-model="username" name="username" type="text" inputmode="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="Tên đăng nhập" @keydown.enter.prevent="passwordInput?.focus()"><div class="password-field"><input ref="passwordInput" v-model="password" name="password" :type="showPassword?'text':'password'" inputmode="text" autocomplete="current-password" enterkeyhint="go" placeholder="Mật khẩu"><button type="button" class="password-toggle" :aria-label="showPassword?'Ẩn mật khẩu':'Hiện mật khẩu'" @click.stop="togglePassword">{{showPassword?'🙈':'👁️'}}</button></div><span class="keyboard-link" role="button" @click="openKeyboard">⌨️ Không hiện bàn phím? Bấm đây</span><p v-if="report" class="kb-report">Vẫn chưa hiện? Đóng hẳn app rồi mở lại. Nếu còn bị, chụp màn hình này gửi Ban điều hành:<br>{{report}}</p><button type="submit" :disabled="busy">{{busy?'Đang đăng nhập…':'Đăng nhập'}}</button><p class="err" v-if="error">{{error}}</p></form><section class="card" v-else><h3>Thiết lập Super Admin đầu tiên</h3><p>Hệ thống chưa có quản trị viên. Tài khoản này sẽ trở thành Super Admin đầu tiên.</p><input v-model="fullName" inputmode="text" autocomplete="name" placeholder="Tên hiển thị"><button @click="bootstrap">Tạo Super Admin</button></section><button v-if="!installed" class="install" @click="install">📲 Cài app vào điện thoại</button><p class="app-version">📦 Phiên bản {{version}}</p><InstallAppSheet v-if="showInstall" @close="showInstall=false"/></div></template>
<style scoped>.login{min-height:100%;display:grid;place-content:center;gap:18px;padding:22px 16px}.login input{width:100%;min-width:0;font-size:16px;line-height:1.35;-webkit-user-select:text;user-select:text}.password-field{position:relative}.password-field input{padding-right:48px}.password-toggle{position:absolute!important;right:7px;top:7px;width:34px;height:34px;border:1px solid #e2e8f0!important;border-radius:9px!important;background:#fff!important;padding:0!important;font-size:16px!important;color:#475569!important;display:flex!important;align-items:center!important;justify-content:center!important}.brand{text-align:center;max-width:390px}.logo{margin:auto;width:92px;height:92px;border-radius:50%;display:block;object-fit:cover;background:#fff;box-shadow:0 0 0 3px #fff,0 0 0 5px #fecaca,0 12px 30px rgba(220,38,38,.18)}h1{margin:14px 0 4px;font-size:clamp(1.3rem,6.2vw,1.6rem);color:#7f1d1d;line-height:1.2}.brand p{margin:0;color:#64748b;font-weight:700;font-size:.86rem}.card{width:min(390px,calc(100vw - 36px));background:white;border:1px solid #e2e8f0;border-radius:20px;padding:16px;display:grid;gap:10px;box-shadow:0 10px 30px rgba(15,23,42,.08)}input{border:1px solid #dbe3ee;border-radius:12px;padding:12px}.card button{border:0;border-radius:12px;padding:12px;background:#1d4ed8;color:#fff;font-weight:800}.card p{font-size:.83rem;color:#64748b}.keyboard-link{color:#1d4ed8;font-size:.75rem;text-decoration:underline;cursor:pointer;text-align:right;display:block;margin-bottom:6px}.card .kb-report{margin:0;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;border-radius:12px;padding:8px 10px;font-size:.72rem;line-height:1.4;overflow-wrap:anywhere}.err{color:#b91c1c!important}.app-version{margin:0;text-align:center;font-size:.72rem;color:#94a3b8;font-weight:600;font-variant-numeric:tabular-nums}.install{justify-self:center;border:1px solid #fecaca;background:#fff;color:#991b1b;border-radius:999px;padding:9px 16px;font-weight:800;font-size:.86rem;box-shadow:0 4px 14px rgba(220,38,38,.08)}</style>