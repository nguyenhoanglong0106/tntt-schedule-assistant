import type { AttendanceChange } from '@/services/dataService'
import type { AttendanceStatus } from '@/types'
import { STATUS_META } from '@/utils/kpi'

/** One save: who saved, when, and the people whose mark it changed */
export interface HistorySave { by: string; at: string; changes: AttendanceChange[] }

/** The history comes newest first, one row per person; rows of one save share its time and author */
export function groupHistory(changes: AttendanceChange[]): HistorySave[] {
  const out: HistorySave[] = []
  for (const c of changes) {
    const by = c.by ?? 'Không rõ'
    const last = out[out.length - 1]
    if (last && last.at === c.at && last.by === by) last.changes.push(c)
    else out.push({ by, at: c.at, changes: [c] })
  }
  return out
}

const mark = (s: AttendanceStatus | null, sub: boolean | null) => s ? `${STATUS_META[s]?.icon ?? ''} ${STATUS_META[s]?.short ?? s}${sub ? ' (làm thay)' : ''}`.trim() : ''

/** "Vắng → Có mặt", "điểm Trễ", "bỏ khỏi danh sách (trước: Có mặt)" */
export function describeChange(c: AttendanceChange): string {
  if (!c.oldStatus) return `điểm ${mark(c.newStatus, c.newSubstitute)}`
  if (!c.newStatus) return `bỏ khỏi danh sách (trước: ${mark(c.oldStatus, c.oldSubstitute)})`
  return `${mark(c.oldStatus, c.oldSubstitute)} → ${mark(c.newStatus, c.newSubstitute)}`
}

const fmt = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false })
/** "08:20 11/12", Vietnam time whatever the phone's zone */
export function historyTime(at: string): string {
  const p = Object.fromEntries(fmt.formatToParts(new Date(at)).map(x => [x.type, x.value]))
  return `${p.hour}:${p.minute} ${p.day}/${p.month}`
}
