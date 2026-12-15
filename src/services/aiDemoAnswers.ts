// Demo mode (no server AI): answers the AI page's starter questions from the local data,
// so every suggestion button does something without the Gemini function.
import type { AppData, EventMark, OrgEvent, Profile, Schedule } from '@/types'
import { addDays, datesOfWeek, startOfWeek } from '@/utils/date'
import { computeScores, isRetiredTask, pendingAttendance, timeOf } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { eventScopeLabel, isScoped } from '@/utils/eventScope'

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const dayHead = (d: string) => `${WEEKDAY[new Date(`${d}T12:00:00Z`).getUTCDay()]} (${d.slice(8, 10)}/${d.slice(5, 7)})`

/** Where things are (same map as the server AI's BẢN ĐỒ APP), most specific first */
const HELP: { match: RegExp; text: string }[] = [
  { match: /excel|xuat|bao cao/, text: '📥 Xuất Excel: Cá nhân → 📊 Thống kê & báo cáo → tab 📥 Xuất Excel. Chọn Phân công & siêng năng (cả năm), Công tác hoặc Họp, rồi chọn năm / năm học / tháng / tự chọn ngày.' },
  { match: /diem danh.*hop|hop.*diem danh/, text: '📋 Điểm danh họp: thanh dưới 📋 Điểm danh → tab 📁 Họp, hoặc Cá nhân → 📁 Họp tháng → mở buổi họp → 📋 Điểm danh buổi họp.' },
  { match: /tao.*cong tac|cong tac.*tao|ve sinh/, text: '🛠️ Tạo công tác (Ban điều hành): 📋 Điểm danh → tab Công tác → ＋ Tạo buổi công tác (một ngày, nhiều ngày hoặc 🔁 hằng tuần như vệ sinh mỗi CN). Hoặc ✨ AI → 🛠️ Tạo công tác.' },
  { match: /check.?in|duyet/, text: '🙋 Thành viên dùng tài khoản thư ký và bấm Check-in ở thanh dưới. Trưởng ngành mở Chờ duyệt check-in từ Trang chủ hoặc Nhắc việc.' },
  { match: /diem danh/, text: '📋 Điểm danh ở thanh dưới mở hai tab Công tác và Họp. Lịch phân công hôm nay hiện ở Trang chủ và Nhắc việc khi cần điểm danh.' },
  { match: /tao lich|phan cong|sao chep|xuat anh|doc sach/, text: '📅 Lịch → ＋ Tạo lịch (chọn ngành, công việc, ngày giờ, người). Có 📋 Sao chép lịch tuần trước và 🖼️ Xuất ảnh. Tuần ngành mình đọc sách thì bấm ô 📖 Đọc sách để nhập người đọc.' },
  { match: /sieng nang|thong ke|xep hang/, text: '🏆 Siêng năng: Cá nhân → 📊 Thống kê & báo cáo → tab 🏆 Siêng năng (tab 📊 Phân công để xem ai được giao bao nhiêu lần).' },
  { match: /hop|tai lieu/, text: '📁 Họp tháng: Cá nhân → 📁 Họp tháng & tài liệu: tạo buổi họp, 📷 chụp ảnh / 📎 thêm file, ✨ tóm tắt AI, 🔔 báo các trưởng ngành.' },
  { match: /thong bao|nhac/, text: '🔔 Nhắc việc → bật “📲 Thông báo điện thoại” trên từng máy. iPhone phải cài app vào màn hình chính trước (Cá nhân → 📲 Cài app).' },
  { match: /tai khoan|mat khau|cai dat|gio mac dinh/, text: '⚙️ Cài đặt (Ban điều hành): Cá nhân → ⚙️ Cài đặt → 🧰 Công việc & giờ mặc định, 📖 Vòng đọc sách, ➕ Tạo tài khoản ngành.' },
  { match: /phien ban|version/, text: '📦 Phiên bản: cuối trang Cá nhân.' },
]

type Ctx ={ data: AppData; profile: Profile; today: string; events: OrgEvent[]; marks: EventMark[] }
type Answer = { kind: 'answer' | 'share'; text: string }

