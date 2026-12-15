// Answers the AI page's starter questions (aiSuggestions.ts) from the app's own data, without Gemini.
// Demo mode, which has no server AI, also tries it on typed questions.
import type { AppData, EventMark, OrgEvent, Profile, Schedule } from '@/types'
import { addDays, datesOfWeek, readingBranchForDate, startOfWeek } from '@/utils/date'
import { eventsToMark } from '@/utils/eventTodo'
import { ABSENCE_LIMIT, absenceWarnings } from '@/utils/eventReport'
import { computeScores, isRetiredTask, pendingAttendance, timeOf } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { eventIncludesBranch, eventScopeLabel, isScoped } from '@/utils/eventScope'

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const dayHead = (d: string) => `${WEEKDAY[new Date(`${d}T12:00:00Z`).getUTCDay()]} (${d.slice(8, 10)}/${d.slice(5, 7)})`

/** A button under the answer that opens the page it is about */
export type AppLink = { label: string; to: string }

/** Where things are (same map as the server AI's BẢN ĐỒ APP), most specific first */
const HELP: { match: RegExp; text: string; link?: AppLink }[] = [
  { match: /excel|xuat|bao cao/, text: '📥 Xuất Excel: Cá nhân → 📊 Thống kê & báo cáo → tab 📥 Xuất Excel. Chọn Phân công & siêng năng (cả năm), Công tác hoặc Họp, rồi chọn năm / năm học / tháng / tự chọn ngày.', link: { label: '📥 Mở Xuất Excel', to: '/reports?tab=excel' } },
  { match: /diem danh.*hop|hop.*diem danh/, text: '📋 Điểm danh họp: thanh dưới 📋 Điểm danh → tab 📁 Họp, hoặc Cá nhân → 📁 Họp tháng → mở buổi họp → 📋 Điểm danh buổi họp.', link: { label: '📁 Mở điểm danh họp', to: '/attendance?tab=hop' } },
  { match: /tao.*cong tac|cong tac.*tao|ve sinh/, text: '🛠️ Tạo công tác (Ban điều hành): 📋 Điểm danh → tab Công tác → ＋ Tạo buổi công tác (một ngày, nhiều ngày hoặc 🔁 hằng tuần như vệ sinh mỗi CN). Hoặc ✨ AI → 🛠️ Tạo công tác.' },
  { match: /check.?in|duyet/, text: '🙋 Thành viên mở tài khoản thư ký của ngành, bấm Check-in ở thanh dưới rồi chọn tên mình. Trưởng ngành mở Chờ duyệt check-in từ Trang chủ hoặc Nhắc việc.' },
  { match: /diem danh/, text: '📋 Điểm danh ở thanh dưới mở hai tab Công tác và Họp. Lịch phân công hôm nay hiện ở Trang chủ và Nhắc việc khi cần điểm danh.' },
  { match: /tao lich|phan cong|sao chep|xuat anh|doc sach/, text: '📅 Lịch → ＋ Tạo lịch (chọn ngành, công việc, ngày giờ, người). Có 📋 Sao chép lịch tuần trước và 🖼️ Xuất ảnh. Tuần ngành mình đọc sách thì bấm ô 📖 Đọc sách để nhập người đọc.', link: { label: '📅 Mở Lịch', to: '/calendar' } },
  { match: /sieng nang|thong ke|xep hang/, text: '🏆 Siêng năng: Cá nhân → 📊 Thống kê & báo cáo → tab 🏆 Siêng năng (tab 📊 Phân công để xem ai được giao bao nhiêu lần).' },
  { match: /thong bao|nhac/, text: '🔔 Nhắc việc → bật “📲 Thông báo điện thoại” trên từng máy. iPhone phải cài app vào màn hình chính trước (Cá nhân → 📲 Cài app).', link: { label: '🔔 Mở Nhắc việc', to: '/reminders' } },
  { match: /hop|tai lieu/, text: '📁 Họp tháng: Cá nhân → 📁 Họp tháng & tài liệu: tạo buổi họp, 📷 chụp ảnh / 📎 thêm file, ✨ tóm tắt AI, 🔔 báo các trưởng ngành.', link: { label: '📁 Mở Họp tháng', to: '/meetings' } },
  { match: /tai khoan|mat khau|cai dat|gio mac dinh/, text: '⚙️ Cài đặt (Ban điều hành): Cá nhân → ⚙️ Cài đặt → 🧰 Công việc & giờ mặc định, 📖 Vòng đọc sách, ➕ Tạo tài khoản ngành.' },
  { match: /phien ban|version/, text: '📦 Phiên bản: cuối trang Cá nhân.' },
]

/** now: so this evening's công tác is not yet "chưa điểm danh" this morning */
type Ctx = { data: AppData; profile: Profile; today: string; events: OrgEvent[]; marks: EventMark[]; now?: number }
/** message: a text to copy and send, shown as its own bubble under the answer */
type Answer = { kind: 'answer' | 'share'; text: string; link?: AppLink; message?: string }

