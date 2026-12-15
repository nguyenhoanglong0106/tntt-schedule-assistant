import type { AppData, AttendanceStatus, Checkin, Member, Profile, Schedule } from '@/types'
import { addDays } from './date'
import { eventIncludesBranch } from './eventScope'
import { canEditBranch } from './roles'
import { allClasses, allMembers, membersInYear, membersOn, schoolYearOf } from './schoolYear'

export const STATUS_META: Record<AttendanceStatus, { label: string; short: string; icon: string; color: string }> = {
  PRESENT: { label: 'Có mặt', short: 'Có mặt', icon: '✅', color: '#16a34a' },
  LATE: { label: 'Đi trễ', short: 'Trễ', icon: '⏰', color: '#d97706' },
  EXCUSED: { label: 'Vắng có phép', short: 'Có phép', icon: '🟡', color: '#ca8a04' },
  ABSENT: { label: 'Vắng không phép', short: 'Vắng', icon: '❌', color: '#dc2626' },
}
export const POINTS: Record<AttendanceStatus, number> = { PRESENT: 10, LATE: 5, EXCUSED: 0, ABSENT: -5 }
/** Coming in someone else's place */
export const SUBSTITUTE_POINTS: Record<'PRESENT' | 'LATE', number> = { PRESENT: 12, LATE: 5 }
/** Người hỗ trợ công tác ngoài phạm vi ngành; chỉ có mặt/đi trễ mới nhận điểm */
export const WORK_HELPER_POINTS: Record<'PRESENT' | 'LATE', number> = { PRESENT: 10, LATE: 5 }

