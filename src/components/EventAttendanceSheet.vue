<script setup lang="ts">
import { computed, ref } from 'vue'
import { isNetworkError } from '@/services/attendanceOutbox'
import { clearEventBranchMarks, saveEventMarks } from '@/services/eventService'
import type { AttendanceStatus, Branch, ClassGroup, EventMark, Member, OrgEvent } from '@/types'
import { weekdayLabel } from '@/utils/date'
import { eventBranchIds, eventRosterMembers, eventScopeLabel, isScoped } from '@/utils/eventScope'
import { ABSENCE_LIMIT, EVENT_KIND, monthMisses } from '@/utils/eventReport'
import { STATUS_META } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { textOn } from '@/utils/roles'
// canMark: Ban điều hành marks every branch, a branch leader helps with their own. canManage: edit/delete the event (Ban điều hành only)
const props=defineProps<{event:OrgEvent;events:OrgEvent[];marks:EventMark[];branches:Branch[];members:Member[];classes:ClassGroup[];canMark:(branchId:string)=>boolean;canManage:boolean;startBranch?:string|null}>()
const emit=defineEmits<{close:[];saved:[];branchCleared:[branchId:string];edit:[];remove:[]}>()
const STATUSES:AttendanceStatus[]=['PRESENT','LATE','EXCUSED','ABSENT']
const HELPER_STATUSES:AttendanceStatus[]=['PRESENT','LATE']
const own=computed(()=>props.marks.filter(m=>m.eventId===props.event.id))
const wasMarked=computed(()=>own.value.length>0)
type Row={memberId:string;name:string;branchId:string;group:string;status:AttendanceStatus|null;helper:boolean}
const expectedBranchIds=eventBranchIds(props.event,props.branches)
const attendanceBranches=props.branches.filter(b=>expectedBranchIds.includes(b.id))
const expectedMembers=eventRosterMembers(props.event,props.branches,props.members)
// Every active member of the expected branch(es), plus anyone already marked who has since left.
// A branch never marked starts all "Có mặt" (when I may mark it) so only absentees need a tap; someone added to a marked branch later starts blank.
const className=(id?:string|null)=>id?props.classes.find(c=>c.id===id)?.name??'':''
function branchRows(branchId:string, marks:EventMark[], startBlank=marks.some(m=>m.branchId===branchId)||!props.canMark(branchId)):Row[]{
  const list:Row[]=[]
  for(const m of expectedMembers.filter(x=>x.branchId===branchId)){
    const prev=marks.find(x=>x.memberId===m.id)
    // Marked under another branch (moved since): stays with the branch it was marked in
    if(prev&&prev.branchId!==branchId)continue
    list.push({memberId:m.id,name:m.fullName,branchId,group:className(m.classId),status:prev?.status??(startBlank?null:'PRESENT'),helper:false})
  }
  for(const m of marks.filter(x=>x.branchId===branchId&&!list.some(r=>r.memberId===x.memberId)))list.push({memberId:m.memberId,name:m.memberName,branchId,group:'',status:m.status,helper:false})
  return list
}
const rows=ref<Row[]>([
  ...attendanceBranches.flatMap(b=>branchRows(b.id,own.value)),
  ...own.value.filter(m=>!expectedBranchIds.includes(m.branchId)).map(m=>({memberId:m.memberId,name:m.memberName,branchId:m.branchId,group:'',status:m.status,helper:true})),
])
const anyMarkable=attendanceBranches.some(b=>props.canMark(b.id))||props.canManage
const active=ref(props.startBranch&&attendanceBranches.some(b=>b.id===props.startBranch)?props.startBranch:(attendanceBranches[0]?.id??''))
const branch=computed(()=>props.branches.find(b=>b.id===active.value))
const savedBranchCount=computed(()=>own.value.filter(mark=>mark.branchId===active.value).length)
const canClearBranch=computed(()=>props.event.kind==='WORK'&&!!branch.value&&props.canMark(active.value)&&savedBranchCount.value>0)
const q=ref('')
const inBranch=computed(()=>rows.value.filter(r=>!r.helper&&r.branchId===active.value))
const helpers=computed(()=>rows.value.filter(r=>r.helper))
const helperBranchPick=ref('')
// Ticking a name adds that helper at once, unticking takes them out; they stay in the list either way
const helperIds=computed(()=>new Set(helpers.value.map(r=>r.memberId)))
const possibleHelpers=computed(()=>{
  const rosterIds=new Set(rows.value.filter(r=>!r.helper).map(r=>r.memberId))
  return props.members.filter(m=>m.active&&!expectedBranchIds.includes(m.branchId)&&!rosterIds.has(m.id)).sort((a,b)=>a.fullName.localeCompare(b.fullName,'vi'))
})
const helperBranches=computed(()=>props.branches.filter(b=>possibleHelpers.value.some(m=>m.branchId===b.id)))
const helperBranchMembers=computed(()=>possibleHelpers.value.filter(m=>m.branchId===helperBranchPick.value))
const removedHelpers=ref<string[]>([])
function toggleHelper(member:Member){
  const row=helpers.value.find(r=>r.memberId===member.id)
  if(row){removeHelper(row);return}
  removedHelpers.value=removedHelpers.value.filter(id=>id!==member.id)
  // Ticked again after being taken out: back to the status already saved
  const saved=own.value.find(m=>m.memberId===member.id)
  rows.value.push({memberId:member.id,name:member.fullName,branchId:saved?.branchId??member.branchId,group:'',status:saved?.status??'PRESENT',helper:true})
}
function removeHelper(r:Row){
  if(own.value.some(m=>m.memberId===r.memberId))removedHelpers.value.push(r.memberId)
  rows.value=rows.value.filter(x=>x.memberId!==r.memberId)
}
const branchName=(id:string)=>props.branches.find(b=>b.id===id)?.name??'Ngành khác'
const groups=computed(()=>{
  const needle=normalizeVi(q.value.trim())
  const byName=new Map<string,Row[]>()
  for(const row of inBranch.value){
    const group=byName.get(row.group)
    if(group)group.push(row)
    else byName.set(row.group,[row])
  }
  return Array.from(byName,([name,rows])=>({
    name,
    rows,
    visibleRows:needle?rows.filter(row=>normalizeVi(row.name).includes(needle)):rows,
  })).filter(group=>group.visibleRows.length)
    .sort((a,b)=>a.name.localeCompare(b.name,'vi'))
})
const blank=computed(()=>rows.value.filter(r=>!r.helper&&!r.status&&props.canMark(r.branchId)).length)
function markAll(event:Event, roster:Row[]){
  const select=event.currentTarget as HTMLSelectElement
  const status=STATUSES.find(status=>status===select.value)
  if(status)for(const row of roster)row.status=status
  select.value=''
}
const action=ref<'saving'|'clearing'|null>(null)
const busy=computed(()=>action.value!==null)
const error=ref('')
function close(){if(!busy.value)emit('close')}
async function clearBranch(){
  const selected=branch.value
  if(busy.value||!canClearBranch.value||!selected)return
  if(!confirm(`Bỏ ${savedBranchCount.value} lượt điểm danh đã lưu của ngành ${selected.name} trong buổi “${props.event.title}”? Bạn có thể điểm danh lại sau khi bỏ.`))return
  action.value='clearing';error.value=''
  try{
    await clearEventBranchMarks(props.event.id,selected.id)
    const otherMarks=own.value.filter(mark=>mark.branchId!==selected.id)
    rows.value=[...rows.value.filter(row=>row.branchId!==selected.id),...branchRows(selected.id,otherMarks,true)]
    q.value=''
    emit('branchCleared',selected.id)
  }catch(e:any){
    error.value=isNetworkError(e)?'Mất kết nối. Kết nối lại rồi thử bỏ điểm danh lần nữa.':(e?.message??'Không bỏ được điểm danh')
  }finally{action.value=null}
}
async function save(){
  if(busy.value)return
  action.value='saving';error.value=''
  try{
    await saveEventMarks(props.event.id,rows.value.filter(r=>r.status&&(r.helper?props.canManage:props.canMark(r.branchId))).map(r=>({memberId:r.memberId,memberName:r.name,branchId:r.branchId,status:r.status!})),removedHelpers.value)
    emit('saved')
  }catch(e:any){error.value=isNetworkError(e)?'Không có mạng. Kết nối lại rồi bấm lưu lần nữa (điểm danh vẫn còn trên màn hình).':(e?.message??'Không lưu được điểm danh')}
  finally{action.value=null}
}
const kind=EVENT_KIND[props.event.kind]
const month=Number(props.event.date.slice(5,7))
// Công tác missed this month, counting this one as currently chosen; flagged once it reaches the limit
const misses=(r:Row)=>monthMisses(props.event,r.memberId,r.status,props.events,props.marks)
const dateLabel=`${weekdayLabel(props.event.date)} ${props.event.date.slice(8,10)}/${props.event.date.slice(5,7)}/${props.event.date.slice(0,4)}`
const scopeLabel=eventScopeLabel(props.event,props.branches)
</script>
<template><Teleport to="body"><div class="overlay sheet-overlay" @click.self="close"><section class="sheet">
<div class="head"><div><strong>{{kind.icon}} {{event.title}}</strong><div class="sub"><span class="kind" :style="{'--c':kind.color}">{{kind.label}}</span> {{dateLabel}}<template v-if="event.startTime"> · 🕒 {{event.startTime}}</template><div class="inline-tabs"><button v-for="b in attendanceBranches" :key="b.id" :class="{on:active===b.id}" :style="{'--c':b.colorHex,'--t':textOn(b.colorHex)}" :disabled="busy" @click="active=b.id;q=''"><b>{{b.name}}</b></button></div></div></div><button class="x" :disabled="busy" @click="close">✕</button></div>
<div class="body">
<p v-if="event.notes" class="notes">{{event.notes}}</p>
<p v-if="canManage" class="note">ℹ️ Phạm vi: <b>{{scopeLabel}}</b>. Chỉ người trong phạm vi này được nạp mặc định. Nếu có người ngành khác đến phụ, thêm riêng ở mục <b>Người hỗ trợ</b>; những người khác trong ngành đó không bị tính vắng.</p>
<p v-else-if="anyMarkable" class="note">ℹ️ Bạn điểm danh giúp được <b>ngành của mình</b>, các ngành khác chỉ xem. Mọi người mặc định <b>Có mặt</b>, chỉ cần bấm người trễ hoặc vắng.</p>
<div class="tools">
  <span>Ngành <b :style="{color:branch?.colorHex}">{{branch?.name}}</b> · {{inBranch.length}} người</span>
  <div class="tool-actions">
    <select v-if="canMark(active)&&inBranch.length" class="quick-mark" :aria-label="`Điểm danh nhanh cả ngành ${branch?.name??''}`" :disabled="busy" @change="markAll($event,inBranch)">
      <option value="" selected disabled>⚡ Cả ngành</option>
      <option v-for="st in STATUSES" :key="st" :value="st">{{STATUS_META[st].icon}} Cả ngành {{STATUS_META[st].short.toLowerCase()}}</option>
    </select>
    <button v-if="canClearBranch" type="button" class="clear-branch" :disabled="busy" @click="clearBranch">{{action==='clearing'?'Đang bỏ…':'Bỏ điểm danh cả ngành'}}</button>
  </div>
