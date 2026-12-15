<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useApp } from '@/composables/useApp'
import { isNetworkError } from '@/services/attendanceOutbox'
import { selfCheckIn, undoCheckIn } from '@/services/dataService'
import { UNDO_MINUTES, undoMinutesLeft } from '@/services/myCheckins'
import type { AppData, Member, Schedule } from '@/types'
import { checkinStatus, expectedPeople, timeOf } from '@/utils/kpi'
import { classNameOf, compareByClass, nameWithClass, sortByClass } from '@/utils/memberClass'
import { normalizeVi } from '@/utils/normalize'
// A member checks themself in through the shared thư ký login; the branch leader confirms or removes it later
const props=defineProps<{schedule:Schedule;data:AppData}>()
const emit=defineEmits<{close:[]}>()
const {refresh}=useApp()
const people=computed(()=>expectedPeople(props.schedule,props.data).map(({member})=>({member,name:member.fullName,className:classNameOf(props.data.classes,member.classId)})).sort(compareByClass))
// Anyone else in the branch may have come in someone's place
const others=computed(()=>sortByClass(props.data.members.filter(m=>m.active&&m.branchId===props.schedule.branchId&&!people.value.some(p=>p.member.id===m.id)),props.data.classes))
const subsCheckedIn=computed(()=>others.value.filter(m=>checkinStatus(props.schedule,props.data,m.id)!=='none'))
const q=ref('')
const shown=computed(()=>{const n=normalizeVi(q.value.trim());return n?people.value.filter(p=>normalizeVi(`${p.name} ${p.className}`).includes(n)):people.value})
const statusOf=(id:string)=>checkinStatus(props.schedule,props.data,id)
// A check-in made on this phone can be taken back for a few minutes; tick so the button disappears on time
const now=ref(Date.now());const timer=setInterval(()=>now.value=Date.now(),15_000);onUnmounted(()=>clearInterval(timer))
const checkinOf=(memberId:string)=>(props.data.checkins??[]).find(c=>c.scheduleId===props.schedule.id&&c.memberId===memberId)
function undoLeft(memberId:string){const c=checkinOf(memberId);return c?undoMinutesLeft(c.id,now.value):0}
async function undo(memberId:string){
  const c=checkinOf(memberId);const m=props.data.members.find(x=>x.id===memberId);if(!c)return
  if(!window.confirm(`Hủy check-in của ${m?.fullName??'người này'}?`))return
  busy.value=true;error.value='';done.value=''
  try{await undoCheckIn(c.id);done.value=`Đã hủy check-in của ${m?.fullName??'người này'}.`;await refresh()}
  catch(e:any){error.value=isNetworkError(e)?'Cần có mạng để hủy. Hãy thử lại khi có sóng.':e?.message??'Không hủy được'}
  finally{busy.value=false}
}
const pickSub=ref('')
const confirming=ref<Member|null>(null)
const busy=ref(false);const error=ref('');const done=ref('')
function ask(m:Member){confirming.value=m;error.value='';done.value=''}
function askSub(){const m=props.data.members.find(x=>x.id===pickSub.value);if(m)ask(m)}
async function confirm(){
  const m=confirming.value;if(!m)return
  busy.value=true;error.value=''
  try{
    await selfCheckIn(props.schedule.id,m.id)
    done.value=`Đã check-in cho ${m.fullName}. Trưởng ngành sẽ kiểm tra và xác nhận. Nhầm tên thì bấm ↩ Hủy trong ${UNDO_MINUTES} phút.`
    confirming.value=null;pickSub.value='';q.value=''
    await refresh()
  }catch(e:any){error.value=isNetworkError(e)?'Cần có mạng để check-in. Hãy thử lại khi có sóng.':e?.message??'Không check-in được'}
  finally{busy.value=false}
}
const branch=computed(()=>props.data.branches.find(b=>b.id===props.schedule.branchId))
const dateLabel=`${props.schedule.date.slice(8,10)}/${props.schedule.date.slice(5,7)}`
</script>
<template><Teleport to="body"><div class="overlay sheet-overlay" @click.self="emit('close')"><section class="sheet">
<div class="head"><div><strong>🙋 Check-in</strong><div class="sub">{{schedule.taskIcon}} {{schedule.taskName}} · {{dateLabel}} {{timeOf(schedule,data)??''}} · <span :style="{color:branch?.colorHex}">{{branch?.name}}</span></div></div><button class="x" aria-label="Đóng" @click="emit('close')">✕</button></div>
<div class="body">
<p class="note">ℹ️ Tìm <b>tên của bạn</b> và bấm <b>Tôi đã tham gia</b>. Chỉ check-in cho chính mình: trưởng ngành sẽ kiểm tra lại và xóa nếu check-in nhầm hoặc không đúng sự thật. Điểm siêng năng được tính sau khi trưởng ngành xác nhận.</p>
<p v-if="done" class="done">✅ {{done}}</p>
<input v-if="people.length>8" v-model="q" class="search" type="search" placeholder="🔍 Tìm tên của bạn…"/>
<div class="list">
  <div v-for="p in shown" :key="p.member.id" class="person">
    <div class="name">{{p.member.fullName}}<small v-if="p.className"> ({{p.className}})</small></div>
    <span v-if="statusOf(p.member.id)==='confirmed'" class="chip ok">✅ Đã xác nhận</span>
    <span v-else-if="statusOf(p.member.id)==='pending'" class="end"><button v-if="undoLeft(p.member.id)" class="undo" :disabled="busy" @click="undo(p.member.id)">↩ Hủy <small>({{undoLeft(p.member.id)}}′)</small></button><span class="chip wait">🙋 Chờ duyệt</span></span>
    <button v-else class="go" @click="ask(p.member)">Tôi đã tham gia</button>
  </div>
  <p v-if="q&&!shown.length" class="empty">Không tìm thấy "{{q}}" trong danh sách được phân công. Nếu bạn đến làm thay, chọn tên ở mục bên dưới.</p>
  <p v-if="!people.length" class="empty">Công việc này chưa có danh sách người tham gia.</p>
