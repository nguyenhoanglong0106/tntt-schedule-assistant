// Demo mode (no server AI): answers the AI page's starter questions from the local data,
// so every suggestion button does something without the Gemini function.
import type { AppData, EventMark, OrgEvent, Profile, Schedule } from '@/types'
import { addDays, datesOfWeek, startOfWeek } from '@/utils/date'
import { computeScores, isRetiredTask, pendingAttendance, timeOf } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const dayHead = (d: string) => `${WEEKDAY[new Date(`${d}T12:00:00Z`).getUTCDay()]} (${d.slice(8, 10)}/${d.slice(5, 7)})`

type Ctx = { data: AppData; profile: Profile; today: string; events: OrgEvent[]; marks: EventMark[] }
type Answer = { kind: 'answer' | 'share'; text: string }

/** One line per schedule / công tác of a day: "06:00 – 🍦 Bán kem – Ấu: An, Bình" */
function dayLines(d: string, ctx: Ctx, ownOnly: boolean): string[] {
  const { data, profile, events } = ctx
  const branchName = (id: string) => data.branches.find(b => b.id === id)?.name ?? ''
  const list = data.schedules
    .filter(s => s.date === d && s.status !== 'CANCELLED' && !isRetiredTask(s.taskCode) && (!ownOnly || s.branchId === profile.branchId))
    .sort((a, b) => (timeOf(a, data) ?? '99:99').localeCompare(timeOf(b, data) ?? '99:99'))
  const lines = list.map((s: Schedule) => `${timeOf(s, data) ?? '--:--'} – ${s.taskIcon} ${s.taskName} – ${branchName(s.branchId)}: ${s.assignees.map(a => a.label).join(', ') || 'cả ngành'}`)
  for (const e of events.filter(e => e.date === d)) lines.push(`${e.kind === 'MEETING' ? '📁 Họp' : '🛠️ Công tác'}: ${e.title} – cả Đoàn`)
  return lines
}

export function demoAnswer(message: string, ctx: Ctx): Answer | null {
  const n = normalizeVi(message)
  const { data, profile, today, events, marks } = ctx
  const ownOnly = profile.role !== 'SUPER_ADMIN' && /nganh minh/.test(n)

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
    const lines = pendingAttendance(data, profile, today).map(s => `• ${dayHead(s.date)} – ${s.taskIcon} ${s.taskName} – ${data.branches.find(b => b.id === s.branchId)?.name ?? ''}`)
    const mine = profile.role === 'SUPER_ADMIN' ? null : profile.branchId
    for (const e of events.filter(e => e.date <= today && e.date >= addDays(today, -30))) {
      const own = marks.filter(m => m.eventId === e.id)
      if (mine ? !own.some(m => m.branchId === mine) : !own.length) lines.push(`• ${dayHead(e.date)} – ${e.kind === 'MEETING' ? '📁 Họp' : '🛠️ Công tác'} ${e.title}${mine ? ' (ngành bạn)' : ''}`)
    }
    return { kind: 'answer', text: lines.length ? `Còn ${lines.length} buổi chưa điểm danh (30 ngày qua):\n${lines.join('\n')}` : '✅ Không còn buổi nào chưa điểm danh trong 30 ngày qua.' }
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
