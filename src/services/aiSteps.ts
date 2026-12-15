// The AI page's step-by-step helpers and the answers they give, all from the app's own data (no Gemini)
import type { AppData, Branch, Member, OrgEvent, EventMark, TaskCode } from '@/types'
import { parseTime, workDates } from '@/services/aiDemoEvents'
import { addDays, readingBranchForDate, startOfWeek } from '@/utils/date'
import { eventIncludesBranch } from '@/utils/eventScope'
import { computeScores, STATUS_META } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { allClasses, allMembers, firstYear, liveYear, membersInYear, schoolYearLabel, schoolYearRange } from '@/utils/schoolYear'

/** "tối mai 7h", "CN này 19:30", "20/12 và 27/12", "mỗi Chủ nhật đến hết tháng 2" → the days and, when given, the hour */
export function parseWhen(text: string, today: string): { dates: string[]; time: string | null } | { error: string } {
  const n = normalizeVi(text)
  const r = /^(mai|ngay mai)\b/.test(n) && !/\d\/\d|moi |hang /.test(n) ? { dates: [addDays(today, 1)] } : /hom qua/.test(n) ? { dates: [addDays(today, -1)] } : workDates(n, today)
  return 'error' in r ? r : { dates: r.dates, time: parseTime(n) }
}