</div>
<div class="subs">
  <div class="subs-title">🔄 Tôi đến làm thay</div>
  <div v-for="m in subsCheckedIn" :key="m.id" class="person"><div class="name">{{m.fullName}}</div><span v-if="statusOf(m.id)==='confirmed'" class="chip ok">✅ Đã xác nhận</span><span v-else class="end"><button v-if="undoLeft(m.id)" class="undo" :disabled="busy" @click="undo(m.id)">↩ Hủy <small>({{undoLeft(m.id)}}′)</small></button><span class="chip wait">🙋 Chờ duyệt</span></span></div>
  <div class="add-sub"><select v-model="pickSub" aria-label="Chọn tên người làm thay"><option value="">Chọn tên của bạn…</option><option v-for="m in others.filter(x=>statusOf(x.id)==='none')" :key="m.id" :value="m.id">{{nameWithClass(m,data.classes)}}</option></select><button :disabled="!pickSub" @click="askSub">Check-in</button></div>
</div>
</div>
<div class="foot">
  <p v-if="error" class="err">{{error}}</p>
  <div v-if="confirming" class="confirm">
    <p>Bạn là <b>{{confirming.fullName}}</b> và đã tham gia buổi này?</p>
    <div class="row"><button class="cancel" :disabled="busy" @click="confirming=null">Không phải tôi</button><button class="primary-btn" :disabled="busy" @click="confirm">{{busy?'Đang gửi…':'✅ Đúng, check-in'}}</button></div>
  </div>
  <button v-else class="close-btn" @click="emit('close')">Xong</button>
</div>
</section></div></Teleport></template>
<style scoped>
.sheet{width:100%;max-width:560px;max-height:100%;background:#fff;border-radius:22px 22px 0 0;display:flex;flex-direction:column;overflow:hidden}
.body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:11px 14px;display:grid;gap:11px;align-content:start}
.foot{flex:none;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #eef2f7;display:grid;gap:8px}
.head{flex:none;padding:14px 14px 0;display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.sub{font-size:.8rem;color:#64748b;margin-top:3px;font-weight:700}.x{border:0;background:#f1f5f9;width:34px;height:34px;border-radius:50%;flex:none}
.note{margin:0;background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;border-radius:12px;padding:8px 10px;font-size:.76rem;line-height:1.45;font-weight:600}
.done{margin:0;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;border-radius:12px;padding:8px 10px;font-size:.82rem;font-weight:800}
.search{width:100%;min-width:0;border:1px solid #dbe3ee;border-radius:12px;padding:9px 11px;font-size:16px;background:#fff}
.list{display:grid;gap:7px}.person{border:1px solid #e7edf5;border-radius:14px;padding:9px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;background:#fff}
.name{font-weight:800;font-size:.92rem;min-width:0}.name small{color:#64748b;font-weight:600}
.go{flex:none;border:0;background:#7c3aed;color:#fff;border-radius:999px;padding:8px 12px;font-weight:800;font-size:.8rem}
.chip{flex:none;border-radius:999px;padding:4px 9px;font-weight:800;font-size:.74rem;white-space:nowrap}.chip.ok{background:#f0fdf4;color:#15803d}.chip.wait{background:#f5f3ff;color:#6d28d9}
.subs{background:#f8fafc;border-radius:14px;padding:10px;display:grid;gap:8px}.subs-title{font-weight:800;font-size:.86rem}
.add-sub{display:grid;grid-template-columns:1fr auto;gap:6px}.add-sub select{border:1px solid #dbe3ee;border-radius:10px;padding:9px;font-size:16px;background:#fff;min-width:0}.add-sub button{border:0;background:#7c3aed;color:#fff;border-radius:10px;padding:0 12px;font-weight:800}.add-sub button:disabled{opacity:.45}
.empty{margin:0;color:#64748b;font-size:.82rem;text-align:center}
.confirm{display:grid;gap:8px}.confirm p{margin:0;font-size:.9rem;color:#0f172a;text-align:center}.row{display:grid;grid-template-columns:1fr 1.4fr;gap:8px}
.cancel{border:1px solid #e2e8f0;background:#fff;border-radius:13px;font-weight:800;color:#475569}.row .primary-btn{padding:13px 10px;font-size:.92rem}
.close-btn{border:0;background:#f1f5f9;color:#334155;border-radius:13px;padding:12px;font-weight:800}
.err{margin:0;color:#b91c1c;font-weight:700;font-size:.82rem}
.end{flex:none;display:flex;align-items:center;gap:6px}.undo{border:1px solid #fecaca;background:#fff;color:#b91c1c;border-radius:999px;padding:4px 9px;font-weight:800;font-size:.74rem;white-space:nowrap}.undo small{font-weight:700}.undo:disabled{opacity:.5}
</style>
