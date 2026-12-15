<script setup lang="ts">
import { computed, ref } from 'vue'
import { isNetworkError } from '@/services/attendanceOutbox'
import { importSchoolYear } from '@/services/dataService'
import type { AppData } from '@/types'
import { todayISO } from '@/utils/date'
import { matchRoster, missingFrom, parseRoster, type RosterRow } from '@/utils/memberImport'
import { readXlsx } from '@/utils/readXlsx'
import { allMembers, liveYear, schoolYearLabel, schoolYearOf } from '@/utils/schoolYear'
// Ban điều hành uploads the list of a school year: the app pairs the names, shows what will change, then saves it all at once
const props=defineProps<{data:AppData}>()
const emit=defineEmits<{close:[];saved:[message:string]}>()
const today=todayISO();const thisYear=schoolYearOf(today)
// The coming year's list is usually ready in the summer, before 01/09
const summer=Number(today.slice(5,7))>=6&&Number(today.slice(5,7))<=8
const years=[thisYear,...(summer?[thisYear+1]:[])].filter(y=>y>=liveYear(props.data,today))
const year=ref(years[years.length-1]??thisYear)
const rows=ref<RosterRow[]|null>(null);const fileName=ref('');const busy=ref(false);const error=ref('')
const leaving=ref<string[]>([])
const people=allMembers(props.data);const byId=new Map(people.map(m=>[m.id,m]))
const className=(id?:string|null)=>props.data.classes.find(c=>c.id===id)?.name??''
const classOf=(id:string)=>{const m=byId.get(id);return m?.active?className(m.classId)||'chưa xếp lớp':'đã nghỉ'}
const branchName=(id:string|null)=>props.data.branches.find(b=>b.id===id)?.name??''
const target=(r:RosterRow)=>r.className??`${branchName(r.branchId)} (chưa xếp lớp)`
async function pick(e:Event){
  const input=e.target as HTMLInputElement;const file=input.files?.[0];input.value='';if(!file)return
  busy.value=true;error.value='';rows.value=null;leaving.value=[]
  try{
    const lines=parseRoster(await readXlsx(file),props.data.branches,props.data.classes)
    if(!lines.length)throw new Error('Không thấy danh sách trong file. File cần có dòng tiêu đề với cột “Họ và tên” và cột “Lớp”. Bạn có thể tải file mẫu bên dưới.')
    fileName.value=file.name;rows.value=matchRoster(lines,props.data)
  }catch(e:any){error.value=e?.message??'Không đọc được file'}
  finally{busy.value=false}
}
/** What the line does: no branch means it cannot be saved */
type Kind='new'|'moved'|'same'|'skip'
function kindOf(r:RosterRow):Kind{
  if(r.match==='skip'||!r.branchId)return 'skip'
  if(r.match==='new')return 'new'
  const m=byId.get(r.match)!
  return m.active&&m.branchId===r.branchId&&(className(m.classId)||null)===r.className?'same':'moved'
}
const of=(k:Kind)=>rows.value?.filter(r=>!r.review&&kindOf(r)===k)??[]
const review=computed(()=>rows.value?.filter(r=>r.review)??[])
const sections=computed(()=>[{id:'moved',title:'🔄 Đổi lớp',rows:of('moved')},{id:'new',title:'🆕 Người mới',rows:of('new')},{id:'same',title:'✔️ Giữ lớp cũ',rows:of('same')}].filter(s=>s.rows.length))
const count=(k:Kind)=>rows.value?.filter(r=>kindOf(r)===k).length??0
const missing=computed(()=>rows.value?missingFrom(rows.value,props.data):[])
const leave=computed(()=>leaving.value.filter(id=>missing.value.some(m=>m.id===id)))
const newClasses=computed(()=>[...new Set((rows.value??[]).filter(r=>kindOf(r)!=='skip'&&r.className&&!props.data.classes.some(c=>c.branchId===r.branchId&&c.name===r.className)).map(r=>r.className!))].sort((a,b)=>a.localeCompare(b,'vi')))
// One person cannot stand for two lines
const taken=(r:RosterRow)=>new Set(rows.value!.filter(x=>x!==r).map(x=>x.match))
const choices=(r:RosterRow)=>{const t=taken(r);return people.filter(m=>!t.has(m.id)).sort((a,b)=>a.fullName.localeCompare(b.fullName,'vi'))}
const total=computed(()=>count('new')+count('moved')+count('same'))
async function save(){
  if(!rows.value||!total.value)return
  busy.value=true;error.value=''
  try{
    await importSchoolYear(year.value,rows.value.filter(r=>kindOf(r)!=='skip').map(r=>({id:r.match==='new'?null:r.match,fullName:r.name,branchId:r.branchId!,className:r.className})),leave.value)
    emit('saved',`Đã lưu danh sách năm học ${schoolYearLabel(year.value)}: ${total.value} người, ${count('moved')} đổi lớp, ${count('new')} mới${leave.value.length?`, ${leave.value.length} nghỉ`:''}.`)
  }catch(e:any){error.value=isNetworkError(e)?'Không có mạng, chưa lưu được.':(e?.message??'Không lưu được')}
  finally{busy.value=false}
}
/** The people and classes of today, ready to edit and upload again */
async function template(){
  const {default:writeXlsxFile}=await import('write-excel-file/browser')
  const head=['STT','Họ và tên','Ngành','Lớp'].map(value=>({value,fontWeight:'bold' as const,backgroundColor:'#DBEAFE'}))
  const order=new Map(props.data.branches.map((b,i)=>[b.id,i]))
  const list=[...props.data.members].sort((a,b)=>(order.get(a.branchId)??9)-(order.get(b.branchId)??9)||className(a.classId).localeCompare(className(b.classId),'vi')||a.fullName.localeCompare(b.fullName,'vi'))
  await writeXlsxFile([head,...list.map((m,i)=>[{value:i+1,type:Number},{value:m.fullName},{value:branchName(m.branchId)},{value:className(m.classId)}])],{columns:[{width:6},{width:34},{width:14},{width:18}]}).toFile(`Danh-sach-lop_${schoolYearLabel(year.value).replace('–','-')}.xlsx`)
}
</script>
<template><Teleport to="body"><div class="overlay sheet-overlay" @click.self="!rows&&emit('close')"><section class="sheet">
<div class="head"><div><strong>📥 Danh sách năm học {{schoolYearLabel(year)}}</strong><small v-if="fileName">{{fileName}}</small></div><button class="x" @click="emit('close')">✕</button></div>
<div class="body">
  <template v-if="!rows">
    <div v-if="years.length>1" class="years"><button v-for="y in years" :key="y" :class="{on:year===y}" @click="year=y">{{schoolYearLabel(y)}}</button></div>
    <p class="note">Chọn file Excel có cột <b>Họ và tên</b> và cột <b>Lớp</b>. App dò tên để nối với người cũ, rồi cho bạn xem trước khi lưu. Công tác và điểm danh các năm trước vẫn giữ nguyên.</p>
    <label class="primary-btn file" :class="{off:busy}"><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" :disabled="busy" @change="pick"/>{{busy?'Đang đọc file…':'📄 Chọn file Excel'}}</label>
    <button class="link" @click="template">⬇️ Tải danh sách hiện tại làm file mẫu</button>
  </template>
  <template v-else>
    <div class="sum"><span><b>{{total}}</b> người</span><span><b>{{count('moved')}}</b> đổi lớp</span><span><b>{{count('new')}}</b> mới</span><span><b>{{count('same')}}</b> giữ lớp</span></div>
    <section v-if="review.length" class="box warn"><h3>⚠️ Cần bạn xem lại ({{review.length}})</h3>
      <div v-for="r in review" :key="r.where" class="line col"><div><strong>{{r.name}}</strong><small>{{r.where}} · {{r.review}}<template v-if="r.branchId"> · vào {{target(r)}}</template></small></div>
        <select v-if="r.branchId" v-model="r.match" :aria-label="`Nối ${r.name} với`"><option value="new">🆕 Người mới</option><option value="skip">Bỏ qua dòng này</option><option v-for="m in choices(r)" :key="m.id" :value="m.id">{{m.fullName}} ({{classOf(m.id)}})</option></select>
        <em v-else>Dòng này sẽ không được lưu. Sửa cột Lớp trong file rồi tải lại.</em></div>
    </section>
    <details v-for="s in sections" :key="s.id" class="box" :open="s.id!=='same'"><summary>{{s.title}} ({{s.rows.length}})</summary>
      <div v-for="r in s.rows" :key="r.where" class="line"><strong>{{r.name}}</strong><small><template v-if="s.id==='moved'">{{classOf(r.match)}} → </template><b>{{target(r)}}</b></small></div>
    </details>
    <section v-if="missing.length" class="box"><h3>Không có trong file ({{missing.length}})</h3><p class="note">Tích vào người đã nghỉ. Ai không tích thì giữ lớp cũ.</p>
      <label v-for="m in missing" :key="m.id" class="line pick"><input v-model="leaving" type="checkbox" :value="m.id"/><strong>{{m.fullName}}</strong><small>{{className(m.classId)||'Chưa xếp lớp'}}</small></label>
    </section>
    <p v-if="newClasses.length" class="note">Lớp mới sẽ được tạo: <b>{{newClasses.join(', ')}}</b></p>
  </template>
  <p v-if="error" class="err">{{error}}</p>