</div>
<input v-if="inBranch.length>10" v-model="q" class="search" type="search" placeholder="🔍 Tìm tên…"/>
<p v-if="!inBranch.length" class="empty">Ngành này chưa có thành viên. Thêm ở mục 👥 Thành viên.</p>
<div class="list">
  <template v-for="g in groups" :key="g.name">
    <div v-if="g.name" class="group">
      <span>👥 {{g.name}} <small>({{g.rows.length}})</small></span>
    </div>
    <div v-for="r in g.visibleRows" :key="r.memberId" class="person" :class="{blank:!r.status&&canMark(r.branchId)}">
      <div class="name">{{r.name}}<small v-if="!r.status"> · chưa điểm danh</small><span v-if="misses(r)>=ABSENCE_LIMIT" class="warn-tag">⚠️ Nghỉ {{misses(r)}} buổi công tác tháng {{month}}</span></div>
      <div v-if="canMark(r.branchId)" class="seg"><button v-for="st in STATUSES" :key="st" :disabled="busy" :class="{on:r.status===st}" :style="{'--c':STATUS_META[st].color}" @click="r.status=st">{{STATUS_META[st].icon}}<span>{{STATUS_META[st].short}}</span></button></div>
      <div v-else-if="r.status" class="badge" :style="{'--c':STATUS_META[r.status].color}">{{STATUS_META[r.status].icon}} {{STATUS_META[r.status].label}}</div>
    </div>
  </template>
  <p v-if="q&&!groups.length" class="empty">Không tìm thấy "{{q}}".</p>