/** The branches a text names: "Ấu, Thiếu" or "ngành Ấu Nhi và Nghĩa Sĩ" */
export function branchesIn(text: string, branches: Branch[]): string[] {
  const n = ` ${normalizeVi(text).replace(/[^a-z0-9]+/g, ' ')} `
  return branches.filter(b => { const name = normalizeVi(b.name); return n.includes(` ${name} `) || n.includes(` ${name.split(' ')[0]} `) }).map(b => b.id)
}

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`

/** One person's class, attendance and points of every school year, then what they did last */
export function personAnswer(member: Member, data: AppData, today: string): string {
  const lines = [`👤 ${member.fullName}${member.active ? '' : ' (đã nghỉ)'}`]
  const branch = (id: string) => data.branches.find(b => b.id === id)?.name ?? ''
  let latest: ReturnType<typeof computeScores>[number]['sessions'] = []
  for (let y = liveYear(data, today); y >= firstYear(data, today); y--) {
    const then = membersInYear(data, y, today).find(m => m.id === member.id)
    const s = computeScores(data, { ...schoolYearRange(y), today }).find(x => x.member.id === member.id)
    if (!then && !s?.sessions.length) continue
    const at = then ?? member
    const cls = allClasses(data).find(c => c.id === at.classId)?.name ?? `${branch(at.branchId)}, chưa xếp lớp`
    lines.push(`\n📅 ${schoolYearLabel(y)} · ${cls}`)
    lines.push(s?.sessions.length
      ? `${s.points} điểm · ✅ ${s.present} có mặt · ⏰ ${s.late} trễ · 🟡 ${s.excused} có phép · ❌ ${s.absent} vắng${s.substitutes ? ` · 🤝 ${s.substitutes} làm thay/hỗ trợ` : ''}`
      : 'Chưa có buổi nào.')
    if (latest.length < 5) latest = [...latest, ...(s?.sessions ?? [])].slice(0, 5)
  }
  if (latest.length) lines.push(`\nGần đây:\n${latest.map(x => `• ${dm(x.schedule.date)} ${x.schedule.taskName}: ${x.status ? STATUS_META[x.status].label : 'chưa điểm danh'}${x.isSubstitute ? ' (hỗ trợ)' : ''}`).join('\n')}`)
  return lines.join('\n')
}

/** People a typed name points to, those who left included: a whole-word match first */
export function findPeople(name: string, data: AppData): Member[] {
  const q = normalizeVi(name).replace(/\s+/g, ' ')
  if (q.length < 2) return []
  const all = allMembers(data)
  const exact = all.filter(m => normalizeVi(m.fullName) === q)
  if (exact.length) return exact
  return all.filter(m => ` ${normalizeVi(m.fullName)} `.includes(` ${q} `))
}

// ── 🙋 Xếp người ─────────────────────────────────────────────────────────────
export const ASSIGN_TASKS: TaskCode[] = ['ICE_CREAM', 'OFFICE_DUTY', 'READING']
export type Candidate = { member: Member; count: number; last: string | null; busy: boolean }

/** The next day of this job the branch has nobody entered for yet; null = none in the coming weeks */
export function nextOpenDate(data: AppData, code: TaskCode, branchId: string, today: string): string | null {
  const task = data.taskTypes.find(t => t.code === code)
  const fixed = data.taskTypeBranchTimes.find(t => t.taskTypeId === task?.id && t.branchId === branchId)?.fixedDayOfWeek ?? 0
  for (let i = 0; i < 42; i++) {
    const d = addDays(today, i), weekday = new Date(`${d}T12:00:00Z`).getUTCDay()
    const due = code === 'READING' ? [1, 2, 4, 0].includes(weekday) && readingBranchForDate(d, data.rotation, data.branches)?.id === branchId : weekday === fixed
    if (due && !data.schedules.some(s => s.date === d && s.taskCode === code && s.status !== 'CANCELLED' && (code === 'READING' || s.branchId === branchId))) return d
  }
  return null
}

/** Members of the branch, whoever did this job least in the 60 days before comes first; someone already busy that week comes last */
export function candidates(data: AppData, code: TaskCode, branchId: string, date: string): Candidate[] {
  const from = addDays(date, -60), week = startOfWeek(date), weekEnd = addDays(week, 6)
  const live = data.schedules.filter(s => s.status !== 'CANCELLED' && s.date >= from && s.date <= weekEnd)
  return data.members.filter(m => m.active && m.branchId === branchId).map(member => {
    const own = live.filter(s => s.assignees.some(a => a.memberId === member.id))
    const done = own.filter(s => s.taskCode === code && s.date < date).map(s => s.date).sort()
    return { member, count: done.length, last: done[done.length - 1] ?? null, busy: own.some(s => s.date >= week) }
  }).sort((a, b) => Number(a.busy) - Number(b.busy) || a.count - b.count || (a.last ?? '').localeCompare(b.last ?? '') || a.member.fullName.localeCompare(b.member.fullName, 'vi'))
}

/** Has the event begun (so its attendance can be taken)? One without an hour counts from the start of its day */
export const hasBegun = (date: string, time: string | null | undefined, now = Date.now()) => new Date(`${date}T${time ?? '00:00'}:00+07:00`).getTime() <= now

/** Members who may be marked as helpers: from branches outside the event */
export const outsidersOf = (event: Pick<OrgEvent, 'kind' | 'branchIds'>, members: Member[]) => members.filter(m => m.active && !eventIncludesBranch(event as OrgEvent, m.branchId))

/** Marks to write back and to take off so an event is as it was before `after` was saved; what others changed since is kept */
export function revertMarks(before: EventMark[], after: { memberId: string; status: string }[], now: EventMark[]): { restore: EventMark[]; remove: string[] } {
  const ours = after.filter(a => now.some(m => m.memberId === a.memberId && m.status === a.status)).map(a => a.memberId)
  return { restore: before.filter(m => ours.includes(m.memberId)), remove: ours.filter(id => !before.some(m => m.memberId === id)) }
}

// ── What a typed question needs ──────────────────────────────────────────────
export type AiTopics = { attendance: boolean; meetings: boolean; breakfast: boolean; assign: boolean }
/** Only the parts a question is about are sent to Gemini (people's attendance and meeting notes are private) */
export function topicsOf(message: string, history: { from: string; text: string }[] = []): AiTopics {
  const n = normalizeVi([...history.filter(h => h.from === 'user').slice(-3).map(h => h.text), message].join(' '))
  return {
    attendance: /(diem danh|vang\b|\bnghi\b|\btre\b|phep|co mat|di du|chuyen can|sieng|diem|bao cao|thong ke|tong ket|xep hang|khen|nhac nho|hoi tham|tham gia|tham du|cham chi|bao nhieu buoi|may buoi|ho tro)/.test(n),
    meetings: /(\bhop\b|tai lieu|bien ban|tom tat|can lam|han chot|noi dung)/.test(n),
    breakfast: /(an sang|\bmon\b|suat|\ban\s+(gi|pho|bun|banh|xoi)|thuc don)/.test(n),
    assign: /(xep|goi y|phan cong|ai nen|cong bang|chon|giao|it nhat|\blan\b|thay|luan phien|chia)/.test(n),
  }
}
