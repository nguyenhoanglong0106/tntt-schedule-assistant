import { ref } from 'vue'
import { saveAttendance, type Mark } from '@/services/dataService'
import type { AppData } from '@/types'

// Attendance saved without signal (church basements…) waits here and is sent once the phone is back online.
// One entry per schedule: re-marking the same schedule offline just replaces the waiting rows.
type Rows = Mark[]
// checkins: the self check-ins the leader reviewed in that save; removed once it is sent
// seen: the server's marks the list showed when first opened; only those can be taken off by this save
type Outbox = Record<string, { rows: Rows; queuedAt: string; checkins?: string[]; seen?: Rows }>
const KEY = 'tntt-attendance-outbox-v1'
const SAVE_TIMEOUT = 15_000

function read(): Outbox {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} }
}
function write(o: Outbox) {
  try { localStorage.setItem(KEY, JSON.stringify(o)) } catch { /* storage full/blocked: the entry stays in memory only */ }
  outboxIds.value = Object.keys(o)
}

/** Schedule ids whose attendance is waiting to be sent */
export const outboxIds = ref<string[]>(Object.keys(read()))
/** Set when the server refused a waiting save, so the user knows to mark it again */
export const outboxError = ref('')

/** No signal, a dropped request or a request that hangs on weak signal; server rejections are not network errors */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const msg = String((e as any)?.message ?? e ?? '')
  return e instanceof TypeError || /Failed to fetch|Load failed|NetworkError|network|timed out|hết thời gian/i.test(msg)
}

/** A newer list of the same schedule replaces a waiting one, but whoever was changed in the waiting one still counts as changed
 *  (re-opened, the list showed the waiting marks, so leaving them as they were is not "untouched") */
function keepChanged(rows: Rows, prev?: Rows): Rows {
  if (!prev?.length) return rows
  const changed = new Set(prev.filter(r => r.changed ?? true).map(r => r.memberId ?? r.classId))
  return rows.map(r => changed.has(r.memberId ?? r.classId) ? { ...r, changed: true } : r)
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Request timed out')), SAVE_TIMEOUT))])
}

/** Sends now when possible; returns 'queued' when there is no signal so the caller can tell the user */
export async function saveAttendanceOrQueue(scheduleId: string, rows: Rows, checkins: string[] = [], seen: Rows = []): Promise<'sent' | 'queued'> {
  if (!navigator.onLine) { queue(scheduleId, rows, checkins, seen); return 'queued' }
  // A save still waiting for this schedule is superseded below; the check-ins it settled must still go.
  // The list was then showing that waiting save, not the server: what the server had is the waiting save's seen.
  const waiting = read()[scheduleId]
  try {
    await withTimeout(saveAttendance(scheduleId, keepChanged(rows, waiting?.rows), [...new Set([...(waiting?.checkins ?? []), ...checkins])], waiting?.seen ?? seen))
  } catch (e) {
    if (!isNetworkError(e)) throw e
    queue(scheduleId, rows, checkins, seen); return 'queued'
  }
  // A newer save supersedes anything still waiting for this schedule
  const o = read(); if (o[scheduleId]) { delete o[scheduleId]; write(o) }
  return 'sent'
}

function queue(scheduleId: string, rows: Rows, checkins: string[], seen: Rows) {
  // Re-marking while still offline: the check-ins settled by the earlier save are hidden by now, so keep them too,
  // and the list showed the earlier waiting save, so keep what the server had when it was first opened
  const o = read(); const prev = o[scheduleId]; const settled = [...new Set([...(prev?.checkins ?? []), ...checkins])]
  o[scheduleId] = { rows: keepChanged(rows, prev?.rows), queuedAt: new Date().toISOString(), checkins: settled, seen: prev ? prev.seen ?? [] : seen }; write(o)
}

/** Shows waiting saves as already marked, so the lists and KPI match what the user entered */
export function applyOutbox(data: AppData): AppData {
  const o = read(); const ids = Object.keys(o)
  if (!ids.length) return data
  const settled = new Set(ids.flatMap(id => o[id].checkins ?? []))
  return {
    ...data,
    checkins: (data.checkins ?? []).filter(c => !settled.has(c.id)),
    attendance: [...data.attendance.filter(a => !o[a.scheduleId]), ...ids.flatMap(id => o[id].rows.map(({ changed: _, ...r }) => ({ ...r, scheduleId: id })))],
    schedules: data.schedules.map(s => o[s.id] && s.status !== 'CANCELLED' ? { ...s, status: 'COMPLETED' as const } : s),
  }
}

let flushing: Promise<number> | null = null
/** Sends every waiting save; stops at the first network failure and keeps the rest for next time. Returns how many were sent. */
export function flushOutbox(): Promise<number> {
  return flushing ??= (async () => {
    let sent = 0
    try {
      for (const [id, entry] of Object.entries(read())) {
        if (!navigator.onLine) break
        let ok = true
        try { await withTimeout(saveAttendance(id, entry.rows, entry.checkins ?? [], entry.seen ?? [])) } catch (e: any) {
          if (isNetworkError(e)) break
          // The server refused it (schedule deleted, no permission…): retrying forever would not help
          ok = false
          console.error('[attendanceOutbox] dropped', id, e)
          outboxError.value = `Một buổi điểm danh chờ gửi bị máy chủ từ chối (${e?.message ?? 'lỗi không rõ'}). Vui lòng điểm danh lại buổi đó.`
        }
        const o = read()
        // Only drop it if it was not re-marked while this request was in flight
        if (o[id]?.queuedAt === entry.queuedAt) { delete o[id]; write(o) }
        if (ok) sent++
      }
    } finally { flushing = null }
    return sent
  })()
}