</div>
<section v-if="isScoped(event)" class="helpers">
  <div class="helper-head"><strong>🤝 Người hỗ trợ ngoài phạm vi <span v-if="helpers.length">({{helpers.length}})</span></strong></div>
  <template v-if="canManage">
    <div class="helper-pick">
      <select v-model="helperBranchPick" aria-label="Chọn ngành của người hỗ trợ" :disabled="busy||!helperBranches.length">
        <option value="" disabled>{{helperBranches.length?'Chọn ngành…':'Không có ngành để chọn'}}</option>
        <option v-for="b in helperBranches" :key="b.id" :value="b.id">{{b.name}}</option>
      </select>
      <div v-if="helperBranchPick" class="helper-checkboxes">
        <label v-for="member in helperBranchMembers" :key="member.id">
          <input type="checkbox" :checked="helperIds.has(member.id)" :disabled="busy" @change="toggleHelper(member)"/>
          <span>{{member.fullName}}</span>
        </label>
      </div>
    </div>
  </template>
  <p v-if="!helpers.length" class="empty">Chưa có người hỗ trợ từ ngành khác.</p>
  <div v-for="r in helpers" :key="r.memberId" class="person helper-person">
    <div class="name">{{r.name}} <small>· {{branchName(r.branchId)}}</small></div>
    <div v-if="canManage" class="helper-actions"><div class="seg"><button v-for="st in HELPER_STATUSES" :key="st" :class="{on:r.status===st}" :style="{'--c':STATUS_META[st].color}" @click="r.status=st">{{STATUS_META[st].icon}}<span>{{STATUS_META[st].short}}</span></button></div><button class="remove-helper" @click="removeHelper(r)">✕ Bỏ</button></div>
    <div v-else-if="r.status" class="badge" :style="{'--c':STATUS_META[r.status].color}">{{STATUS_META[r.status].icon}} {{STATUS_META[r.status].label}}</div>
  </div>