/** One line per schedule / công tác of a day in order of time: "06:00 – 🍦 Bán kem – Ấu: An, Bình" */
function dayLines(d: string, ctx: Ctx, ownOnly: boolean, toShare = false): string[] {
  const { data, profile, events } = ctx
  const branchName = (id: string) => data.branches.find(b => b.id === id)?.name ?? ''
  const list = data.schedules
    .filter(s => s.date === d && s.status !== 'CANCELLED' && !isRetiredTask(s.taskCode) && (!ownOnly || s.branchId === profile.branchId))
  const rows = list.map((s: Schedule) => { const at = timeOf(s, data); return { at, text: `${s.taskIcon} ${s.taskName} – ${branchName(s.branchId)}: ${s.assignees.map(a => a.label).join(', ') || 'cả ngành'}` } })
  // A reading day nobody is entered for yet still belongs to the branch of the week, as on the Lịch page
  const reading = [1, 2, 4, 0].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) && !data.schedules.some(s => s.date === d && s.taskCode === 'READING' && s.status !== 'CANCELLED') && data.rotation ? readingBranchForDate(d, data.rotation, data.branches) : undefined
  if (reading && (!ownOnly || reading.id === profile.branchId)) rows.push({ at: null, text: `📖 Đọc sách – ${reading.name}${toShare ? '' : ' (chưa nhập người đọc)'}` })
  for (const e of events.filter(e => e.date === d && (!ownOnly || eventIncludesBranch(e, profile.branchId)))) rows.push({ at: e.startTime ?? null, text: `${e.kind === 'MEETING' ? '📁 Họp' : '🛠️ Công tác'}: ${e.title} – ${e.kind === 'WORK' && !isScoped(e) ? 'cả Đoàn' : eventScopeLabel(e, data.branches)}` })
  return rows.sort((a, b) => (a.at ?? '99:99').localeCompare(b.at ?? '99:99')).map(r => r.at ? `${r.at} – ${r.text}` : r.text)
}