</div>
<div v-if="rows" class="foot"><button class="secondary-btn" :disabled="busy" @click="rows=null;fileName='';error=''">Chọn file khác</button><button class="primary-btn" :disabled="busy||!total" @click="save">{{busy?'Đang lưu…':`💾 Lưu ${total} người`}}</button></div>
</section></div></Teleport></template>
<style scoped>
.sheet{width:100%;max-width:560px;max-height:100%;background:#fff;border-radius:22px 22px 0 0;display:flex;flex-direction:column;overflow:hidden}
.head{flex:none;padding:14px;display:flex;justify-content:space-between;align-items:center;gap:10px}.head>div{min-width:0;display:grid}.head small{color:#64748b;font-size:.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.x{flex:none;border:0;background:#f1f5f9;width:34px;height:34px;border-radius:50%}
.body{flex:1;min-height:0;overflow-y:auto;padding:0 14px 14px;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-content:start}
.foot{flex:none;display:grid;grid-template-columns:auto 1fr;gap:8px;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #eef2f7}.foot button{padding:13px}
.note{margin:0;font-size:.82rem;line-height:1.5;color:#475569}.err{margin:0;color:#b91c1c;font-size:.84rem;font-weight:700}
.file{display:block;text-align:center;padding:14px;cursor:pointer}.file.off{opacity:.6}.file input{position:absolute;width:1px;height:1px;opacity:0}
.link{border:0;background:none;color:#1d4ed8;font-weight:800;font-size:.84rem;padding:8px}
.years{display:grid;grid-auto-flow:column;gap:6px}.years button{border:1px solid #e2e8f0;background:#fff;border-radius:11px;padding:10px;font-weight:800}.years .on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
.sum{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}.sum span{display:grid;text-align:center;background:#f1f5f9;border-radius:12px;padding:8px 2px;font-size:.7rem;font-weight:700;color:#475569}.sum b{font-size:1.1rem;color:#0f172a}
.box{border:1px solid #e2e8f0;border-radius:14px;padding:10px 12px;min-width:0}.box h3,.box summary{margin:0;font-size:.86rem;font-weight:900;cursor:default}.box summary{cursor:pointer}.box.warn{border-color:#fdba74;background:#fff7ed}
.line{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:8px 0;border-top:1px solid #eef2f7;font-size:.84rem}.box h3+.line{border-top:0}.line strong{min-width:0}.line small{color:#64748b;font-size:.76rem;text-align:right}.line small b{color:#0f172a}
.line.col{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;border-color:#fed7aa}.line.col div{display:grid}.line.col small{text-align:left;color:#9a3412}.line.col em{font-size:.76rem;color:#9a3412}
.line select{width:100%;border:1px solid #fdba74;border-radius:10px;padding:9px;font-size:16px;background:#fff;min-width:0}
.line.pick{align-items:center;cursor:pointer}.line.pick strong{flex:1}.line.pick input{width:20px;height:20px;flex:none}
</style>
