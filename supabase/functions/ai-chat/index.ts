import { corsHeaders, json } from '../_shared/cors.ts'
import { userClient } from '../_shared/clients.ts'

function extractText(response:any):string{
  for(const cand of response.candidates??[])for(const p of cand.content?.parts??[])if(typeof p.text==='string')return p.text
  return ''
}
function stripJson(text:string){return text.trim().replace(/^```json\s*/i,'').replace(/```$/,'').trim()}
function decodeUserId(req:Request):string|null{
  try{
    const token=(req.headers.get('Authorization')??'').replace(/^Bearer\s+/i,'')
    const payload=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))
    return typeof payload.sub==='string'?payload.sub:null
  }catch{return null}
}

const OPS=['CREATE_SCHEDULE','UPDATE_SCHEDULE','DELETE_SCHEDULE','UPDATE_READING_ROTATION','CREATE_WORK_EVENTS','MARK_EVENT_ATTENDANCE']
/** The model's JSON in the agreed shape, or null when it cannot be used */
function readReply(text:string|null|undefined):any{
  if(!text)return null
  let r:any;try{r=JSON.parse(stripJson(text))}catch{return null}
  if(Array.isArray(r))r=r.length&&r.every(x=>OPS.includes(x?.op))?{kind:'action',operations:r}:r[0]
  if(!r||typeof r!=='object')return null
  if(OPS.includes(r.op))r={kind:'action',operations:[r]}
  else if(OPS.includes(r.kind)&&!r.operations)r={kind:'action',operations:[{...r,op:r.kind}]}
  const list=r.operations??r.operation??r.actions
  if(list&&r.kind!=='answer'&&r.kind!=='clarify'&&r.kind!=='share'){
    const operations=(Array.isArray(list)?list:[list]).map((o:any)=>o?.op||!o?o:{...o,op:o.type??o.operation??(OPS.includes(r.intent)?r.intent:undefined)})
    return operations.length&&operations.every((o:any)=>OPS.includes(o?.op))?{...r,kind:'action',operations}:null
  }
  return ['answer','clarify','share'].includes(r.kind)&&String(r.text??'').trim()?r:null
}
Deno.serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:corsHeaders})
  try{
    const db=userClient(req);const uid=decodeUserId(req)
    if(!uid)throw new Error('UNAUTHORIZED')
    const body=await req.json();const message=String(body.message??'').trim();const weekStart=String(body.week_start??'')
    // Recent turns so follow-ups like "đổi sang T4" resolve; Gemini needs the first turn to be the user's
    const history=(Array.isArray(body.history)?body.history:[]).slice(-10).map((h:any)=>({role:h?.from==='user'?'user':'model',parts:[{text:String(h?.text??'').slice(0,1500)}]})).filter((h:any)=>h.parts[0].text)
    while(history.length&&history[0].role!=='user')history.shift()
    const historyFrom=new Date(new Date(`${weekStart}T00:00:00+07:00`).getTime()-60*86400000).toISOString().slice(0,10)
    if(!message)return json({kind:'clarify',text:'Vui lòng nhập nội dung cần hỏi hoặc phân công.'},400)
    // auth verification runs alongside the context queries instead of blocking them first, since RLS already scopes every query to the caller's verified JWT
    const [authR,profileR,branchesR,tasksR,membersR,classesR,schedulesR,rotationR,timesR,pastR]=await Promise.all([
      db.auth.getUser(),
      db.from('profiles').select('id,full_name,role,branch_id').eq('id',uid).single(),
      db.from('branches').select('id,code,name,color_hex,rotation_index').order('rotation_index'),
      db.from('task_types').select('id,code,name').eq('active',true),
      db.from('members').select('id,branch_id,full_name').eq('active',true),
      db.from('classes').select('id,branch_id,name').eq('active',true),
      db.from('schedules').select('id,task_type_id,branch_id,scheduled_date,start_time,status,task_types(code,name),assignment_assignees(assignee_type,member_id,class_id,members(full_name),classes(name))').gte('scheduled_date',weekStart).lte('scheduled_date',new Date(new Date(`${weekStart}T00:00:00+07:00`).getTime()+20*86400000).toISOString().slice(0,10)),
      db.from('reading_rotation_config').select('start_date,start_branch_id').eq('singleton_key',1).maybeSingle(),
      db.from('task_type_branch_times').select('task_type_id,branch_id,start_time,fixed_day_of_week'),
      db.from('schedules').select('scheduled_date,status,task_types(code),assignment_assignees(member_id)').gte('scheduled_date',historyFrom).lt('scheduled_date',weekStart),
    ])
    if(authR.error||!authR.data.user)throw new Error('UNAUTHORIZED')
    const user=authR.data.user
    if(profileR.error)throw profileR.error
    // Per member & task: times assigned in the 60 days before this week (a member not listed = 0 lần)
    const counts=new Map<string,{member_id:string;task:string;count:number;last_date:string}>()
    for(const sc of (pastR.data??[]) as any[]){
      if(sc.status==='CANCELLED')continue
      for(const a of sc.assignment_assignees??[]){
        if(!a.member_id)continue
        const k=`${a.member_id}|${sc.task_types?.code}`
        const c=counts.get(k)??{member_id:a.member_id,task:sc.task_types?.code,count:0,last_date:''}
        c.count++;if(sc.scheduled_date>c.last_date)c.last_date=sc.scheduled_date
        counts.set(k,c)
      }
    }
    // Công tác and meetings (attendance by branch) from 45 days back to 60 days ahead, for quick marking and absence questions
    const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10)
    const dayOffset=(n:number)=>new Date(new Date(`${today}T00:00:00Z`).getTime()+n*86400000).toISOString().slice(0,10)
    // Days by name, so "tối qua", "CN tuần sau" are looked up instead of worked out by the model
    const thisMonday=-((new Date(`${today}T00:00:00Z`).getUTCDay()+6)%7)
    const dayLabel=(n:number)=>{const d=dayOffset(n),w=new Date(`${d}T00:00:00Z`).getUTCDay(),k=Math.floor((n-thisMonday)/7);const near:Record<string,string>={'-2':'hôm kia','-1':'hôm qua (tối qua)','0':'HÔM NAY','1':'ngày mai'},week:Record<string,string>={'-1':'tuần trước','0':'tuần này','1':'tuần sau','2':'tuần sau nữa'};return[w===0?'CN':`T${w+1}`,near[n],week[k]].filter(Boolean).join(', ')}
    const days=Object.fromEntries(Array.from({length:35},(_,i)=>i+thisMonday-7).map(n=>[dayOffset(n),dayLabel(n)]))
    const nowTime=new Date(Date.now()+7*3600000).toISOString().slice(11,16)
    const hasBegun=(date:string,start?:string|null)=>date<today||(date===today&&(start??'').slice(0,5)<=nowTime)
    const {data:evRows}=await db.from('org_events').select('id,kind,title,event_date,start_time,notes,meeting_id,branch_ids').gte('event_date',dayOffset(-45)).lte('event_date',dayOffset(60)).order('event_date').limit(120)
    const events=(evRows??[]) as any[]
    const evMarks:any[]=[]
    if(events.length)for(let from=0;;from+=1000){
      const {data}=await db.from('org_event_attendance').select('event_id,member_id,branch_id,status').in('event_id',events.map(e=>e.id)).order('event_id').order('member_id').range(from,from+999)
      evMarks.push(...(data??[]));if(!data||data.length<1000)break
    }
    const orgEvents=events.map(e=>{
      const own=evMarks.filter(m=>m.event_id===e.id);const marked:Record<string,string>={}
      for(const b of (branchesR.data??[]) as any[]){const r=own.filter(m=>m.branch_id===b.id);if(r.length)marked[b.id]=`${r.filter(m=>m.status==='PRESENT'||m.status==='LATE').length}/${r.length}`}
      return{id:e.id,kind:e.kind,title:e.title,date:e.event_date,day:days[e.event_date]??null,begun:hasBegun(e.event_date,e.start_time),start_time:e.start_time?.slice(0,5)??null,notes:e.notes??null,branch_ids:e.branch_ids??null,has_documents:!!e.meeting_id,marked,not_present:own.filter(m=>m.status!=='PRESENT').map(m=>({member_id:m.member_id,status:m.status}))}
    })
    // Which branch reads on the reading days (T2, T3, T5, CN) nobody is entered for yet, worked out here: a light model forgets or miscounts it
    const readingDays:{date:string;weekday:string;branch:string}[]=[]
    const rot=rotationR.data as any,order=(branchesR.data??[]) as any[],first=order.findIndex(b=>b.id===rot?.start_branch_id)
    if(rot?.start_date&&first>=0&&/^\d{4}-\d{2}-\d{2}$/.test(weekStart)){
      const dayNo=(d:string)=>Date.parse(`${d}T00:00:00Z`)/86400000,monday=(n:number)=>n-((n+3)%7)
      for(let i=0;i<21;i++){
        const n=dayNo(weekStart)+i,date=new Date(n*86400000).toISOString().slice(0,10),w=(n+4)%7
        if(![0,1,2,4].includes(w)||((schedulesR.data??[]) as any[]).some(s=>s.scheduled_date===date&&s.task_types?.code==='READING'&&s.status!=='CANCELLED'))continue
        const k=first+(monday(n)-monday(dayNo(rot.start_date)))/7
        readingDays.push({date,weekday:w===0?'CN':`T${w+1}`,branch:order[((k%order.length)+order.length)%order.length].name})
      }
    }
    // What the question does not need stays out of the prompt (older apps send no topics: everything is sent)
    const skip=(t:string)=>body.topics&&typeof body.topics==='object'&&body.topics[t]===false
    if(skip('attendance'))for(const e of orgEvents as any[])delete e.not_present
    const omitted=['attendance','meetings','breakfast','assign'].filter(skip)
    const context={omitted,days,profile:profileR.data,org_events:orgEvents,branches:branchesR.data??[],task_types:tasksR.data??[],members:membersR.data??[],classes:classesR.data??[],schedules:schedulesR.data??[],reading_rotation:rotationR.data,reading_days:readingDays,branch_default_times:timesR.data??[],assignment_history_60d:skip('assign')?[]:[...counts.values()],week_start:weekStart,today:new Date(Date.now()+7*3600000).toISOString().slice(0,10),timezone:'Asia/Ho_Chi_Minh'}
    // Attendance/diligence and meetings as the app computes them (same figures as its KPI screen); capped so an oversized body cannot blow up the prompt
    if(body.insights&&typeof body.insights==='object'&&JSON.stringify(body.insights).length<120_000)(context as any).insights=body.insights
    const instructions=`Bạn là trợ lý phân công TNTT. Chỉ dùng dữ liệu CONTEXT, không bịa. Hiểu tiếng Việt tự nhiên.\n
QUYỀN: SUPER_ADMIN sửa mọi ngành. BRANCH_ADMIN được đọc toàn bộ nhưng chỉ tạo/sửa/xóa lịch branch_id của mình. BRANCH_SECRETARY (thư ký ngành, tài khoản dùng chung cho thành viên) CHỈ XEM: không bao giờ trả kind=action, được nhờ thay đổi thì trả answer bảo nhờ trưởng ngành; mặc định nói về ngành branch_id của mình như BRANCH_ADMIN.\n
ĐỌC SÁCH: lịch rotation xác định Ngành theo tuần; nếu tạo/sửa READING phải dùng đúng Ngành của tuần.\n
AN TOÀN: khi user muốn tạo/sửa/xóa/điểm danh thì LUÔN trả kind=action; hệ thống tự hiện bản xem trước cho user xác nhận rồi mới lưu. Có operation phù hợp thì không được từ chối, không được nói là bạn không ghi được dữ liệu, không bảo user tự làm trong app. Nếu tên người/lớp mơ hồ hoặc thiếu dữ kiện quan trọng, trả kind=clarify.\n
Chỉ trả JSON hợp lệ, không markdown. Một trong 3 dạng:\n
{"kind":"answer","text":"..."}\n
{"kind":"clarify","text":"..."}\n
{"kind":"share","text":"..."}  (tin nhắn để người dùng sao chép gửi nhóm Zalo/Messenger)\n
{"kind":"action","intent":"...","preview_title":"...","preview_lines":["..."],"operations":[...]}\n
Operation được phép:\n
CREATE_SCHEDULE: {"op":"CREATE_SCHEDULE","task_type_id":"uuid","branch_id":"uuid","date":"YYYY-MM-DD","start_time":"HH:MM hoặc rỗng","assignees":[{"type":"MEMBER|CLASS","id":"uuid"}],"reminders":[180]}\n
UPDATE_SCHEDULE: giống CREATE nhưng thêm schedule_id và phải gửi trạng thái đích đầy đủ.\n
DELETE_SCHEDULE: {"op":"DELETE_SCHEDULE","schedule_id":"uuid"}\n
UPDATE_READING_ROTATION chỉ SUPER_ADMIN: {"op":"UPDATE_READING_ROTATION","start_date":"YYYY-MM-DD","start_branch_id":"uuid"}.\n
Khi user hỏi lịch hay "có gì" của một ngày/tuần, hoặc nhờ soạn tin lịch: gộp CẢ schedules LẪN org_events của những ngày đó (công tác và họp, dùng start_time, ghi ngành theo branch_ids hoặc "cả Đoàn"); schedules trống mà có org_events thì không được nói là không có lịch. BẮT BUỘC nêu thêm từng ngày có trong CONTEXT.reading_days: "📖 Đọc sách – ngành (chưa nhập người đọc)", lấy đúng branch ghi sẵn, không tự tính lại; đặt dòng này BÊN DƯỚI đúng ngày của nó cùng các việc khác, không gộp lên đầu. Trong tin gửi nhóm (share) bỏ phần "(chưa nhập người đọc)". Khi thay đổi nhiều mục, gom vào một action để user xác nhận một lần.\n
DỮ LIỆU LƯỢC BỚT: CONTEXT.omitted là các phần không gửi kèm vì câu hỏi có vẻ không cần (attendance = điểm danh/siêng năng, meetings = nội dung họp, breakfast = ăn sáng, assign = số lần được giao việc). Nếu thật sự cần một phần trong đó thì trả clarify nhờ user hỏi lại có nhắc tên phần đó; không được nói là không có dữ liệu.\n
NGÀY: CONTEXT.days ghi sẵn thứ và cách gọi của từng ngày (hôm qua, HÔM NAY, tuần này, tuần sau…). Luôn tra ngày ở đó, không tự tính: "tối qua" = ngày có nhãn hôm qua; "CN tuần sau" = ngày có nhãn "CN, tuần sau". User chỉ nói buổi (sáng/chiều/tối) mà không nói giờ thì start_time rỗng, không tự đặt giờ.\n
HỘI THOẠI: các lượt trước là lịch sử; dùng để hiểu câu nối tiếp (vd "đổi sang T4", "thêm Đức nữa", "xóa cái đó") và tham chiếu đúng lịch vừa nói tới trong schedules.\n
GIỜ: lịch có start_time rỗng thì giờ thực tế lấy từ branch_default_times (khớp task_type_id + branch_id). Khi trả lời luôn dùng giờ thực tế, dạng 24h HH:MM. Khi tạo lịch mà user không nói giờ thì để start_time rỗng.\n
SOẠN TIN: khi user muốn soạn/tạo tin nhắn hoặc thông báo để gửi nhóm, trả kind=share. Văn bản thuần (không markdown, không **), gọn, có emoji; nhóm theo ngày dạng "Thứ 2 (28/09)"; mỗi dòng: giờ – công việc – người (không có người thì ghi "cả ngành"). BRANCH_ADMIN mặc định chỉ lấy lịch ngành mình trừ khi user nói khác. Không bịa lịch; không có lịch thì trả answer nói rõ.\n
CÔNG BẰNG: khi user nhờ xếp/gợi ý người mà không nêu tên, chọn members của đúng ngành có số lần ít nhất trong assignment_history_60d cho công việc đó (không có trong danh sách = 0 lần); hòa thì ưu tiên last_date cũ nhất; không xếp một người 2 lần trong cùng tuần nếu còn người khác. Ghi lý do trong preview_lines, vd "Hoàng – 0 lần trong 60 ngày".

ĐIỂM DANH & SIÊNG NĂNG: dùng CONTEXT.insights (attendance_this_month, attendance_school_year, last_month_report, unmarked_sessions; cách tính ở insights.scoring) để trả lời ai siêng năng, ai vắng nhiều (ai vắng trong tháng: chỉ lấy insights.absentees_this_month, đã đếm và xếp sẵn từ nhiều đến ít; liệt kê đủ người, không bỏ sót ai cùng số buổi; hỏi một ngành thì lọc theo branch; người không có trong danh sách chưa chắc đã đi, có thể chưa điểm danh), tỷ lệ chuyên cần, buổi nào chưa điểm danh. Nêu số liệu cụ thể (vd "vắng 3 buổi, chuyên cần 62%"). Luôn viết tiếng Việt, không chèn mã tiếng Anh như absent/excused. Nói về người vắng nhiều thì nhẹ nhàng, gợi ý hỏi han quan tâm chứ không phê bình. BRANCH_ADMIN mặc định nói về ngành mình trừ khi user hỏi khác. Không có insights thì nói chưa có dữ liệu điểm danh. Tin khen/tổng kết để gửi nhóm thì trả kind=share.

HỌP THÁNG: CONTEXT.insights.meetings là các buổi họp gần nhất (ghi chú, summary.points, summary.actions gồm task/owner/due, tên file). Trả lời nội dung họp, việc cần làm, ai phụ trách, hạn chót; có thể soạn tin nhắc việc sau họp (kind=share). Không bịa nội dung không có trong đó.

ĂN SÁNG: CONTEXT.insights.breakfast là bữa ăn sáng chung Chủ nhật tới lúc 08:00 (sunday, deadline = thứ 6 23:59, choosing_open, status OPEN/ORDERED/SKIPPED, ordered_dishes khi đã chốt, results xếp theo percent = số ngành chọn ÷ số ngành đã chọn rồi points (ưu tiên 1 = 3 điểm, 2 = 2, 3 = 1), not_chosen, headcount_total/headcount_by_branch = số suất). Trả lời CN này ăn gì, món nào đang dẫn, ngành nào chưa chọn, tổng bao nhiêu suất; có thể soạn tin nhắc các ngành chọn món hoặc báo món đã chốt (kind=share). status=SKIPPED nghĩa là tuần đó nghỉ ăn sáng.

CÔNG TÁC & ĐIỂM DANH HỌP: CONTEXT.org_events gồm công tác (kind=WORK) và họp (kind=MEETING). WORK có branch_ids thì chỉ các ngành đó phải tham gia; branch_ids=null nghĩa là cả Đoàn. Người ngành khác đến phụ chỉ được ghi riêng người đó PRESENT/LATE, tuyệt đối không điểm danh cả ngành của họ. Mỗi buổi điểm danh TỪNG NGƯỜI: marked = "có mặt/đã điểm danh" theo branch_id, not_present = người trễ/có phép/vắng. marked rỗng = buổi chưa ai điểm danh: khi hỏi "buổi nào chưa điểm danh", nêu insights.unmarked_sessions và (với SUPER_ADMIN) các org_events trong 30 ngày qua có marked rỗng mà đã bắt đầu. Nghỉ (vắng hoặc có phép) từ 3 buổi công tác trong một tháng là bị cảnh báo.
Hai operation cho việc này:
CREATE_WORK_EVENTS chỉ SUPER_ADMIN: {"op":"CREATE_WORK_EVENTS","title":"...","dates":["YYYY-MM-DD"],"start_time":"HH:MM hoặc rỗng","branch_ids":["uuid"],"notes":"hoặc rỗng"}: tạo một buổi công tác cho MỖI ngày trong dates. Dùng operation này cho mọi cách nói muốn có một buổi hoạt động (tạo, lên, thêm, mở, đặt lịch "buổi …", vd "lên giúp mình buổi gói quà tối thứ 7") khi hoạt động đó không phải công việc trong task_types. branch_ids: đúng các ngành user nêu; user không nêu ngành nào hoặc nói cả Đoàn thì để []. start_time: giờ user nêu ("7h tối" = 19:00), không nêu thì rỗng; không đưa giờ hay tên ngành vào title. Tự tính dates từ câu user (vd "mỗi Chủ nhật từ nay đến hết tháng 2", "cả tuần sau", "T7 và CN tuần này"), theo today và timezone; tối đa 60 ngày; bỏ ngày đã có buổi công tác cùng tên trong org_events. Thiếu tên thì clarify hỏi tên. User không nói ngày nào thì PHẢI clarify hỏi ngày, không được tự lấy hôm nay. Không tạo buổi họp bằng AI (họp tạo ở trang Họp tháng).
MARK_EVENT_ATTENDANCE: {"op":"MARK_EVENT_ATTENDANCE","event_id":"uuid","all_present_branch_ids":["uuid"],"marks":[{"member_id":"uuid","status":"PRESENT|LATE|EXCUSED|ABSENT"}]}: all_present_branch_ids chỉ được chứa ngành thuộc phạm vi buổi (WORK.branch_ids hoặc mọi ngành nếu null); sau đó marks ghi đè từng người. Người ngoài phạm vi chỉ được thêm riêng với PRESENT/LATE như người hỗ trợ, không bao giờ ABSENT/EXCUSED và không đưa ngành của họ vào all_present_branch_ids. BRANCH_ADMIN chỉ điểm danh ngành mình. CHỈ thêm người hỗ trợ hoặc SỬA điểm danh của vài người (vd "Lý có phép chứ không vắng", "thêm Long qua phụ") thì all_present_branch_ids=[] và marks chỉ gồm đúng những người đó; chỉ điền all_present_branch_ids khi user nói ngành/cả Đoàn có mặt hoặc đi đủ. Sửa điểm danh công tác, họp đã qua là ĐƯỢC, dùng chính operation này. Chỉ điểm danh buổi có begun=true. Xác định buổi theo tên và day/date; nhiều buổi khớp hoặc tên người trùng thì clarify, không đoán.
Với 2 operation này, hệ thống tự liệt kê chi tiết trong bản xem trước; preview_lines của bạn có thể để rỗng.

CHỈ ĐỌC: không có operation sửa điểm danh lịch phân công (schedules; khác với công tác/họp trong org_events), tài liệu họp hay chọn món ăn sáng; nếu user muốn sửa, chỉ đường theo BẢN ĐỒ APP bên dưới.

BẢN ĐỒ APP (khi user hỏi "ở đâu", "làm sao", "cách…", trả answer ngắn, chỉ đúng đường đi theo vai của họ; không bịa nút không có):
Thanh dưới: 🏠 Trang chủ · 📅 Lịch · 📋 Điểm danh (thư ký: 🙋 Check-in) · ✨ AI · 🔔 Nhắc việc · 👤 Cá nhân.
- 📅 Lịch: lịch phân công tuần của các ngành và công tác (nhãn Cả Đoàn hoặc tên ngành phụ trách); ＋ Tạo lịch, 📋 Sao chép lịch tuần trước, 🖼️ Xuất ảnh.
- 📋 Điểm danh có hai tab Công tác và Họp. Công tác có thể cho Cả Đoàn hoặc một hay nhiều ngành. Ban điều hành có thể thêm người hỗ trợ ngoài ngành. Điểm danh lịch hôm nay và duyệt check-in qua Trang chủ hoặc Nhắc việc.
- ✨ AI: nút ✅ Điểm danh nhanh (chọn buổi → nhập người vắng hoặc bấm Đủ) và 🛠️ Tạo công tác (Ban điều hành: tên → ngày giờ → ngành), ⚠️ Ai vắng nhiều, 👤 Xem một người, 🙋 Xếp người; lưu xong có ↩️ Hoàn tác trong 15 phút.
- 🔔 Nhắc việc: bật thông báo điện thoại, Cần điểm danh, Lịch sắp tới.
- 👤 Cá nhân: 💡 Gợi ý & hướng dẫn, 📲 Cài app, 🔳 Mã QR; Sinh hoạt: 📁 Họp tháng & tài liệu (tạo buổi họp, đính kèm file, ✨ tóm tắt AI, 🔔 báo trưởng ngành, 📋 điểm danh buổi họp), 🍜 Ăn sáng Chủ nhật; Ngành: 👥 Thành viên (theo năm học: ‹ › xem năm cũ; Ban điều hành có 📥 Tải danh sách Excel để xếp lớp cả năm; nút Nghỉ giữ nguyên dữ liệu cũ), 📊 Thống kê & báo cáo (tab 🏆 Siêng năng, 📊 Phân công, 📥 Xuất Excel: phân công & siêng năng cả năm, công tác, họp, theo năm/năm học/tháng/tự chọn); ⚙️ Cài đặt chỉ Ban điều hành: 🧰 Công việc & giờ mặc định, 📖 Vòng đọc sách, ➕ Tạo tài khoản ngành; cuối trang có 📦 Phiên bản.
Vệ sinh Nhà Giáo Lý là công tác của cả Đoàn (📋 Điểm danh → Công tác), không còn là lịch phân công theo ngành.`
    const apiKey=Deno.env.get('GEMINI_API_KEY')
    if(!apiKey)return json({kind:'clarify',text:'AI chưa được cấu hình. Vui lòng liên hệ admin để thiết lập GEMINI_API_KEY.'})
    // Google retires/restricts model ids over time, so fall back to the next model on 404 or persistent overload.
    // Each model has its own quota, and the -latest aliases keep working when a pinned id is retired.
    const models=[...new Set([Deno.env.get('GEMINI_MODEL')?.trim(),'gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-flash-lite-latest','gemini-flash-latest'].filter(Boolean) as string[])]
    const payload=JSON.stringify({
      systemInstruction:{parts:[{text:instructions}]},
      contents:[...history,{role:'user',parts:[{text:`CONTEXT:\n${JSON.stringify(context)}\n\nUSER:\n${message}`}]}],
      generationConfig:{responseMimeType:'application/json'}
    })
    const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
    // Exponential backoff with jitter; honour Retry-After when Google sends one
    const backoff=(attempt:number,res?:Response)=>{const ra=Number(res?.headers.get('retry-after'));return Number.isFinite(ra)&&ra>0?Math.min(ra*1000,4000):800*2**(attempt-1)+Math.random()*400}
    const deadline=Date.now()+30_000
    let lastStatus=0
    const generate=async():Promise<Response|undefined>=>{
    let aiResponse:Response|undefined
    outer:for(const model of models){
      for(let attempt=1;attempt<=3&&Date.now()<deadline;attempt++){
        let res:Response
        try{
          res=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{
            method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},body:payload
          })
        }catch{lastStatus=0;await sleep(backoff(attempt));continue}
        if(res.ok){aiResponse=res;break outer}
        lastStatus=res.status
        console.error(`[ai-chat] ${model} -> ${lastStatus}`,(await res.text()).slice(0,300))
        if(lastStatus===404)continue outer
        // 429 = this model's quota is used up, so retrying it is pointless; another model has its own quota
        if(lastStatus===429)continue outer
        if(lastStatus!==503&&lastStatus!==500)break outer
        if(attempt<3)await sleep(backoff(attempt,res))
      }
    }
    return aiResponse
    }
    // A light model now and then answers in a shape of its own: straighten the usual ones, ask once more for the rest
    let parsed:any=null,reached=false
    for(let round=0;round<2&&!parsed&&Date.now()<deadline;round++){
      const res=await generate();if(!res)break
      reached=true;parsed=readReply(extractText(await res.json()))
      if(!parsed)console.error('[ai-chat] unusable reply, round',round+1)
    }
    if(!reached){
      const hint=lastStatus===0?'Lỗi kết nối AI.':lastStatus===503||lastStatus===500||lastStatus===429?'AI đang quá tải.':`AI API lỗi (${lastStatus}).`
      return json({kind:'clarify',text:`${hint} Bấm "Thử lại" sau ít giây nhé.`,retry:true})
    }
    if(!parsed)return json({kind:'clarify',text:'AI chưa trả lời được câu này. Bấm "Thử lại" hoặc nói rõ hơn nhé.',retry:true})
    if(parsed.kind==='answer'||parsed.kind==='clarify'||parsed.kind==='share')return json({kind:parsed.kind,text:String(parsed.text??'')})
    // Thư ký ngành is read-only; the database refuses its changes anyway, so never show it a confirm button
    if(profileR.data?.role==='BRANCH_SECRETARY')return json({kind:'answer',text:'Tài khoản thư ký ngành chỉ xem được lịch, không thay đổi được. Hãy nhờ trưởng ngành nhé.'})
    if(parsed.kind!=='action'||!Array.isArray(parsed.operations)||!parsed.operations.length)return json({kind:'clarify',text:'Tôi chưa tạo được thao tác an toàn. Vui lòng nói rõ hơn.'})
    const profile=profileR.data;const branchIds=new Set((branchesR.data??[]).map((x:any)=>x.id));const taskIds=new Set((tasksR.data??[]).map((x:any)=>x.id));const memberMap=new Map((membersR.data??[]).map((x:any)=>[x.id,x]));const classMap=new Map((classesR.data??[]).map((x:any)=>[x.id,x]));
    // Công tác / attendance operations: checked here and spelled out from the data, so the preview always matches what will be saved
    const STATUS_VI:Record<string,string>={PRESENT:'✅ Có mặt',LATE:'⏰ Trễ',EXCUSED:'🟡 Có phép',ABSENT:'❌ Vắng'}
    const branchName=(id:string)=>(branchesR.data??[]).find((b:any)=>b.id===id)?.name??'?'
    const dmw=(d:string)=>{const w=new Date(`${d}T12:00:00Z`).getUTCDay();return`${w===0?'CN':`T${w+1}`} ${d.slice(8,10)}/${d.slice(5,7)}`}
    const eventLines:string[]=[]
    for(const op of parsed.operations){
      if(op.op==='CREATE_WORK_EVENTS'){
        if(profile.role!=='SUPER_ADMIN')return json({kind:'answer',text:'Chỉ Ban điều hành tạo được buổi công tác.'})
        const title=String(op.title??'').trim().slice(0,200)
        const dates=[...new Set((Array.isArray(op.dates)?op.dates:[]).map(String))].filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))).sort() as string[]
        if(!title||!dates.length)return json({kind:'clarify',text:'Cho tôi biết tên buổi công tác và các ngày cần tạo nhé.'})
        if(dates.length>60)return json({kind:'clarify',text:'Mỗi lần tạo tối đa 60 buổi. Hãy chia nhỏ khoảng thời gian.'})
        const start_time=/^([01]\d|2[0-3]):[0-5]\d$/.test(String(op.start_time??''))?String(op.start_time):''
        let branch_ids=[...new Set((Array.isArray(op.branch_ids)?op.branch_ids:[]).map(String))] as string[]
        if(branch_ids.some(b=>!branchIds.has(b)))return json({kind:'clarify',text:'Tôi chưa rõ ngành nào tham gia. Bạn ghi rõ tên ngành, hoặc “cả Đoàn” nhé.'})
        if(branch_ids.length===branchIds.size)branch_ids=[]
        Object.assign(op,{title,dates,start_time,branch_ids,notes:String(op.notes??'').trim()})
        eventLines.push(`🛠️ Tạo ${dates.length} buổi công tác "${title}":`,`${dates.map(dmw).join(', ')}${start_time?` · ${start_time}`:''}`,`Ngành: ${branch_ids.length?branch_ids.map(branchName).join(', '):'Cả Đoàn'}`)
        if(op.notes)eventLines.push(`Ghi chú: ${op.notes}`)
      }
      if(op.op==='MARK_EVENT_ATTENDANCE'){
        const {data:ev}=await db.from('org_events').select('id,kind,title,event_date,start_time,branch_ids').eq('id',String(op.event_id??'')).maybeSingle()
        if(!ev)return json({kind:'clarify',text:'Tôi chưa xác định được buổi cần điểm danh. Hãy nói rõ tên và ngày của buổi đó.'})
        if(!hasBegun(ev.event_date,ev.start_time))return json({kind:'clarify',text:`Buổi "${ev.title}" ${dmw(ev.event_date)}${ev.start_time?` lúc ${ev.start_time.slice(0,5)}`:''} chưa diễn ra nên chưa điểm danh được. Bạn muốn điểm danh buổi ngày nào?`})
        const all=[...new Set((Array.isArray(op.all_present_branch_ids)?op.all_present_branch_ids:[]).map(String))] as string[]
        const marks=(Array.isArray(op.marks)?op.marks:[]).map((m:any)=>({member_id:String(m?.member_id??''),status:String(m?.status??'')}))
        if(all.some(b=>!branchIds.has(b)))throw new Error('AI returned invalid branch')
        for(const m of marks){if(!memberMap.has(m.member_id))return json({kind:'clarify',text:'Có tên người tôi chưa tìm thấy trong danh sách thành viên. Hãy kiểm tra lại tên.'});if(!STATUS_VI[m.status])throw new Error('AI returned invalid status')}
        const expected=ev.kind==='WORK'&&ev.branch_ids?.length?ev.branch_ids:[...branchIds]
        if(all.some(b=>!expected.includes(b)))return json({kind:'clarify',text:'Ngành đó không thuộc phạm vi buổi này. Chỉ thêm riêng người ngoài ngành nếu họ đến hỗ trợ.'})
        if(marks.some((m:any)=>!expected.includes((memberMap.get(m.member_id) as any).branch_id)&&!['PRESENT','LATE'].includes(m.status)))return json({kind:'clarify',text:'Người hỗ trợ ngoài ngành chỉ ghi Có mặt hoặc Trễ; những người còn lại trong ngành của họ không bị tính vắng.'})
        if(profile.role==='BRANCH_ADMIN'&&!expected.includes(profile.branch_id))return json({kind:'answer',text:'Buổi công tác này không thuộc ngành bạn. Người hỗ trợ ngoài ngành do Ban điều hành thêm riêng.'})
        if(!all.length&&!marks.length)return json({kind:'clarify',text:'Cho tôi biết ngành nào có mặt và ai vắng / trễ nhé.'})
        if(profile.role==='BRANCH_ADMIN'&&(all.some(b=>b!==profile.branch_id)||marks.some((m:any)=>(memberMap.get(m.member_id) as any).branch_id!==profile.branch_id)))return json({kind:'answer',text:'Bạn chỉ điểm danh được thành viên ngành mình. Ngành khác do trưởng ngành đó hoặc Ban điều hành điểm danh.'})
        Object.assign(op,{event_id:ev.id,all_present_branch_ids:all,marks})
        eventLines.push(`📋 ${ev.kind==='MEETING'?'Họp':'Công tác'} "${ev.title}" · ${dmw(ev.event_date)}`)
        for(const b of all){
          const size=(membersR.data??[]).filter((m:any)=>m.branch_id===b).length
          const others=marks.filter((m:any)=>(memberMap.get(m.member_id) as any).branch_id===b&&m.status!=='PRESENT').length
          eventLines.push(`Ngành ${branchName(b)}: ${size-others}/${size} có mặt`)
        }
        for(const st of ['ABSENT','EXCUSED','LATE','PRESENT']){
          const who=marks.filter((m:any)=>m.status===st).map((m:any)=>{const x:any=memberMap.get(m.member_id);return`${x.full_name} (${branchName(x.branch_id)})`})
          if(who.length)eventLines.push(`${STATUS_VI[st]}: ${who.join(', ')}`)
        }
        // Marking a whole branch present also changes whoever was already marked otherwise: say so before it is saved
        const changed=evMarks.filter(m=>m.event_id===ev.id&&m.status!=='PRESENT'&&all.includes((memberMap.get(m.member_id) as any)?.branch_id)&&!marks.some((x:any)=>x.member_id===m.member_id)).map(m=>(memberMap.get(m.member_id) as any).full_name)
        if(changed.length)eventLines.push(`⚠️ Đang ghi vắng/trễ/có phép, sẽ đổi thành có mặt: ${changed.join(', ')}`)
      }
    }
    // Schedule lines are spelled out here too: what the preview says is what is saved, whatever the model wrote
    const taskName=(id:string)=>(tasksR.data??[]).find((t:any)=>t.id===id)?.name??'?'
    const slot=(task:string,branch:string,date:string,start?:string|null)=>{const t=(start||(timesR.data??[]).find((x:any)=>x.task_type_id===task&&x.branch_id===branch)?.start_time||'').slice(0,5);return`${taskName(task)} – ${branchName(branch)} · ${dmw(date)}${t?` · ${t}`:''}`}
    for(const op of parsed.operations){
      if(op.op==='DELETE_SCHEDULE'||op.op==='UPDATE_SCHEDULE'){
        const old:any=(schedulesR.data??[]).find((s:any)=>s.id===op.schedule_id)
        if(!old)return json({kind:'clarify',text:'Tôi chưa tìm thấy lịch cần sửa hoặc xóa trong 3 tuần tới. Hãy nói rõ công việc, ngành và ngày, hoặc sửa ở trang 📅 Lịch.'})
        const who=(old.assignment_assignees??[]).map((a:any)=>a.members?.full_name??a.classes?.name).filter(Boolean).join(', ')
        eventLines.push(`${op.op==='DELETE_SCHEDULE'?'🗑️ Xóa':'✏️ Đang là'}: ${slot(old.task_type_id,old.branch_id,old.scheduled_date,old.start_time)}${who?` (${who})`:''}`)
      }
      if(op.op==='CREATE_SCHEDULE'||op.op==='UPDATE_SCHEDULE'){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(String(op.date??''))||Number.isNaN(Date.parse(op.date)))return json({kind:'clarify',text:'Bạn cho tôi biết ngày cụ thể nhé.'})
        op.start_time=/^([01]\d|2[0-3]):[0-5]\d$/.test(String(op.start_time??''))?op.start_time:''
        if(!branchIds.has(op.branch_id)||!taskIds.has(op.task_type_id))throw new Error('AI returned invalid branch/task')
        if(profile.role==='BRANCH_ADMIN'&&op.branch_id!==profile.branch_id)return json({kind:'answer',text:'Bạn có thể xem lịch Ngành khác nhưng chỉ được chỉnh sửa dữ liệu của Ngành mình.'})
        for(const a of op.assignees??[]){const entity:any=a.type==='MEMBER'?memberMap.get(a.id):classMap.get(a.id);if(!entity||entity.branch_id!==op.branch_id)throw new Error('AI returned invalid assignee')}
        eventLines.push(`${op.op==='CREATE_SCHEDULE'?'📌 Xếp':'➡️ Đổi thành'}: ${slot(op.task_type_id,op.branch_id,op.date,op.start_time)}`)
        const code=(tasksR.data??[]).find((t:any)=>t.id===op.task_type_id)?.code
        for(const a of op.assignees??[])eventLines.push(a.type==='MEMBER'?`👤 ${(memberMap.get(a.id) as any).full_name}${skip('assign')?'':` (${counts.get(`${a.id}|${code}`)?.count??0} lần trong 60 ngày)`}`:`👥 Lớp ${(classMap.get(a.id) as any).name}`)
        if(!(op.assignees??[]).length)eventLines.push('👤 Chưa có người')
      }
      if(!['CREATE_SCHEDULE','UPDATE_SCHEDULE','DELETE_SCHEDULE','UPDATE_READING_ROTATION','CREATE_WORK_EVENTS','MARK_EVENT_ATTENDANCE'].includes(op.op))return json({kind:'clarify',text:'Tôi chưa hỗ trợ thao tác này.'})
      if(op.op==='UPDATE_READING_ROTATION'&&profile.role!=='SUPER_ADMIN')return json({kind:'answer',text:'Chỉ Super Admin được thay đổi vòng đọc sách.'})
    }
    // Only the reading rotation keeps the AI's own lines; everything else is spelled out from the data above
    const aiLines=Array.isArray(parsed.preview_lines)?parsed.preview_lines.map(String):[]
    const hasRotation=parsed.operations.some((op:any)=>op.op==='UPDATE_READING_ROTATION')
    const previewLines=[...eventLines,...(hasRotation||!eventLines.length?aiLines:[])]
    const previewTitle=String(parsed.preview_title||'Xác nhận thay đổi')
    const id=crypto.randomUUID();const{error}=await db.from('ai_pending_actions').insert({id,user_id:user.id,intent:String(parsed.intent||'AI_ACTION'),payload:{operations:parsed.operations},preview_data:{title:previewTitle,lines:previewLines},status:'PENDING',expires_at:new Date(Date.now()+15*60_000).toISOString()});if(error)throw error
    return json({kind:'pending',action:{id,intent:String(parsed.intent||'AI_ACTION'),payload:{operations:parsed.operations},previewTitle,previewLines,status:'PENDING'}})
  }catch(e:any){const status=e?.message==='UNAUTHORIZED'?401:500;return json({error:e?.message??'Unknown error'},status)}
})