export function demoAnswer(message: string, ctx: Ctx): Answer | null {
  const n = normalizeVi(message)
  const { data, profile, today, events, marks } = ctx
  const ownOnly = profile.role !== 'SUPER_ADMIN' && /nganh minh/.test(n)

  // "…ở đâu?", "làm sao…?": where things are in the app
  if (profile.role !== 'SUPER_ADMIN' && /tai lieu hop/.test(n)) return { kind: 'answer', text: '📁 Họp tháng: Cá nhân → 📁 Họp tháng & tài liệu: xem tài liệu, ảnh biên bản và tóm tắt AI của các buổi họp.', link: { label: '📁 Mở Họp tháng', to: '/meetings' } }
  if (/(o dau|cho nao|lam sao|lam the nao|cach nao|the nao de|huong dan)/.test(n)) {
    const tip = HELP.find(h => h.match.test(n))
    if (tip) return { kind: 'answer', text: tip.text, ...(tip.link ? { link: tip.link } : {}) }
  }

  // Schedules of a day or a week, or a message to send to the group
  const days = /hom nay/.test(n) ? [today] : /ngay mai/.test(n) ? [addDays(today, 1)]
    : /tuan sau/.test(n) ? datesOfWeek(addDays(startOfWeek(today), 7)) : /tuan nay/.test(n) ? datesOfWeek(today) : null
  if (days && /(lich|co gi|soan tin)/.test(n)) {
    const blocks = days.map(d => ({ d, lines: dayLines(d, ctx, ownOnly, /soan tin/.test(n)) })).filter(b => b.lines.length)
    if (!blocks.length) return { kind: 'answer', text: `${days.length === 1 ? dayHead(days[0]) : /tuan sau/.test(n) ? 'Tuần sau' : 'Tuần này'} chưa có lịch nào${ownOnly ? ' của ngành bạn' : ''}.`, link: { label: '📅 Mở Lịch', to: '/calendar' } }
    const body = blocks.map(b => `${dayHead(b.d)}\n${b.lines.map(l => `• ${l}`).join('\n')}`).join('\n\n')
    return /soan tin/.test(n) ? { kind: 'share', text: `📅 Lịch ${days.length === 1 ? dayHead(days[0]) : /tuan sau/.test(n) ? 'tuần sau' : 'tuần này'} – ${ownOnly ? `Ngành ${data.branches.find(b => b.id === profile.branchId)?.name ?? ''}` : 'Đoàn TNTT Đaminh Saviô'}\n\n${body}\n\n🙏 Mọi người nhớ đến đúng giờ nhé!` } : { kind: 'answer', text: body }
  }

  if (/(vang|nghi).*nhieu/.test(n)) {
    const month = today.slice(0, 7), label = `tháng ${Number(today.slice(5, 7))}`
    const mine = profile.role === 'SUPER_ADMIN' ? null : profile.branchId
    const rows = absenceWarnings(events, marks, ABSENCE_LIMIT - 1).filter(w => w.month === month && (!mine || w.branchId === mine))
    const line = (w: typeof rows[number]) => `• ${w.name} (${data.branches.find(b => b.id === w.branchId)?.name ?? ''}): nghỉ ${w.absent + w.excused} buổi${w.excused ? `, ${w.excused} có phép` : ''} – ${[...w.dates].sort().map(d => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(', ')}`
    const many = rows.filter(w => w.absent + w.excused >= ABSENCE_LIMIT), near = rows.filter(w => w.absent + w.excused < ABSENCE_LIMIT)
    const parts = [many.length ? `⚠️ Nghỉ công tác từ ${ABSENCE_LIMIT} buổi trong ${label}:\n${many.map(line).join('\n')}` : `✅ Trong ${label} chưa ai nghỉ công tác từ ${ABSENCE_LIMIT} buổi.`]
    if (near.length) parts.push(`Đã nghỉ ${ABSENCE_LIMIT - 1} buổi:\n${near.map(line).join('\n')}`)
    return { kind: 'answer', text: parts.join('\n\n'), ...(many.length ? { message: 'Chào bạn 👋\nTháng này Đoàn thấy bạn vắng vài buổi công tác. Dạo này bạn có bận hay gặp khó khăn gì không? Nếu cần đổi buổi hoặc cần giúp gì thì cứ nhắn nhé.\nMong sớm gặp lại bạn! 🙏' } : {}) }
  }

  if (/chua diem danh/.test(n)) {
    const lines = pendingAttendance(data, profile, today, 0).map(s => `• ${dayHead(s.date)} – ${s.taskIcon} ${s.taskName} – ${data.branches.find(b => b.id === s.branchId)?.name ?? ''}`)
    const isSuper = profile.role === 'SUPER_ADMIN'
    // Công tác and meetings are marked by Ban điều hành
    if (isSuper) for (const e of eventsToMark(events, marks, ctx.now ?? Date.parse(`${today}T23:59:00+07:00`))) lines.push(`• ${dayHead(e.date)} – ${e.kind === 'MEETING' ? `📁 ${/^họp/i.test(e.title) ? '' : 'Họp '}` : '🛠️ Công tác '}${e.title}`)
    return lines.length
      ? { kind: 'answer', text: `Còn ${lines.length} buổi chưa điểm danh (lịch hôm nay${isSuper ? ', công tác và họp trong 30 ngày qua' : ''}):\n${lines.join('\n')}`, link: { label: '📋 Mở danh sách cần điểm danh', to: '/reminders' } }
      : { kind: 'answer', text: `✅ Không còn buổi nào cần điểm danh (lịch hôm nay${isSuper ? ', công tác và họp trong 30 ngày qua' : ' của ngành bạn'}).` }
  }

  if (/sieng nang|sieng nhat/.test(n)) {
    const from = `${today.slice(0, 7)}-01`
    const top = computeScores(data, { from, to: today, branchId: profile.role === 'SUPER_ADMIN' ? null : profile.branchId, today }).filter(s => s.points > 0).sort((a, b) => b.points - a.points).slice(0, 5)
    if (!top.length) return { kind: 'answer', text: 'Tháng này chưa có điểm siêng năng nào (chưa có buổi được điểm danh).' }
    return { kind: 'share', text: `🏆 Siêng năng tháng ${Number(today.slice(5, 7))}\n${top.map((s, i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${s.member.fullName} – ${s.points} điểm`).join('\n')}\n\nCảm ơn các bạn đã nhiệt tình phục vụ! 🙏` }
  }

  return null
}

type Breakfast = Awaited<ReturnType<typeof import('./aiInsights').breakfastDigest>>
/** This Sunday's breakfast: what was ordered, or which dish leads and who has not chosen yet */
export function breakfastAnswer(b: Breakfast): Answer {
  const day = `Chủ nhật ${b.sunday.slice(8, 10)}/${b.sunday.slice(5, 7)}`
  const link = { label: '🍜 Mở Ăn sáng', to: '/breakfast' }
  if (b.status === 'SKIPPED') return { kind: 'answer', text: `🍜 ${day}: tuần này nghỉ ăn sáng.${b.note ? `\n${b.note}` : ''}`, link }
  const lines = [b.ordered_dishes.length ? `✅ Đã chốt món: ${b.ordered_dishes.join(', ')}` : b.results.length ? `Đang dẫn: ${b.results[0].dish} (${b.results[0].percent}% ngành chọn)` : 'Chưa ngành nào chọn món.']
  if (!b.ordered_dishes.length && b.results.length > 1) lines.push(`Tiếp theo: ${b.results.slice(1, 4).map(r => `${r.dish} (${r.percent}%)`).join(', ')}`)
  lines.push(b.not_chosen.length ? `Chưa chọn món: ${b.not_chosen.join(', ')}` : 'Các ngành đã chọn đủ.')
  if (b.headcount_total) lines.push(`Tổng số suất đã báo: ${b.headcount_total}`)
  if (b.choosing_open && !b.ordered_dishes.length) lines.push(`Hạn chọn: 23:59 thứ 6 (${b.deadline.slice(8, 10)}/${b.deadline.slice(5, 7)})`)
  return { kind: 'answer', text: `🍜 Ăn sáng ${day}, ${b.time}\n${lines.map(l => `• ${l}`).join('\n')}`, link }
}