/** One line per schedule / công tác of a day: "06:00 – 🍦 Bán kem – Ấu: An, Bình" */
function dayLines(d: string, ctx: Ctx, ownOnly: boolean): string[] {
  const { data, profile, events } = ctx
  const branchName = (id: string) => data.branches.find(b => b.id === id)?.name ?? ''
  const list = data.schedules
    .filter(s => s.date === d && s.status !== 'CANCELLED' && !isRetiredTask(s.taskCode) && (!ownOnly || s.branchId === profile.branchId))
    .sort((a, b) => (timeOf(a, data) ?? '99:99').localeCompare(timeOf(b, data) ?? '99:99'))
  const lines = list.map((s: Schedule) => `${timeOf(s, data) ?? '--:--'} – ${s.taskIcon} ${s.taskName} – ${branchName(s.branchId)}: ${s.assignees.map(a => a.label).join(', ') || 'cả ngành'}`)
  for (const e of events.filter(e => e.date === d)) lines.push(`${e.kind === 'MEETING' ? '📁 Họp' : '🛠️ Công tác'}: ${e.title} – ${e.kind === 'WORK' && !isScoped(e) ? 'cả Đoàn' : eventScopeLabel(e, data.branches)}`)
  return lines
}

export function demoAnswer(message: string, ctx: Ctx): Answer | null {
  const n = normalizeVi(message)
  const { data, profile, today, events, marks } = ctx
  const ownOnly = profile.role !== 'SUPER_ADMIN' && /nganh minh/.test(n)

  // "…ở đâu?", "làm sao…?": where things are in the app
  if (/(o dau|cho nao|lam sao|lam the nao|cach nao|the nao de|huong dan)/.test(n)) {
    const tip = HELP.find(h => h.match.test(n))
    if (tip) return { kind: 'answer', text: tip.text }
  }

  // Schedules of a day or a week, or a message to send to the group
  const days = /hom nay/.test(n) ? [today] : /ngay mai/.test(n) ? [addDays(today, 1)]
    : /tuan sau/.test(n) ? datesOfWeek(addDays(startOfWeek(today), 7)) : /tuan nay/.test(n) ? datesOfWeek(today) : null
  if (days && /(lich|co gi|soan tin)/.test(n)) {
    const blocks = days.map(d => ({ d, lines: dayLines(d, ctx, ownOnly) })).filter(b => b.lines.length)
    if (!blocks.length) return { kind: 'answer', text: `${days.length === 1 ? dayHead(days[0]) : 'Tuần đó'} chưa có lịch nào.` }
    const body = blocks.map(b => `${dayHead(b.d)}\n${b.lines.map(l => `• ${l}`).join('\n')}`).join('\n\n')
    return /soan tin/.test(n) ? { kind: 'share', text: `📅 Lịch ${/tuan sau/.test(n) ? 'tuần sau' : 'tuần này'} – Đoàn TNTT Đaminh Saviô\n\n${body}\n\n🙏 Mọi người nhớ đến đúng giờ nhé!` } : { kind: 'answer', text: body }
  }

  if (/chua diem danh/.test(n)) {
    const lines = pendingAttendance(data, profile, today, 0).map(s => `• ${dayHead(s.date)} – ${s.taskIcon} ${s.taskName} – ${data.branches.find(b => b.id === s.branchId)?.name ?? ''}`)
    const mine = profile.role === 'SUPER_ADMIN' ? null : profile.branchId
    for (const e of events.filter(e => e.date <= today && e.date >= addDays(today, -30))) {
      const own = marks.filter(m => m.eventId === e.id)
      if (mine ? !own.some(m => m.branchId === mine) : !own.length) lines.push(`• ${dayHead(e.date)} – ${e.kind === 'MEETING' ? '📁 Họp' : '🛠️ Công tác'} ${e.title}${mine ? ' (ngành bạn)' : ''}`)
    }
    return { kind: 'answer', text: lines.length ? `Còn ${lines.length} buổi chưa điểm danh (lịch hôm nay, công tác và họp trong 30 ngày qua):\n${lines.join('\n')}` : '✅ Danh sách cần điểm danh đang trống.' }
  }

  if (/sieng nang|sieng nhat/.test(n)) {
    const from = `${today.slice(0, 7)}-01`
    const top = computeScores(data, { from, to: today, branchId: profile.role === 'SUPER_ADMIN' ? null : profile.branchId, today }).filter(s => s.points > 0).sort((a, b) => b.points - a.points).slice(0, 5)
    if (!top.length) return { kind: 'answer', text: 'Tháng này chưa có điểm siêng năng nào (chưa có buổi được điểm danh).' }
    return { kind: 'share', text: `🏆 Siêng năng tháng ${Number(today.slice(5, 7))}\n${top.map((s, i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${s.member.fullName} – ${s.points} điểm`).join('\n')}\n\nCảm ơn các bạn đã nhiệt tình phục vụ! 🙏` }
  }

  if (/an sang/.test(n)) return { kind: 'answer', text: 'Chế độ demo chưa đọc được thực đơn ăn sáng. Xem ở Cá nhân → 🍜 Ăn sáng Chủ nhật.' }
  return null
}
