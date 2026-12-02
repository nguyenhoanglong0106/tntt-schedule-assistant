<script setup lang="ts">
import { computed, ref } from 'vue'
import { isNetworkError } from '@/services/attendanceOutbox'
import { saveEventMarks } from '@/services/eventService'
import type { AttendanceStatus, Branch, ClassGroup, EventMark, Member, OrgEvent } from '@/types'
import { weekdayLabel } from '@/utils/date'
import { ABSENCE_LIMIT, EVENT_KIND, monthMisses } from '@/utils/eventReport'
import { STATUS_META } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { textOn } from '@/utils/roles'
// canMark: Ban điều hành marks every branch, a branch leader helps with their own. canManage: edit/delete the event (Ban điều hành only)
const props=defineProps<{event:OrgEvent;events:OrgEvent[];marks:EventMark[];branches:Branch[];members:Member[];classes:ClassGroup[];canMark:(branchId:string)=>boolean;canManage:boolean;startBranch?:string|null}>()
const emit=defineEmits<{close:[];saved:[];edit:[];remove:[]}>()
const STATUSES:AttendanceStatus[]=['PRESENT','LATE','EXCUSED','ABSENT']
const own=props.marks.filter(m=>m.eventId===props.event.id)
const wasMarked=own.length>0
type Row={memberId:string;name:string;branchId:string;group:string;status:AttendanceStatus|null}
// Every active member of every branch, plus anyone already marked who has since left (kept so the record stays visible).
// A branch never marked starts all "Có mặt" (when I may mark it) so only absentees need a tap; someone added to a marked branch later starts blank.
const className=(id?:string|null)=>id?props.classes.find(c=>c.id===id)?.name??'':''
const list:Row[]=[]
for(const b of props.branches){
  const startBlank=own.some(m=>m.branchId===b.id)||!props.canMark(b.id)
  for(const m of props.members.filter(x=>x.active&&x.branchId===b.id)){
    const prev=own.find(x=>x.memberId===m.id)
    // Marked under another branch (moved since): stays with the branch it was marked in
    if(prev&&prev.branchId!==b.id)continue
    list.push({memberId:m.id,name:m.fullName,branchId:b.id,group:className(m.classId),status:prev?.status??(startBlank?null:'PRESENT')})
  }
  for(const m of own.filter(x=>x.branchId===b.id&&!list.some(r=>r.memberId===x.memberId)))list.push({memberId:m.memberId,name:m.memberName,branchId:b.id,group:'',status:m.status})
}
const rows=ref(list)
const anyMarkable=props.branches.some(b=>props.canMark(b.id))
const active=ref(props.startBranch&&props.branches.some(b=>b.id===props.startBranch)?props.startBranch:(props.branches[0]?.id??''))
const branch=computed(()=>props.branches.find(b=>b.id===active.value))
const q=ref('')
const inBranch=computed(()=>rows.value.filter(r=>r.branchId===active.value))
const groups=computed(()=>{
  const needle=normalizeVi(q.value.trim())
  const out:{name:string;rows:Row[]}[]=[]
  for(const r of inBranch.value){
    if(needle&&!normalizeVi(r.name).includes(needle))continue
    let g=out.find(x=>x.name===r.group);if(!g)out.push(g={name:r.group,rows:[]})
    g.rows.push(r)
  }
  return out.sort((a,b)=>(a.name?1:0)-(b.name?1:0)||a.name.localeCompare(b.name,'vi'))
})
const count=(branchId:string)=>{const r=rows.value.filter(x=>x.branchId===branchId);return{came:r.filter(x=>x.status==='PRESENT'||x.status==='LATE').length,total:r.length,blank:r.filter(x=>!x.status).length}}
const blank=computed(()=>rows.value.filter(r=>!r.status&&props.canMark(r.branchId)).length)
function allPresent(list:Row[]){list.forEach(r=>r.status='PRESENT')}
const busy=ref(false);const error=ref('')
async function save(){
  busy.value=true;error.value=''
  try{
    await saveEventMarks(props.event.id,rows.value.filter(r=>r.status&&props.canMark(r.branchId)).map(r=>({memberId:r.memberId,memberName:r.name,branchId:r.branchId,status:r.status!})))
    emit('saved')
  }catch(e:any){error.value=isNetworkError(e)?'Không có mạng. Kết nối lại rồi bấm lưu lần nữa (điểm danh vẫn còn trên màn hình).':(e?.message??'Không lưu được điểm danh')}
  finally{busy.value=false}
}
const kind=EVENT_KIND[props.event.kind]
const month=Number(props.event.date.slice(5,7))
// Công tác missed this month, counting this one as currently chosen; flagged once it reaches the limit
const misses=(r:Row)=>monthMisses(props.event,r.memberId,r.status,props.events,props.marks)
const dateLabel=`${weekdayLabel(props.event.date)} ${props.event.date.slice(8,10)}/${props.event.date.slice(5,7)}/${props.event.date.slice(0,4)}`
</script>
<template><Teleport to="body"><div class="overlay sheet-overlay" @click.self="emit('close')"><section class="sheet">
<div class="head"><div><strong>{{kind.icon}} {{event.title}}</strong><div class="sub"><span class="kind" :style="{'--c':kind.color}">{{kind.label}}</span> {{dateLabel}}</div></div><button class="x" @click="emit('close')">✕</button></div>
<div class="tabs"><button v-for="b in branches" :key="b.id" :class="{on:active===b.id}" :style="{'--c':b.colorHex,'--t':textOn(b.colorHex)}" @click="active=b.id;q=''"><b>{{b.name}}</b><small v-if="count(b.id).total&&count(b.id).blank===count(b.id).total">chưa ĐD</small><small v-else>{{count(b.id).came}}/{{count(b.id).total}}<template v-if="count(b.id).blank"> · {{count(b.id).blank}}?</template></small></button></div>
<div class="body">
<p v-if="event.notes" class="notes">{{event.notes}}</p>
<p v-if="canManage" class="note">ℹ️ Chọn từng ngành ở trên. Mọi người mặc định <b>Có mặt</b>, chỉ cần bấm người trễ hoặc vắng. Bấm <b>Lưu</b> một lần là lưu cả {{branches.length}} ngành.</p>
<p v-else-if="anyMarkable" class="note">ℹ️ Bạn điểm danh giúp được <b>ngành của mình</b>, các ngành khác chỉ xem. Mọi người mặc định <b>Có mặt</b>, chỉ cần bấm người trễ hoặc vắng.</p>
<div class="tools"><span>Ngành <b :style="{color:branch?.colorHex}">{{branch?.name}}</b> · {{inBranch.length}} người</span><button v-if="canMark(active)&&inBranch.length" @click="allPresent(inBranch)">✅ Cả ngành có mặt</button></div>
<input v-if="inBranch.length>10" v-model="q" class="search" type="search" placeholder="🔍 Tìm tên…"/>
<p v-if="!inBranch.length" class="empty">Ngành này chưa có thành viên. Thêm ở mục 👥 Thành viên.</p>
<div class="list">
  <template v-for="g in groups" :key="g.name">
    <div v-if="g.name" class="group"><span>👥 {{g.name}} <small>({{g.rows.length}})</small></span><button v-if="canMark(active)" @click="allPresent(g.rows)">Cả nhóm có mặt</button></div>
    <div v-for="r in g.rows" :key="r.memberId" class="person" :class="{blank:!r.status&&canMark(r.branchId)}">
      <div class="name">{{r.name}}<small v-if="!r.status"> · chưa điểm danh</small><span v-if="misses(r)>=ABSENCE_LIMIT" class="warn-tag">⚠️ Nghỉ {{misses(r)}} buổi công tác tháng {{month}}</span></div>
      <div v-if="canMark(r.branchId)" class="seg"><button v-for="st in STATUSES" :key="st" :class="{on:r.status===st}" :style="{'--c':STATUS_META[st].color}" @click="r.status=st">{{STATUS_META[st].icon}}<span>{{STATUS_META[st].short}}</span></button></div>
      <div v-else-if="r.status" class="badge" :style="{'--c':STATUS_META[r.status].color}">{{STATUS_META[r.status].icon}} {{STATUS_META[r.status].label}}</div>
    </div>
  </template>
  <p v-if="q&&!groups.length" class="empty">Không tìm thấy "{{q}}".</p>