</section>
</div>
<div v-if="anyMarkable||canManage" class="foot"><p v-if="error" class="err">{{error}}</p>
<p v-if="blank" class="warn">Còn {{blank}} người chưa chọn trạng thái. Khi bấm lưu, ứng dụng chỉ ghi nhận những người đã chọn.</p>
<button v-if="anyMarkable" class="primary-btn" :disabled="busy" @click="save">{{action==='saving'?'Đang lưu…':wasMarked?'💾 Cập nhật điểm danh':'💾 Lưu điểm danh'}}</button>
<div v-if="canManage" class="admin-row"><button :disabled="busy" @click="emit('edit')">✏️ Sửa buổi</button><button class="danger" :disabled="busy" @click="emit('remove')">🗑 Xoá buổi</button></div></div>
</section></div></Teleport></template>
<style scoped>
.sheet{width:100%;max-width:560px;max-height:100%;background:#fff;border-radius:22px;display:flex;flex-direction:column;overflow:hidden}
.head{flex:none;padding:12px 14px 8px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px}.head strong{overflow-wrap:anywhere}.head>div{min-width:0}.sub{font-size:.78rem;color:#64748b;margin-top:4px;font-weight:700;display:flex;align-items:center;flex-wrap:wrap;gap:4px}.x{border:0;background:#f1f5f9;color:#475569;padding:0;width:34px;height:34px;border-radius:50%;flex:none}
.kind{display:inline-block;background:color-mix(in srgb,var(--c) 12%,white);color:var(--c);border-radius:999px;padding:1px 8px;font-weight:900;font-size:.72rem;margin-right:4px}
.inline-tabs{max-width:100%;display:flex;gap:5px;overflow-x:auto;scrollbar-width:none}.inline-tabs::-webkit-scrollbar{display:none}
.inline-tabs button{flex:none;border:1.5px solid color-mix(in srgb,var(--c) 45%,white);background:#fff;border-radius:999px;padding:4px 9px;color:#334155;min-width:44px}
.inline-tabs button b{font-size:.72rem}.inline-tabs button.on{background:var(--c);border-color:var(--c);color:var(--t)}
/* Only the middle scrolls; the save button stays pinned to the bottom */
.body{flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:8px 14px 12px;display:grid;grid-template-columns:minmax(0,1fr);gap:8px;align-content:start}
/* The overlay already keeps the sheet clear of the home indicator */
.foot{flex:none;padding:10px 14px 12px;border-top:1px solid #eef2f7;display:grid;gap:8px}.foot .primary-btn{padding:13px 14px;font-size:.95rem}
.notes{margin:0;white-space:pre-wrap;font-size:.84rem;line-height:1.5;color:#334155;background:#f8fafc;border-radius:12px;padding:9px 10px}
.note{margin:0;background:#eff6ff;border:1px solid #dbeafe;color:#1e3a8a;border-radius:10px;padding:6px 8px;font-size:.72rem;line-height:1.35;font-weight:600}
.tools{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:.78rem;color:#64748b;font-weight:700}
.tool-actions{margin-left:auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:5px}
.quick-mark{flex:none;min-height:34px;width:7.25rem;border:1px solid #bfdbfe;background:#eff6ff;color:#1e40af;border-radius:999px;padding:5px 6px;font-weight:800;font-size:.76rem}
.clear-branch{min-height:34px;border:1px solid #fecaca;background:#fff;color:#b91c1c;border-radius:999px;padding:5px 8px;font-weight:800;font-size:.72rem;white-space:nowrap}.clear-branch:disabled{opacity:.6}
.search{width:100%;min-width:0;border:1px solid #dbe3ee;border-radius:12px;padding:9px 11px;font-size:16px;background:#fff}
.list{display:grid;grid-template-columns:minmax(0,1fr);gap:6px}.person{border:1px solid #e7edf5;border-radius:12px;padding:7px;display:grid;gap:5px}.person:not(.helper-person){grid-template-columns:minmax(0,1fr) 316px;align-items:center}.person.blank{border-color:#fcd34d;background:#fffbeb}
.name{min-width:0;overflow-wrap:anywhere;font-weight:600;font-size:.82rem;line-height:1.2}.name small{color:#b45309;font-weight:600}
.warn-tag{display:inline-block;margin-left:6px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:999px;padding:1px 7px;font-size:.7rem;font-weight:800;vertical-align:middle}
.seg{min-width:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.seg button{min-width:0;border:1px solid #e2e8f0;background:#fff;border-radius:9px;padding:6px 2px;font-size:.72rem;font-weight:800;color:#475569;display:flex;flex-direction:row;justify-content:center;align-items:center;gap:3px;white-space:nowrap}
.seg button.on{background:color-mix(in srgb,var(--c) 14%,white);border-color:var(--c);color:var(--c)}
.badge{justify-self:start;background:color-mix(in srgb,var(--c) 12%,white);color:var(--c);border-radius:999px;padding:3px 10px;font-size:.78rem;font-weight:800}
.helpers{border-top:1px dashed #cbd5e1;padding-top:11px;display:grid;gap:8px}.helper-head{color:#334155;font-size:.86rem}.helper-search{display:grid;gap:6px}.helper-search>input{width:100%;border:1px solid #dbe3ee;border-radius:12px;padding:9px 11px;font-size:16px}.helper-results{display:grid;gap:5px}.helper-results button{border:1px solid #dbeafe;background:#eff6ff;border-radius:11px;padding:8px 10px;display:grid;grid-template-columns:1fr auto;gap:2px 8px;text-align:left;color:#1e3a8a}.helper-results button b{font-size:.84rem}.helper-results button small{grid-row:2;color:#64748b}.helper-results button span{grid-column:2;grid-row:1/3;align-self:center;font-weight:800;font-size:.76rem}.helper-person{background:#fafafa}.helper-actions{display:flex;align-items:stretch;gap:7px}.helper-actions .seg{flex:1;grid-template-columns:repeat(2,minmax(0,1fr))}.remove-helper{border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:10px;padding:5px 9px;font-weight:800;font-size:.74rem}
.helper-pick{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;align-items:start;padding:8px;border:1px solid #e2e8f0;border-radius:13px;background:#f8fafc}
.helper-pick select{grid-column:1/-1;width:100%;min-width:0;min-height:40px;border:1px solid #dbe3ee;border-radius:10px;background:#fff;color:#334155;padding:8px 10px;font-size:16px}
.helper-checkboxes{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;max-height:170px;overflow-y:auto;border:1px solid #dbe3ee;border-radius:10px;padding:5px;background:#fff}
.helper-checkboxes label{display:flex;align-items:center;gap:7px;min-height:36px;border-radius:8px;padding:5px 7px;font-size:.76rem;font-weight:700;color:#334155;cursor:pointer}
.helper-checkboxes label:has(input:checked){background:#eff6ff;color:#1d4ed8}
.helper-checkboxes input{width:17px;height:17px;flex:none;accent-color:#2563eb}
.group{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;font-weight:900;font-size:.86rem;color:#334155}.group small{color:#64748b;font-weight:700}
.empty{margin:0;color:#64748b;font-size:.82rem;text-align:center}
.err{margin:0;color:#b91c1c;font-weight:700;font-size:.82rem}.warn{margin:0;color:#b45309;font-weight:700;font-size:.76rem}
.admin-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}.admin-row button{border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:9px;font-weight:800;color:#475569;font-size:.84rem}.admin-row .danger{color:#b91c1c;border-color:#fecaca;background:#fef2f2}
/* Phones: the name on its own line, then four equal buttons across the full width */
@media (max-width:540px){
  .person{padding:9px 10px;gap:8px}.person:not(.helper-person){grid-template-columns:minmax(0,1fr)}
  .name{font-size:.9rem;line-height:1.3}
  .seg{gap:6px}.seg button{min-height:38px}
}
/* Narrow phones: icon above its label so "Có phép" still fits */
@media (max-width:385px){.person:not(.helper-person) .seg button{flex-direction:column;gap:1px}}
</style>