export type Period = 'month' | 'schoolYear' | 'year'
export const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'Tháng này' }, { id: 'schoolYear', label: 'Năm học' }, { id: 'year', label: 'Năm nay' },
]
/** TNTT school year runs 01/09 → 31/08 */
export function periodRange(period: Period, today: string): { from: string; to: string; label: string } {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  if (period === 'month') { const from = `${today.slice(0, 7)}-01`; return { from, to: addDays(`${y + (m === 12 ? 1 : 0)}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1), label: `Tháng ${m}/${y}` } }
  if (period === 'year') return { from: `${y}-01-01`, to: `${y}-12-31`, label: `Năm ${y}` }
  const start = m >= 9 ? y : y - 1
  return { from: `${start}-09-01`, to: `${start + 1}-08-31`, label: `Năm học ${start}–${start + 1}` }
}

export const timeOf = (s: Schedule, data: AppData) => s.startTime ?? data.taskTypeBranchTimes.find(t => t.taskTypeId === s.taskTypeId && t.branchId === s.branchId)?.startTime ?? null

/** Has the schedule started (VN time)? Schedules without a time count from the start of their day */
export function hasStarted(s: Schedule, data: AppData, now = new Date()) {
  const t = timeOf(s, data) ?? '00:00'
  return new Date(`${s.date}T${t.slice(0, 5)}:00+07:00`).getTime() <= now.getTime()
}

export const canMark = (s: Schedule, profile: Profile) => canEditBranch(profile, s.branchId)

/** A task given to a whole class, or to the whole branch (nobody picked), is marked person by person */
/** Task types no longer scheduled by branches: Vệ sinh Nhà Giáo Lý became a công tác of the whole Đoàn (Dec 2026).
 *  Their past schedules keep their attendance and points but leave the Công tác tab, week copying and new schedules. */
export const RETIRED_TASK_CODES: string[] = ['CLEANING']
export const isRetiredTask = (code: string) => RETIRED_TASK_CODES.includes(code)

export const isGroupTask =(s: Schedule) => !s.assignees.length || s.assignees.some(a => a.type === 'CLASS')

/** Group members of a schedule, one entry per person: everyone in an assigned class, or the whole branch when nobody was picked */
export function groupMembersOf(s: Schedule, data: AppData): { member: Member; group: string }[] {
  const active = membersOn(data, s.date).filter(m => m.active && m.branchId === s.branchId)
  const className = (id?: string | null) => allClasses(data).find(c => c.id === id)?.name ?? 'Chưa xếp lớp'
  if (!s.assignees.length) return active.map(member => ({ member, group: className(member.classId) }))
  return s.assignees.filter(a => a.type === 'CLASS').flatMap(a => active.filter(m => m.classId === a.classId).map(member => ({ member, group: a.label })))
}

/** Is there anyone to mark? Named people, or members in the assigned class / branch */
export const hasPeople = (s: Schedule, data: AppData) => s.assignees.length > 0 || data.members.some(m => m.active && m.branchId === s.branchId)

/** Started, not cancelled, has someone to mark, within the last `days` days and not marked yet */
export function pendingAttendance(data: AppData, profile: Profile, today: string, days = 30) {
  const marked = new Set(data.attendance.map(a => a.scheduleId))
  const from = addDays(today, -days)
  return data.schedules
    // Vệ sinh moved to the Đoàn's công tác: its old schedules are no longer asked to be marked
    .filter(s => s.date >= from && s.date <= today && s.status !== 'CANCELLED' && !isRetiredTask(s.taskCode) && hasPeople(s, data) && !marked.has(s.id) && canMark(s, profile) && hasStarted(s, data))
    .sort((a, b) => b.date.localeCompare(a.date) || (timeOf(b, data) ?? '').localeCompare(timeOf(a, data) ?? ''))
}

// ── Self check-in (thư ký login) ──────────────────────────────────────────────────────────────
// Same rules as self_check_in() on the server: the day of the schedule, from an hour before its start
export const CHECKIN_OPENS_BEFORE_MIN = 60
export function checkinOpensAt(s: Schedule, data: AppData): Date {
  const t = timeOf(s, data) ?? '00:00'
  return new Date(new Date(`${s.date}T${t.slice(0, 5)}:00+07:00`).getTime() - CHECKIN_OPENS_BEFORE_MIN * 60_000)
}
export type CheckinWindow = 'open' | 'notYet' | 'closed'
export function checkinWindow(s: Schedule, data: AppData, today: string, now = new Date()): CheckinWindow {
  if (s.status === 'CANCELLED' || s.date !== today) return 'closed'
  return now.getTime() >= checkinOpensAt(s, data).getTime() ? 'open' : 'notYet'
}
/** HH:MM in VN time */
export const vnTime = (d: Date | string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d))

/** Who the schedule is for, one entry per person: named members, then everyone in an assigned class / the whole branch */
export function expectedPeople(s: Schedule, data: AppData): { member: Member; group: string }[] {
  const out: { member: Member; group: string }[] = []; const seen = new Set<string>()
  for (const a of s.assignees) {
    const m = a.type === 'MEMBER' && a.memberId ? data.members.find(x => x.id === a.memberId && x.active) : undefined
    if (m && !seen.has(m.id)) { seen.add(m.id); out.push({ member: m, group: '' }) }
  }
  for (const g of groupMembersOf(s, data)) if (!seen.has(g.member.id)) { seen.add(g.member.id); out.push(g) }
  return out
}

/** 'confirmed' once the leader marked the person present / late (or as a substitute); 'pending' while a check-in waits */
export function checkinStatus(s: Schedule, data: AppData, memberId: string): 'confirmed' | 'pending' | 'none' {
  if (data.attendance.some(a => a.scheduleId === s.id && a.memberId === memberId && (a.status === 'PRESENT' || a.status === 'LATE'))) return 'confirmed'
  return (data.checkins ?? []).some(c => c.scheduleId === s.id && c.memberId === memberId) ? 'pending' : 'none'
}

/** Schedules the user can mark that have self check-ins waiting for review, newest first */
export function pendingCheckins(data: AppData, profile: Profile) {
  const out: { schedule: Schedule; checkins: Checkin[] }[] = []
  for (const s of data.schedules) {
    if (!canMark(s, profile)) continue
    const checkins = (data.checkins ?? []).filter(c => c.scheduleId === s.id)
    if (checkins.length) out.push({ schedule: s, checkins })
  }
  return out.sort((a, b) => b.schedule.date.localeCompare(a.schedule.date) || (timeOf(b.schedule, data) ?? '').localeCompare(timeOf(a.schedule, data) ?? ''))
}

export type Session = { schedule: Schedule; status: AttendanceStatus | null; isSubstitute: boolean; points: number }
export type MemberScore = {
  member: Member; points: number; rate: number | null; assigned: number; marked: number; unmarked: number
  present: number; late: number; excused: number; absent: number; substitutes: number; sessions: Session[]; badges: string[]
}

export function computeScores(data: AppData, opts: { from: string; to: string; branchId?: string | null; today: string }): MemberScore[] {
  // Only what has already happened counts; future assignments are neither credit nor "chưa điểm danh"
  const to = opts.to < opts.today ? opts.to : opts.today
  const schedules = data.schedules.filter(s => s.date >= opts.from && s.date <= to && s.status !== 'CANCELLED')
  const byId = new Map(schedules.map(s => [s.id, s]))
  const rows = data.attendance.filter(a => byId.has(a.scheduleId))
  // Branch and class are those of the school year: a task is matched with the class of its own day, and a person is
  // listed under the last class they had in the period. Someone who changed branch meanwhile keeps all their points.
  const views = new Map<number, Map<string, Member>>()
  const inYear = (year: number) => { let v = views.get(year); if (!v) views.set(year, v = new Map(membersInYear(data, year, opts.today).map(m => [m.id, m]))); return v }
  const lastYear = schoolYearOf(to), firstYear = schoolYearOf(opts.from)
  const inPeriod = (id: string) => { for (let y = lastYear; y >= firstYear; y--) { const m = inYear(y).get(id); if (m) return m } return undefined }
  const members = allMembers(data).map(m => ({ member: inPeriod(m.id) ?? m, listed: !!inPeriod(m.id)?.active })).filter(x => !opts.branchId || x.member.branchId === opts.branchId)

  const scores = members.map<MemberScore & { listed: boolean }>(({ member, listed }) => {
    const sessions: Session[] = []
    for (const s of schedules) {
      const row = rows.find(r => r.scheduleId === s.id && r.memberId === member.id && !r.isSubstitute)
      if (s.assignees.some(a => a.memberId === member.id)) {
        sessions.push({ schedule: s, status: row?.status ?? null, isSubstitute: false, points: row ? POINTS[row.status] : 0 })
        continue
      }
      // Marked by name: it counts even after the person moved class or was taken off the assignment, because they took part then
      if (row) { sessions.push({ schedule: s, status: row.status, isSubstitute: false, points: POINTS[row.status] }); continue }
      // Class / whole-branch tasks count per person, but only once marked: an unmarked branch activity
      // would otherwise show as "chưa điểm danh" for everyone. Older class-level marks apply to each member.
      const then = inYear(schoolYearOf(s.date)).get(member.id)
      const inClass = !!then?.active && s.assignees.some(a => a.type === 'CLASS' && a.classId && a.classId === then.classId)
      const inBranch = !s.assignees.length && !!then?.active && s.branchId === then.branchId
      if (!inClass && !inBranch) continue
      const groupRow = inClass ? rows.find(r => r.scheduleId === s.id && r.classId === then!.classId && !r.isSubstitute) : undefined
      if (groupRow) sessions.push({ schedule: s, status: groupRow.status, isSubstitute: false, points: POINTS[groupRow.status] })
    }
    for (const r of rows) {
      if (r.memberId !== member.id || !r.isSubstitute) continue
      const st = r.status === 'LATE' ? 'LATE' : 'PRESENT'
      sessions.push({ schedule: byId.get(r.scheduleId)!, status: st, isSubstitute: true, points: SUBSTITUTE_POINTS[st] })
    }
    // Work-event attendance also earns ordinary diligence points. People from another
    // branch helping at a scoped event earn only the helper rates and are not absentees.
    const orgEvents = new Map((data.orgEvents??[]).map(event=>[event.id,event]))
    for (const mark of data.orgMarks??[]) {
      if (mark.memberId!==member.id) continue
      const event=orgEvents.get(mark.eventId)
      if (!event||event.kind!== 'WORK') continue
      if (event.date<opts.from||event.date>to) continue
      const isHelper=!eventIncludesBranch(event,mark.branchId)
      if (isHelper&&(mark.status==='EXCUSED'||mark.status==='ABSENT')) continue
      const st: AttendanceStatus=mark.status
      const points=isHelper
        ? (st==='LATE'?WORK_HELPER_POINTS.LATE:st==='PRESENT'?WORK_HELPER_POINTS.PRESENT:0)
        : POINTS[st]
      sessions.push({
        schedule:{id:`org-work:${event.id}:${mark.memberId}`,taskTypeId:'',taskCode:'ORG_WORK',taskName:event.title,taskIcon:isHelper?'🤝':'🛠️',branchId:mark.branchId,date:event.date,status:'COMPLETED',assignees:[],reminderOffsets:[]},
        status:st,isSubstitute:isHelper,points,
      })
    }
    sessions.sort((a, b) => b.schedule.date.localeCompare(a.schedule.date))
    const own = sessions.filter(x => !x.isSubstitute)
    const count = (st: AttendanceStatus) => own.filter(x => x.status === st).length
    const present = count('PRESENT'), late = count('LATE'), excused = count('EXCUSED'), absent = count('ABSENT')
    const marked = present + late + excused + absent
    const substitutes = sessions.length - own.length
    const badges: string[] = []
    if (marked >= 3 && absent === 0 && excused === 0) badges.push('💯 Chưa vắng buổi nào')
    if (present >= 5 && late === 0) badges.push('⏱️ Luôn đúng giờ')
    if (substitutes >= 2) badges.push('🤝 Hay làm thay')
    return {
      listed, member, sessions, present, late, excused, absent, marked, substitutes, badges,
      assigned: own.length, unmarked: own.length - marked,
      points: sessions.reduce((t, x) => t + x.points, 0),
      rate: marked ? (present + late) / marked : null,
    }
  })
  // People who left are only listed for a period they took part in
  return scores.filter(s => s.listed || s.sessions.length).map(({ listed: _, ...s }) => s).sort((a, b) => b.points - a.points || (b.rate ?? -1) - (a.rate ?? -1) || a.member.fullName.localeCompare(b.member.fullName, 'vi'))
}
