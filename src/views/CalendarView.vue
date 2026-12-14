<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BranchBadge from '@/components/BranchBadge.vue'
import ScheduleEditor from '@/components/ScheduleEditor.vue'
import ScopeToggle from '@/components/ScopeToggle.vue'
import WeekImageSheet from '@/components/WeekImageSheet.vue'
import { useApp } from '@/composables/useApp'
import { REMINDER_PRESETS } from '@/lib/constants'
import { copyWeek, deleteSchedule, findOrCreateMemberByName, saveSchedule } from '@/services/dataService'
import { listEvents } from '@/services/eventService'
import type { Assignee, OrgEvent, Schedule } from '@/types'
import { addDays, datesOfWeek, formatShortDate, readingBranchForDate, startOfWeek, todayISO, weekdayLabel, weekLabel } from '@/utils/date'
import { canEditBranch } from '@/utils/roles'
import { eventScopeLabel } from '@/utils/eventScope'
import { isRetiredTask } from '@/utils/kpi'
const {state,refresh,readOnly,isSuper}=useApp();const cursor=ref(todayISO());const showEditor=ref(false);const editing=ref<Schedule|null>(null);const defaultTask=ref<{code:string;date:string}|undefined>(undefined);const showImage=ref(false)
// The one schedule page: the week's phân công of every branch (and reading), the Đoàn's công tác on their day,
// creating, copying last week and the week image. Công tác are quietly left out offline.
const work=ref<OrgEvent[]>([])
onMounted(()=>{refresh();listEvents().then(r=>{work.value=r.events.filter(e=>e.kind==='WORK')}).catch(()=>undefined)})
const workFor=(d:string)=>isSuper.value?work.value.filter(e=>e.date===d):[]
const workScope=(e:OrgEvent)=>eventScopeLabel(e,state.data?.branches??[])
const readingBranch=computed(()=>state.data?readingBranchForDate(cursor.value,state.data.rotation,state.data.branches):undefined)
const isReadingDay=(d:string)=>[1,2,4,0].includes(new Date(`${d}T12:00:00+07:00`).getDay())
const hasReading=(d:string)=>state.data?.schedules.some(s=>s.date===d&&s.taskCode==='READING')??false
// Thư ký ngành starts on its own branch
const allBranches=ref(false);const shown=(branchId?:string)=>!readOnly.value||allBranches.value||branchId===state.profile?.branchId
// Vệ sinh is a công tác of the Đoàn now: its old branch schedules stay out of the list
const itemsFor=(d:string)=>state.data?.schedules.filter(s=>s.date===d&&!isRetiredTask(s.taskCode)&&shown(s.branchId)).sort((a,b)=>(a.startTime||'99:99').localeCompare(b.startTime||'99:99'))??[]
const showsReadingPlaceholder=(d:string)=>isReadingDay(d)&&!hasReading(d)&&shown(readingBranch.value?.id)
const days=computed(()=>datesOfWeek(cursor.value).filter(d=>showsReadingPlaceholder(d)||itemsFor(d).length>0||workFor(d).length>0))
const canAssignReading=computed(()=>!!readingBranch.value&&canEditBranch(state.profile,readingBranch.value.id))
// Schedules without their own time use the branch default (same rule as reminders).
const timeOf=(s:Schedule)=>s.startTime??state.data?.taskTypeBranchTimes.find(t=>t.taskTypeId===s.taskTypeId&&t.branchId===s.branchId)?.startTime??null
function branchOf(s:Schedule){return state.data?.branches.find(b=>b.id===s.branchId)}
const canEdit=(s:Schedule)=>canEditBranch(state.profile,s.branchId)
async function save(payload:any){
  if(!state.profile)return
  await saveSchedule({id:payload.id,taskTypeId:payload.taskTypeId,taskCode:payload.taskCode,taskName:payload.taskName,taskIcon:payload.taskIcon,branchId:payload.branchId,date:payload.date,startTime:payload.startTime,status:'ASSIGNED',notes:null,assignees:payload.assignees,reminderOffsets:payload.reminders,createdBy:state.profile.id,completedAt:null,completedBy:null})
  showEditor.value=false;editing.value=null;defaultTask.value=undefined;await refresh()
}
async function remove(s:Schedule){if(!confirm(`Xóa lịch ${s.taskName}?`))return;await deleteSchedule(s.id);showEditor.value=false;editing.value=null;defaultTask.value=undefined;await refresh()}
function openItem(s:Schedule){if(!canEdit(s))return;editing.value=s;defaultTask.value=undefined;showEditor.value=true}
function openCreate(){editing.value=null;defaultTask.value=undefined;showEditor.value=true}
function openCreateTask(code:'READING'|'ICE_CREAM'|'OFFICE_DUTY'){
  const monday=startOfWeek(cursor.value)
  const sunday=addDays(monday,6)
  const date=code==='READING'?monday:sunday
  editing.value=null
  defaultTask.value={code,date}
  showEditor.value=true
}
// Copy last week's schedules (own branch for branch admins; all for Ban điều hành) into the shown week
const prevWeek=computed(()=>addDays(startOfWeek(cursor.value),-7))
const copyScope=computed(()=>state.profile?.role==='SUPER_ADMIN'?null:state.profile?.branchId??null)
const prevCount=computed(()=>state.data?.schedules.filter(s=>s.taskCode!=='READING'&&!isRetiredTask(s.taskCode)&&s.status!=='CANCELLED'&&s.date>=prevWeek.value&&s.date<=addDays(prevWeek.value,6)&&(!copyScope.value||s.branchId===copyScope.value)).length??0)
const weekStart=computed(()=>startOfWeek(cursor.value))
const weekEnd=computed(()=>addDays(weekStart.value,6))
const hasWeeklyTask=(taskCode:'ICE_CREAM'|'OFFICE_DUTY')=>{
  if(!state.data||!state.profile)return false
  const branchId=copyScope.value
  return state.data.schedules.some(s=>s.taskCode===taskCode&&s.status!=='CANCELLED'&&s.date>=weekStart.value&&s.date<=weekEnd.value&&(!branchId||s.branchId===branchId))
}
const copying=ref(false)
async function copyPrev(){
  if(!confirm(`Sao chép ${prevCount.value} lịch của tuần ${weekLabel(prevWeek.value)} sang tuần ${weekLabel(cursor.value)}?
Lịch trùng (cùng ngày, giờ, công việc) sẽ được bỏ qua.`))return
  copying.value=true
  try{const n=await copyWeek(prevWeek.value,startOfWeek(cursor.value),copyScope.value);await refresh();alert(n?`Đã sao chép ${n} lịch.`:'Không có lịch mới nào để sao chép (đã có sẵn).')}
  catch(e:any){alert('Sao chép thất bại: '+(e?.message??e))}
  finally{copying.value=false}
}
function openQuickAssign(d:string){if(!canAssignReading.value||!readingBranch.value)return;editing.value=null;defaultTask.value={code:'READING',date:d};showEditor.value=true}

