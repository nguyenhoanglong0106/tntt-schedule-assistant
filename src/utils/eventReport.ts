import type { AttendanceStatus, Branch, EventKind, EventMark, OrgEvent } from '@/types'
import { STATUS_META } from './kpi'

export const EVENT_KIND: Record<EventKind, { label: string; icon: string; color: string }> = {
  MEETING: { label: 'Họp', icon: '🗣️', color: '#4f46e5' },
  WORK: { label: 'Công tác', icon: '🛠️', color: '#0d9488' },
}

/** Came (on time or late) */
export const attended = (s: AttendanceStatus) => s === 'PRESENT' || s === 'LATE'

export interface Tally { total: number; PRESENT: number; LATE: number; EXCUSED: number; ABSENT: number }
const empty = (): Tally => ({ total: 0, PRESENT: 0, LATE: 0, EXCUSED: 0, ABSENT: 0 })
export function tally(marks: EventMark[]): Tally {
  const t = empty()
  for (const m of marks) { t.total++; t[m.status]++ }
  return t
}
/** Share of marks that came; null when nobody was marked */
export const rate = (t: Tally) => (t.total ? (t.PRESENT + t.LATE) / t.total : null)

export const inRange = (events: OrgEvent[], from: string, to: string) => events.filter(e => e.date >= from && e.date <= to)

export interface BranchRow { branch: Branch; events: number; tally: Tally; meeting: Tally; work: Tally }
/** Per branch: how many events it was marked in and how its members attended, split by meeting / work */
export function byBranch(events: OrgEvent[], marks: EventMark[], branches: Branch[]): BranchRow[] {
  const kindOf = new Map(events.map(e => [e.id, e.kind]))
  const mine = marks.filter(m => kindOf.has(m.eventId))
  return branches.map(branch => {
    const own = mine.filter(m => m.branchId === branch.id)
    return {
      branch, events: new Set(own.map(m => m.eventId)).size, tally: tally(own),
      meeting: tally(own.filter(m => kindOf.get(m.eventId) === 'MEETING')), work: tally(own.filter(m => kindOf.get(m.eventId) === 'WORK')),
    }
  })
}

export interface PersonRow { memberId: string; name: string; branchId: string; tally: Tally; meeting: Tally; work: Tally }
/** Per member, in branch order then best attendance first. A member who changed branch is listed under their latest one. */
export function byPerson(events: OrgEvent[], marks: EventMark[], branches: Branch[]): PersonRow[] {
  const ev = new Map(events.map(e => [e.id, e]))
  const rows = new Map<string, PersonRow & { lastDate: string }>()
  for (const m of marks) {
    const e = ev.get(m.eventId); if (!e) continue
    let r = rows.get(m.memberId)
    if (!r) rows.set(m.memberId, r = { memberId: m.memberId, name: m.memberName, branchId: m.branchId, tally: empty(), meeting: empty(), work: empty(), lastDate: e.date })
    if (e.date >= r.lastDate) { r.lastDate = e.date; r.branchId = m.branchId }
    for (const t of [r.tally, e.kind === 'MEETING' ? r.meeting : r.work]) { t.total++; t[m.status]++ }
  }
  const order = new Map(branches.map((b, i) => [b.id, i]))
  return [...rows.values()]
    .map(({ lastDate: _, ...r }) => r)
    .sort((a, b) => (order.get(a.branchId) ?? 99) - (order.get(b.branchId) ?? 99) || (rate(b.tally) ?? 0) - (rate(a.tally) ?? 0) || b.tally.total - a.tally.total || a.name.localeCompare(b.name, 'vi'))
}

// ── Nghỉ công tác nhiều ─────────────────────────────────────────────────────
/** Missing this many công tác in one calendar month raises a warning */
export const ABSENCE_LIMIT = 3
/** Did not come, with or without permission */
export const missed = (s: AttendanceStatus) => s === 'ABSENT' || s === 'EXCUSED'

