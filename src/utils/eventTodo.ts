import type { EventMark, OrgEvent } from '@/types'
import { addDays } from './date'

const VN = 7 * 3600_000
/**
 * Công tác and meetings of the last 30 days nobody has marked yet, newest first. A công tác with a start time
 * counts from that time on, so this evening's work is not asked for in the morning.
 */
export function eventsToMark(events: OrgEvent[], marks: EventMark[], now = Date.now()): OrgEvent[] {
  const vn = new Date(now + VN).toISOString(), today = vn.slice(0, 10), time = vn.slice(11, 16), from = addDays(today, -30)
  const marked = new Set(marks.map(m => m.eventId))
  return events
    .filter(e => e.date >= from && e.date <= today && !marked.has(e.id) && !(e.date === today && e.startTime && e.startTime > time))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTime ?? '').localeCompare(a.startTime ?? ''))
}