</script>
<template><div class="page" v-if="state.data&&state.profile"><div class="page-head"><div><div class="eyebrow">LỊCH</div><h1>{{weekLabel(cursor)}}</h1></div><button class="secondary-btn share-img" @click="showImage=true">🖼️ Xuất ảnh</button></div>
<div class="reading-week" v-if="readingBranch" :style="{'--c':readingBranch.colorHex}"><span>📖 Tuần đọc sách</span><BranchBadge :branch="readingBranch"/></div><ScopeToggle v-if="readOnly" v-model="allBranches" :branch="state.data.branches.find(b=>b.id===state.profile?.branchId)"/><div class="week-switch"><button @click="cursor=addDays(startOfWeek(cursor),-7)">‹</button><button @click="cursor=todayISO()">Tuần này</button><button @click="cursor=addDays(startOfWeek(cursor),7)">›</button></div>
<div v-if="!readOnly" class="tools"><button v-if="prevCount" class="copy-btn" :disabled="copying" @click="copyPrev">{{copying?'Đang sao chép…':`📋 Sao chép ${prevCount} lịch tuần trước`}}</button></div>
<div class="agenda"><section v-for="d in days" :key="d" class="day"><div v-for="(e,i) in workFor(d)" :key="e.id" class="row"><div class="when"><template v-if="i===0"><strong>{{weekdayLabel(d)}}</strong><span>{{formatShortDate(d)}}</span></template></div><div class="doan-item"><div class="item-top"><strong class="item-title">🛠️ {{e.title}}</strong><span class="doan-tag">{{workScope(e)}}</span></div><div class="item-who"><template v-if="e.startTime">🕒 {{e.startTime}} · </template>Công tác · {{workScope(e)}}{{e.notes?` · ${e.notes}`:''}}</div></div></div><div v-if="showsReadingPlaceholder(d)" class="row"><div class="when"><template v-if="!workFor(d).length"><strong>{{weekdayLabel(d)}}</strong><span>{{formatShortDate(d)}}</span></template></div><button class="reading-placeholder" :class="{clickable:canAssignReading}" :style="{'--c':readingBranch?.colorHex}" :disabled="!canAssignReading" @click="openQuickAssign(d)"><div class="item-top"><strong class="item-title">📖 Đọc sách</strong><BranchBadge small :branch="readingBranch"/></div><div class="item-who">{{canAssignReading?'Bấm để nhập người đọc':'Chưa phân công'}}</div></button></div><div v-for="(s,i) in itemsFor(d)" :key="s.id" class="row"><div class="when"><template v-if="i===0&&!showsReadingPlaceholder(d)&&!workFor(d).length"><strong>{{weekdayLabel(d)}}</strong><span>{{formatShortDate(d)}}</span></template><b>{{timeOf(s)||'--:--'}}</b></div><button class="agenda-item" :style="{'--c':branchOf(s)?.colorHex}" @click="openItem(s)"><div class="item-top"><strong class="item-title">{{s.taskIcon}} {{s.taskName}}</strong><BranchBadge small :branch="branchOf(s)"/></div><div class="item-who"><template v-if="timeOf(s)">🕒 {{timeOf(s)}} · </template>👤 {{s.assignees.map(a=>a.label).join(', ')||'Cả ngành'}}</div></button></div></section></div>
<div v-if="!readOnly" class="assignment-actions">
  <button v-if="!hasWeeklyTask('ICE_CREAM')" type="button" class="assignment-placeholder ice" @click="openCreateTask('ICE_CREAM')">
    <span class="assignment-title">🍦 Bán kem</span>
    <small>Bấm để nhập người bán kem</small>
  </button>
  <button v-if="!hasWeeklyTask('OFFICE_DUTY')" type="button" class="assignment-placeholder office" @click="openCreateTask('OFFICE_DUTY')">
    <span class="assignment-title">🏢 Trực văn phòng</span>
    <small>Bấm để nhập người trực</small>
  </button>