export interface AbsenceWarning { month: string; memberId: string; name: string; branchId: string; absent: number; excused: number; dates: string[] }
/** Members who missed at least `limit` công tác in a month (YYYY-MM), month by month, most missed first */
export function absenceWarnings(events: OrgEvent[], marks: EventMark[], limit = ABSENCE_LIMIT): AbsenceWarning[] {
  const work = new Map(events.filter(e => e.kind === 'WORK').map(e => [e.id, e]))
  const rows = new Map<string, AbsenceWarning>()
  for (const m of marks) {
    const e = work.get(m.eventId); if (!e || !missed(m.status)) continue
    const month = e.date.slice(0, 7), key = `${month}|${m.memberId}`
    let r = rows.get(key)
    if (!r) rows.set(key, r = { month, memberId: m.memberId, name: m.memberName, branchId: m.branchId, absent: 0, excused: 0, dates: [] })
    if (m.status === 'ABSENT') r.absent++; else r.excused++
    r.dates.push(e.date)
    // Listed under the branch of their latest absence that month
    if (e.date >= r.dates.reduce((a, b) => (a > b ? a : b))) r.branchId = m.branchId
  }
  return [...rows.values()]
    .filter(r => r.absent + r.excused >= limit)
    .map(r => ({ ...r, dates: [...r.dates].sort() }))
    .sort((a, b) => a.month.localeCompare(b.month) || b.absent + b.excused - (a.absent + a.excused) || b.absent - a.absent || a.name.localeCompare(b.name, 'vi'))
}

/** How many công tác this member missed in the event's month, counting this event as `status` */
export function monthMisses(event: OrgEvent, memberId: string, status: AttendanceStatus | null, events: OrgEvent[], marks: EventMark[]): number {
  if (event.kind !== 'WORK') return 0
  const month = event.date.slice(0, 7)
  const others = new Set(events.filter(e => e.kind === 'WORK' && e.id !== event.id && e.date.startsWith(month)).map(e => e.id))
  return marks.filter(m => m.memberId === memberId && others.has(m.eventId) && missed(m.status)).length + (status && missed(status) ? 1 : 0)
}

// ── Excel ──────────────────────────────────────────────────────────────────
const ORG = 'Đoàn TNTT Đaminh Savio – Giáo xứ Bắc Thần'
const WEEKDAY = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy']
const HEAD = { fontWeight: 'bold', backgroundColor: '#1D4ED8', textColor: '#FFFFFF', align: 'center', alignVertical: 'center', height: 24, borderColor: '#CBD5E1', borderStyle: 'thin', wrap: true } as const
const CELL = { borderColor: '#E2E8F0', borderStyle: 'thin', alignVertical: 'top' } as const
const NUM = { type: Number, ...CELL, align: 'center' as const }
const BOLD = { fontWeight: 'bold' as const }
const title = (text: string, span: number) => [{ value: text, fontWeight: 'bold' as const, fontSize: 14, textColor: '#B91C1C', columnSpan: span, height: 28, alignVertical: 'center' as const }]
const head = (labels: string[]) => labels.map(value => ({ value, ...HEAD }))
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const dateCell = (d: string) => ({ value: new Date(`${d}T00:00:00Z`), type: Date, format: 'dd/mm/yyyy', ...CELL })
const rateCell = (t: Tally, extra = {}) => { const r = rate(t); return r === null ? { value: '—', ...CELL, align: 'center' as const } : { ...NUM, value: r, format: '0%', ...extra } }
/** "8/10": came out of marked */
const ratio = (t: Tally) => (t.total ? `${t.PRESENT + t.LATE}/${t.total}` : '—')