</div>
</div>
<div v-if="anyMarkable||canManage" class="foot"><p v-if="error" class="err">{{error}}</p>
<p v-if="blank" class="warn">Còn {{blank}} người chưa chọn (thành viên mới thêm sau lần lưu trước). Người chưa chọn sẽ không được lưu.</p>
<button v-if="anyMarkable" class="primary-btn" :disabled="busy" @click="save">{{busy?'Đang lưu…':wasMarked?'💾 Cập nhật điểm danh':'💾 Lưu điểm danh'}}</button>
<div v-if="canManage" class="admin-row"><button @click="emit('edit')">✏️ Sửa buổi</button><button class="danger" @click="emit('remove')">🗑 Xoá buổi</button></div></div>
</section></div></Teleport></template>
<style scoped>
.sheet{width:100%;max-width:560px;max-height:100%;background:#fff;border-radius:22px 22px 0 0;display:flex;flex-direction:column;overflow:hidden}
.head{flex:none;padding:14px 14px 0;display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.head strong{overflow-wrap:anywhere}.sub{font-size:.8rem;color:#64748b;margin-top:4px;font-weight:700}.x{border:0;background:#f1f5f9;width:34px;height:34px;border-radius:50%;flex:none}
.kind{display:inline-block;background:color-mix(in srgb,var(--c) 12%,white);color:var(--c);border-radius:999px;padding:1px 8px;font-weight:900;font-size:.72rem;margin-right:4px}
.tabs{flex:none;display:flex;gap:6px;overflow-x:auto;padding:10px 14px 2px;scrollbar-width:none}.tabs::-webkit-scrollbar{display:none}
.tabs button{flex:none;border:1.5px solid color-mix(in srgb,var(--c) 45%,white);background:#fff;border-radius:12px;padding:6px 11px;display:grid;justify-items:center;gap:1px;color:#334155;min-width:64px}
.tabs button b{font-size:.84rem}.tabs button small{font-size:.7rem;font-weight:800;color:#64748b}
.tabs button.on{background:var(--c);border-color:var(--c);color:var(--t)}.tabs button.on small{color:var(--t);opacity:.9}
/* Only the middle scrolls; the save button stays pinned to the bottom */
.body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:11px 14px;display:grid;gap:10px;align-content:start}
.foot{flex:none;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #eef2f7;display:grid;gap:8px}.foot .primary-btn{padding:13px 14px;font-size:.95rem}
.notes{margin:0;white-space:pre-wrap;font-size:.84rem;line-height:1.5;color:#334155;background:#f8fafc;border-radius:12px;padding:9px 10px}
.note{margin:0;background:#eff6ff;border:1px solid #dbeafe;color:#1e3a8a;border-radius:12px;padding:8px 10px;font-size:.76rem;line-height:1.45;font-weight:600}
.tools{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:.8rem;color:#64748b;font-weight:700}.tools button{flex:none;border:1px solid #bbf7d0;background:#f0fdf4;color:#15803d;border-radius:999px;padding:6px 10px;font-weight:800;font-size:.76rem}
.search{width:100%;min-width:0;border:1px solid #dbe3ee;border-radius:12px;padding:9px 11px;font-size:16px;background:#fff}
.list{display:grid;gap:8px}.person{border:1px solid #e7edf5;border-radius:14px;padding:9px;display:grid;gap:7px}.person.blank{border-color:#fcd34d;background:#fffbeb}
.name{font-weight:800;font-size:.92rem}.name small{color:#b45309;font-weight:700}
.warn-tag{display:inline-block;margin-left:6px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:999px;padding:1px 7px;font-size:.7rem;font-weight:800;vertical-align:middle}
.seg{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}
.seg button{border:1px solid #e2e8f0;background:#fff;border-radius:10px;padding:7px 2px;font-size:.74rem;font-weight:800;color:#475569;display:flex;flex-direction:column;align-items:center;gap:1px}
.seg button.on{background:color-mix(in srgb,var(--c) 14%,white);border-color:var(--c);color:var(--c)}
.badge{justify-self:start;background:color-mix(in srgb,var(--c) 12%,white);color:var(--c);border-radius:999px;padding:3px 10px;font-size:.78rem;font-weight:800}
.group{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;font-weight:900;font-size:.86rem;color:#334155}.group small{color:#64748b;font-weight:700}.group button{flex:none;border:1px solid #bbf7d0;background:#f0fdf4;color:#15803d;border-radius:999px;padding:4px 9px;font-weight:800;font-size:.72rem}
.empty{margin:0;color:#64748b;font-size:.82rem;text-align:center}
.err{margin:0;color:#b91c1c;font-weight:700;font-size:.82rem}.warn{margin:0;color:#b45309;font-weight:700;font-size:.76rem}
.admin-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}.admin-row button{border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:9px;font-weight:800;color:#475569;font-size:.84rem}.admin-row .danger{color:#b91c1c;border-color:#fecaca;background:#fef2f2}
</style>