</div>
<p v-if="!days.length" class="subtle empty">{{readOnly&&!allBranches?"Tuần này ngành chưa có lịch nào.":"Tuần này chưa có lịch nào."}}</p>
<ScheduleEditor v-if="showEditor" :data="state.data" :profile="state.profile" :existing="editing" :week-cursor="cursor" :default-task="defaultTask" @cancel="showEditor=false;editing=null;defaultTask=undefined" @save="save" @delete="editing&&remove(editing)"/>
<WeekImageSheet v-if="showImage" :data="state.data" :profile="state.profile" :week-start="startOfWeek(cursor)" @close="showImage=false"/>
</div></template>
<style scoped>.tools{display:flex;gap:8px;margin-bottom:8px}.copy-btn{flex:1;border:1px dashed #93c5fd;background:#eff6ff;color:#1d4ed8;border-radius:12px;padding:10px;font-weight:800}.copy-btn:disabled{opacity:.6}.img-btn{flex:none;margin-left:auto;border:1px solid #e2e8f0;background:#fff;color:#334155;border-radius:12px;padding:10px 12px;font-weight:800}.assignment-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;margin:6px 0 12px 59px}.assignment-placeholder{width:100%;min-width:0;min-height:58px;box-sizing:border-box;border:1px dashed #fb923c;background:#fff7ed;border-radius:14px;padding:10px 12px;text-align:left;color:#475569;display:grid;align-content:center;gap:5px}.assignment-placeholder.office{border-color:#60a5fa;background:#eff6ff}.assignment-title{font-size:.93rem;font-weight:900;color:#334155}.assignment-placeholder small{font-size:.82rem;color:#64748b}.doan-item{min-width:0;border:1px solid #99f6e4;border-left:5px solid #0d9488;background:#f0fdfa;border-radius:14px;padding:10px 12px;display:grid;gap:5px}.doan-tag{flex:none;background:#0d9488;color:#fff;border-radius:999px;padding:2px 8px;font-size:.7rem;font-weight:800}.empty{text-align:center;margin:18px 0}.share-img{padding:9px 12px;font-size:.82rem;white-space:nowrap}.reading-week{display:flex;align-items:center;justify-content:space-between;background:color-mix(in srgb,var(--c) 10%,white);border:1px solid color-mix(in srgb,var(--c) 24%,white);border-radius:15px;padding:10px 12px;margin-bottom:10px;font-weight:800}.reading-placeholder{width:100%;min-width:0;box-sizing:border-box;font:inherit;text-align:left;border:1px dashed var(--c);background:color-mix(in srgb,var(--c) 6%,white);border-radius:14px;padding:10px 12px;display:grid;gap:5px;color:#475569}.reading-placeholder:disabled{opacity:1}.reading-placeholder.clickable{cursor:pointer}.overlay{position:fixed;inset:0;background:rgba(15,23,42,.4);display:flex;align-items:flex-end;z-index:40}.week-switch{display:grid;grid-template-columns:46px 1fr 46px;gap:8px;margin-bottom:10px}.week-switch button{border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:9px;font-weight:800}.agenda{display:grid;gap:12px}.day{display:grid;gap:6px}.row{display:grid;grid-template-columns:50px minmax(0,1fr);gap:9px}.when{display:flex;flex-direction:column;align-items:center;padding-top:9px;line-height:1.25}.when strong{font-size:.82rem;color:#475569}.when span{font-size:.72rem;color:#94a3b8}.when b{margin-top:2px;font-size:.8rem;color:#1d4ed8}.agenda-item{width:100%;min-width:0;border:1px solid #e7edf5;border-left:5px solid var(--c);background:#fff;border-radius:14px;padding:10px 12px;text-align:left;display:grid;gap:5px;color:#0f172a}.item-top{display:flex;align-items:center;gap:8px;min-width:0}.item-title{flex:1;min-width:0;font-size:.93rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.item-who{font-size:.82rem;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style>