export async function exportEventsExcel(allEvents: OrgEvent[], allMarks: EventMark[], branches: Branch[], from: string, to: string, label: string) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const events = inRange(allEvents, from, to).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  const ids = new Set(events.map(e => e.id))
  const marks = allMarks.filter(m => ids.has(m.eventId))
  const period = `${label} (${dmy(from)} – ${dmy(to)})`
  const branchName = (id: string) => branches.find(b => b.id === id)?.name ?? ''
  const order = new Map(branches.map((b, i) => [b.id, i]))
  const kind = (e: OrgEvent) => `${EVENT_KIND[e.kind].icon} ${EVENT_KIND[e.kind].label}`

  // Sheet 1: one row per event, with how many came in each branch
  const sheet1 = [
    title(`DANH SÁCH BUỔI HỌP & CÔNG TÁC – ${period}`, 6 + branches.length + 2),
    head(['STT', 'Ngày', 'Thứ', 'Loại', 'Tên buổi', ...branches.map(b => `${b.name}\n(có mặt/tổng)`), 'Tổng', 'Tỉ lệ', 'Ghi chú']),
    ...events.map((e, i) => {
      const own = marks.filter(m => m.eventId === e.id), all = tally(own)
      return [
        { ...NUM, value: i + 1 }, dateCell(e.date), { value: WEEKDAY[new Date(`${e.date}T12:00:00Z`).getUTCDay()], ...CELL },
        { value: kind(e), ...CELL }, { value: e.title, ...CELL, ...BOLD, wrap: true },
        ...branches.map(b => ({ value: ratio(tally(own.filter(m => m.branchId === b.id))), ...CELL, align: 'center' as const })),
        { value: all.total ? ratio(all) : 'Chưa điểm danh', ...CELL, align: 'center' as const, ...BOLD }, rateCell(all), { value: e.notes ?? '', ...CELL, wrap: true },
      ]
    }),
  ]

  // Sheet 2: every mark
  const evById = new Map(events.map(e => [e.id, e]))
  const detail = marks
    .map(m => ({ m, e: evById.get(m.eventId)! }))
    .sort((x, y) => x.e.date.localeCompare(y.e.date) || x.e.createdAt.localeCompare(y.e.createdAt) || (order.get(x.m.branchId) ?? 99) - (order.get(y.m.branchId) ?? 99) || x.m.memberName.localeCompare(y.m.memberName, 'vi'))
  const sheet2 = [
    title(`CHI TIẾT ĐIỂM DANH – ${period}`, 7),
    head(['STT', 'Ngày', 'Loại', 'Tên buổi', 'Ngành', 'Họ tên', 'Điểm danh']),
    ...detail.map(({ m, e }, i) => [
      { ...NUM, value: i + 1 }, dateCell(e.date), { value: kind(e), ...CELL }, { value: e.title, ...CELL },
      { value: branchName(m.branchId), ...CELL }, { value: m.memberName, ...CELL },
      { value: `${STATUS_META[m.status].icon} ${STATUS_META[m.status].label}`, ...CELL, textColor: STATUS_META[m.status].color.toUpperCase() },
    ]),
  ]

  // Sheet 3: per branch, plus the whole Đoàn
  const branchRows = byBranch(events, marks, branches)
  const whole = { events: new Set(marks.map(m => m.eventId)).size, tally: tally(marks), meeting: tally(marks.filter(m => evById.get(m.eventId)!.kind === 'MEETING')), work: tally(marks.filter(m => evById.get(m.eventId)!.kind === 'WORK')) }
  const branchLine = (name: string, r: Omit<BranchRow, 'branch'>, extra = {}) => [
    { value: name, ...CELL, ...BOLD, ...extra }, { ...NUM, value: r.events, ...extra }, { ...NUM, value: r.tally.total, ...extra },
    { ...NUM, value: r.tally.PRESENT, ...extra }, { ...NUM, value: r.tally.LATE, ...extra }, { ...NUM, value: r.tally.EXCUSED, ...extra }, { ...NUM, value: r.tally.ABSENT, ...extra },
    rateCell(r.tally, { ...BOLD, textColor: '#1D4ED8', ...extra }), rateCell(r.meeting, extra), rateCell(r.work, extra),
  ]
  const sheet3 = [
    title(`TỔNG HỢP THEO NGÀNH – ${period}`, 10),
    head(['Ngành', 'Số buổi', 'Lượt điểm danh', 'Có mặt', 'Đi trễ', 'Có phép', 'Vắng', 'Tỉ lệ tham dự', 'Tỉ lệ đi họp', 'Tỉ lệ đi công tác']),
    ...branchRows.map(r => branchLine(r.branch.name, r)),
    branchLine('Toàn Đoàn', whole, { backgroundColor: '#EFF6FF' }),
    [{ value: `Tỉ lệ tham dự = (Có mặt + Đi trễ) / Lượt điểm danh. Tổng số buổi trong kỳ: ${events.length} (${events.filter(e => e.kind === 'MEETING').length} buổi họp, ${events.filter(e => e.kind === 'WORK').length} buổi công tác).`, columnSpan: 10, textColor: '#64748B', fontSize: 10 }],
  ]

  // Sheet 4: per member
  const sheet4 = [
    title(`TỔNG HỢP THEO NGƯỜI – ${period}`, 11),
    head(['STT', 'Họ tên', 'Ngành', 'Số buổi', 'Có mặt', 'Đi trễ', 'Có phép', 'Vắng', 'Tỉ lệ tham dự', 'Đi họp\n(có mặt/tổng)', 'Đi công tác\n(có mặt/tổng)']),
    ...byPerson(events, marks, branches).map((p, i) => [
      { ...NUM, value: i + 1 }, { value: p.name, ...CELL, ...BOLD }, { value: branchName(p.branchId), ...CELL },
      { ...NUM, value: p.tally.total }, { ...NUM, value: p.tally.PRESENT }, { ...NUM, value: p.tally.LATE }, { ...NUM, value: p.tally.EXCUSED },
      { ...NUM, value: p.tally.ABSENT, ...(p.tally.ABSENT ? { textColor: '#DC2626' } : {}) },
      rateCell(p.tally, { ...BOLD, textColor: '#1D4ED8' }), { value: ratio(p.meeting), ...CELL, align: 'center' as const }, { value: ratio(p.work), ...CELL, align: 'center' as const },
    ]),
  ]

  // Sheet 5: who missed ABSENCE_LIMIT or more công tác in a month
  const warnings = absenceWarnings(events, marks)
  const sheet5 = [
    title(`NGHỈ CÔNG TÁC TỪ ${ABSENCE_LIMIT} LẦN/THÁNG – ${period}`, 7),
    head(['Tháng', 'Họ tên', 'Ngành', 'Số lần nghỉ', 'Vắng', 'Có phép', 'Các ngày nghỉ']),
    ...warnings.map(w => [
      { value: `${w.month.slice(5, 7)}/${w.month.slice(0, 4)}`, ...CELL, align: 'center' as const }, { value: w.name, ...CELL, ...BOLD }, { value: branchName(w.branchId), ...CELL },
      { ...NUM, value: w.absent + w.excused, ...BOLD, textColor: '#DC2626' }, { ...NUM, value: w.absent }, { ...NUM, value: w.excused },
      { value: w.dates.map(d => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(', '), ...CELL, wrap: true },
    ]),
    ...(warnings.length ? [] : [[{ value: `Không ai nghỉ công tác từ ${ABSENCE_LIMIT} lần trong một tháng.`, columnSpan: 7, textColor: '#16A34A' }]]),
  ]

  const W = (...w: number[]) => w.map(width => ({ width }))
  await writeXlsxFile([
    { sheet: 'Theo ngành', data: sheet3, stickyRowsCount: 2, columns: W(16, 9, 13, 9, 9, 9, 9, 13, 12, 14) },
    { sheet: 'Theo người', data: sheet4, stickyRowsCount: 2, columns: W(6, 28, 13, 9, 9, 9, 9, 9, 13, 14, 14) },
    { sheet: 'Cảnh báo nghỉ', data: sheet5, stickyRowsCount: 2, columns: W(10, 28, 13, 12, 8, 9, 30) },
    { sheet: 'Danh sách buổi', data: sheet1, stickyRowsCount: 2, columns: W(6, 12, 11, 13, 32, ...branches.map(() => 12), 10, 9, 30) },
    { sheet: 'Chi tiết điểm danh', data: sheet2, stickyRowsCount: 2, columns: W(7, 12, 13, 32, 13, 28, 20) },
  ]).toFile(`Diem-danh-hop-cong-tac_${from}_${to}.xlsx`)
}
