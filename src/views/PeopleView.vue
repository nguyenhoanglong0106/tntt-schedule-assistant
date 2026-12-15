<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import BranchBadge from '@/components/BranchBadge.vue'
import ImportYearSheet from '@/components/ImportYearSheet.vue'
import MemberEditor from '@/components/MemberEditor.vue'
import { useApp } from '@/composables/useApp'
import { createClass, createMember, deactivateClass, deactivateMember, restoreMember, updateMember, type MemberDetails } from '@/services/dataService'
import type { Member } from '@/types'
import { endOfWeek, startOfWeek, todayISO } from '@/utils/date'
import { computeScores } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { allClasses, allMembers, firstYear, liveYear, membersInYear, schoolYearLabel, schoolYearOf, schoolYearRange } from '@/utils/schoolYear'
const {state,refresh,readOnly,isSuper}=useApp();const router=useRouter();const selectedBranch=ref('');const name=ref('');const classId=ref('');const className=ref('');const showAddMember=ref(false);const showAddClass=ref(false)
onMounted(async()=>{await refresh();selectedBranch.value=state.profile?.branchId??state.data?.branches[0]?.id??''})
const canChooseBranch=computed(()=>state.profile?.role==='SUPER_ADMIN')
// ── Năm học: the page opens on the current year; earlier years can be looked at but not changed ──
const today=todayISO()
const lastYear=computed(()=>state.data?liveYear(state.data,today):schoolYearOf(today))
const minYear=computed(()=>state.data?firstYear(state.data,today):lastYear.value)
const pickedYear=ref<number|null>(null)
const year=computed({get:()=>pickedYear.value??lastYear.value,set:y=>pickedYear.value=y===lastYear.value?null:y})
const isPast=computed(()=>year.value<lastYear.value)
const canEdit=computed(()=>!readOnly.value&&!isPast.value)
const inBranch=computed(()=>state.data?membersInYear(state.data,year.value,today).filter(m=>m.branchId===selectedBranch.value).sort((a,b)=>a.fullName.localeCompare(b.fullName,'vi')):[])
const members=computed(()=>inBranch.value.filter(m=>m.active))
const left=computed(()=>inBranch.value.filter(m=>!m.active))
const classLabel=(id?:string|null)=>(state.data&&id?allClasses(state.data).find(c=>c.id===id)?.name:'')||'Chưa xếp lớp'
const scoresOf=(y:number)=>new Map(state.data?computeScores(state.data,{...schoolYearRange(y),today}).map(s=>[s.member.id,s]):[])
const scores=computed(()=>scoresOf(year.value))
type Scores=ReturnType<typeof scoresOf>
const work=(list:Scores,id:string)=>{const s=list.get(id);return s?.sessions.length?`${s.present+s.late+s.substitutes} buổi · ${s.points} điểm`:''}
/** The years this person was in, newest first, for the edit sheet */
const history=computed(()=>{
  if(!state.data||!editing.value)return []
  const out=[]
  for(let y=lastYear.value;y>=minYear.value;y--){
    const m=membersInYear(state.data,y,today).find(x=>x.id===editing.value!.id)
    if(m)out.push({year:schoolYearLabel(y),group:classLabel(m.classId),note:work(scoresOf(y),m.id)||'Chưa có buổi nào'})
  }
  return out
})
// Before the yearly table exists on the server there is nothing to import into
const hasYears=computed(()=>!!state.data?.enrollments?.length)
/** A new school year has begun and nobody has been given a class for it yet */
const needsList=computed(()=>isSuper.value&&hasYears.value&&!state.data!.enrollments!.some(e=>e.year===lastYear.value))
const importing=ref(false);const notice=ref('')
async function onImported(message:string){importing.value=false;pickedYear.value=null;notice.value=message;await refresh()}
async function restore(m:Member){try{await restoreMember(m.id,classes.value.some(c=>c.id===m.classId)?m.classId:null);await refresh()}catch(e:any){alert(e?.message??'Không lưu được')}}
const classes=computed(()=>{
  if(!state.data)return []
  if(!isPast.value)return state.data.classes.filter(c=>c.branchId===selectedBranch.value)
  const used=new Set(inBranch.value.map(m=>m.classId))
  return allClasses(state.data).filter(c=>used.has(c.id)).sort((a,b)=>a.name.localeCompare(b.name,'vi'))
})
async function addMember(){
  const fullName=name.value.trim().replace(/\s+/g,' ');if(!fullName||!state.data)return
  // Someone who left and comes back must be the same person, or their earlier years would stay behind
  const old=allMembers(state.data).find(m=>!m.active&&m.branchId===selectedBranch.value&&normalizeVi(m.fullName)===normalizeVi(fullName))
  try{
    if(old&&confirm(`${old.fullName} đã có trong danh sách trước đây (đã nghỉ). Bấm OK để cho vào lại và giữ công tác, điểm danh cũ. Bấm Hủy nếu đây là người khác trùng tên.`))await restoreMember(old.id,classId.value||null)
    else await createMember(selectedBranch.value,classId.value||null,fullName)
  }catch(e:any){alert(e?.message??'Không lưu được');return}
  name.value='';showAddMember.value=false;await refresh()
}
async function addClass(){if(!className.value.trim())return;await createClass(selectedBranch.value,className.value.trim());className.value='';showAddClass.value=false;await refresh()}
function hasCurrentWeekSchedule(memberId:string):boolean{
  if(!state.data)return false
  const s=startOfWeek(todayISO());const e=endOfWeek(todayISO())
  return state.data.schedules.some(sc=>sc.date>=s&&sc.date<=e&&sc.assignees.some(a=>a.memberId===memberId))
}
async function remove(id:string){
  if(hasCurrentWeekSchedule(id)){alert('Thành viên này đang có lịch trong tuần này. Vui lòng xóa lịch của họ trước, rồi mới xóa được thành viên.');return}
  if(confirm(`Cho ${allMembers(state.data!).find(m=>m.id===id)?.fullName??'người này'} nghỉ? Công tác và điểm danh cũ vẫn được giữ.`)){await deactivateMember(id);await refresh()}
}
const editing=ref<Member|null>(null)
async function saveMember(m:MemberDetails){if(!editing.value)return;try{await updateMember(editing.value.id,m);editing.value=null;await refresh()}catch(e:any){alert(e?.message??'Không lưu được')}}
async function removeClass(id:string){
  const count=state.data?.members.filter(m=>m.classId===id&&m.active).length??0
  if(count>0){alert(`Lớp này còn ${count} thành viên. Hãy chuyển các thành viên ra khỏi lớp (chọn "Không chọn lớp") trước khi xóa.`);return}
  if(confirm('Xóa lớp này?')){await deactivateClass(id);await refresh()}
}
</script>
<template><div class="page" v-if="state.data&&state.profile"><div class="page-head"><button class="icon-btn" @click="router.back()">‹</button><div style="flex:1"><div class="eyebrow">DANH MỤC</div><h1>Thành viên & lớp</h1></div></div>
<div class="year-nav"><button :disabled="year<=minYear" aria-label="Năm học trước" @click="year--">‹</button><strong>Năm học {{schoolYearLabel(year)}}</strong><button :disabled="year>=lastYear" aria-label="Năm học sau" @click="year++">›</button></div>
<p v-if="isPast" class="past">🔒 Năm học cũ, chỉ xem. <button @click="year=lastYear">Về năm hiện tại</button></p>
<p v-if="needsList" class="past">📅 Năm học mới đã bắt đầu, mọi người đang giữ lớp của năm trước.</p>
<button v-if="isSuper&&hasYears&&!isPast" class="import-btn" @click="importing=true"><span>📥 Tải danh sách Excel <small>(xếp lớp cho cả năm học)</small></span><b>›</b></button>
<p v-if="notice&&!isPast" class="done" role="status">✅ {{notice}}</p>
<select v-if="canChooseBranch" class="filters" v-model="selectedBranch" @change="classId=''"><option v-for="b in state.data.branches" :key="b.id" :value="b.id">{{b.name}}</option></select><BranchBadge :branch="state.data.branches.find(b=>b.id===selectedBranch)"/>
<div class="row-head"><h2>Thành viên <small>{{members.length}}</small></h2><button v-if="canEdit" class="icon-btn small" @click="showAddMember=!showAddMember">{{showAddMember?'✕':'＋'}}</button></div>
<section v-if="showAddMember&&canEdit" class="surface form"><input v-model="name" placeholder="Họ tên"><select v-model="classId"><option value="">Không chọn lớp</option><option v-for="c in classes" :key="c.id" :value="c.id">{{c.name}}</option></select><button class="primary-btn" @click="addMember">＋ Thêm</button></section>
<div class="stack people" v-if="members.length"><div class="surface row member" :class="{ro:!canEdit}" v-for="m in members" :key="m.id" @click="canEdit&&(editing=m)"><div><strong>{{m.fullName}}</strong><div class="subtle">{{classLabel(m.classId)}}<template v-if="!readOnly&&work(scores,m.id)"> · {{work(scores,m.id)}}</template></div></div><button v-if="canEdit" class="remove" @click.stop="remove(m.id)">Nghỉ</button></div></div>
<p v-else class="subtle empty-hint">Chưa có thành viên nào.</p>
<p v-if="members.length&&canEdit" class="subtle tip">💡 Bấm vào tên để sửa họ tên, đổi lớp hoặc xem các năm trước.</p>
<details v-if="left.length" class="left"><summary>Đã nghỉ ({{left.length}})</summary><div v-for="m in left" :key="m.id"><span><strong>{{m.fullName}}</strong><small>{{classLabel(m.classId)}}<template v-if="!readOnly&&work(scores,m.id)"> · {{work(scores,m.id)}}</template></small></span><button v-if="canEdit" @click="restore(m)">Cho vào lại</button></div></details>
<div class="row-head"><h2>Lớp</h2><button v-if="canEdit" class="icon-btn small" @click="showAddClass=!showAddClass">{{showAddClass?'✕':'＋'}}</button></div>
<section v-if="showAddClass&&canEdit" class="surface form"><input v-model="className" placeholder="Tên lớp"><button class="secondary-btn" @click="addClass">＋ Thêm lớp</button></section>
<div class="class-list" v-if="classes.length"><span v-for="c in classes" :key="c.id">👥 {{c.name}} <button v-if="canEdit" class="chip-remove" @click="removeClass(c.id)">✕</button></span></div>
<p v-else class="subtle empty-hint">Chưa có lớp nào.</p>
<MemberEditor v-if="editing" :member="editing" :classes="classes" :history="readOnly?[]:history" @cancel="editing=null" @save="saveMember"/>
<ImportYearSheet v-if="importing" :data="state.data" @close="importing=false" @saved="onImported"/>
</div></template>
<style scoped>
.year-nav{display:grid;grid-template-columns:44px 1fr 44px;align-items:center;text-align:center;gap:6px;margin-bottom:10px}.year-nav button{height:40px;border:1px solid #e2e8f0;background:#fff;border-radius:11px;font-weight:900;color:#475569}.year-nav button:disabled{opacity:.35}
.past,.done{margin:0 0 10px;border-radius:12px;padding:10px 12px;font-size:.82rem;font-weight:700}.past{background:#fff7ed;border:1px solid #fed7aa;color:#9a3412}.past button{border:0;background:none;color:#1d4ed8;font-weight:800;padding:0;text-decoration:underline}.done{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534}
.import-btn{width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;border:1px solid #c7d2fe;background:#eef2ff;color:#3730a3;border-radius:14px;padding:11px 14px;font-weight:900;margin-bottom:10px;text-align:left}.import-btn small{display:block;font-weight:600}
.row-head h2 small{color:#64748b;font-size:.8rem}
.left{margin-top:10px;border:1px solid #e2e8f0;background:#fff;border-radius:14px;padding:10px 12px;font-size:.84rem}.left summary{font-weight:800;color:#475569;cursor:pointer}.left>div{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid #eef2f7}.left>div:first-of-type{margin-top:8px}.left span{display:grid;min-width:0}.left small{color:#64748b}.left button{flex:none;border:0;background:#eff6ff;color:#1d4ed8;border-radius:9px;padding:7px 9px;font-weight:700}
.member{cursor:pointer}.member.ro{cursor:default}.tip{font-size:.78rem;margin:8px 0 0}.filters{display:block;width:100%;border:1px solid #e2e8f0;background:#fff;border-radius:12px;padding:10px 11px;font-weight:800;margin-bottom:10px}.row-head{display:flex;align-items:center;justify-content:space-between;margin:20px 0 8px}.row-head h2{margin:0}.icon-btn.small{width:32px;height:32px;box-shadow:none;border:1px solid #e2e8f0}.form{display:grid;grid-template-columns:1fr;gap:8px;margin-bottom:10px}.form input,.form select{border:1px solid #dbe3ee;border-radius:11px;padding:10px}.people{display:grid;gap:8px}.remove{border:0;background:#fef2f2;color:#b91c1c;border-radius:9px;padding:7px 9px}.class-list{display:flex;gap:7px;flex-wrap:wrap}.class-list span{display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px solid #e2e8f0;border-radius:999px;padding:8px 10px;font-size:.8rem;font-weight:700}.chip-remove{border:0;background:#fef2f2;color:#b91c1c;border-radius:999px;width:18px;height:18px;font-size:.7rem;line-height:1;padding:0}.empty-hint{margin:4px 0}</style>
