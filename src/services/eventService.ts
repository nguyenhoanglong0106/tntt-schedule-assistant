import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import type { AttendanceStatus, EventKind, EventMark, OrgEvent } from '@/types'
import { addMonths } from '@/utils/date'

// ── Demo mode: events and marks live in localStorage ─────────────────────────
const DEMO_KEY = 'tntt-demo-events-v1'
type DemoStore = { events: OrgEvent[]; marks: EventMark[] }
// Older demo events had a single branchId
const readDemo = (): DemoStore => { try { const d = JSON.parse(localStorage.getItem(DEMO_KEY) ?? ''); for (const e of d.events) e.branchIds ??= e.branchId ? [e.branchId] : null; return d } catch { return { events: [], marks: [] } } }
const writeDemo = (d: DemoStore) => localStorage.setItem(DEMO_KEY, JSON.stringify(d))

// A request returns at most 1000 rows; a year of events across five branches is several thousand marks
const EVENT_COLS = 'id,kind,title,event_date,start_time,notes,created_at,meeting_id,branch_ids'
const toEvent = (e: any): OrgEvent => ({ id: e.id, kind: e.kind, title: e.title, date: e.event_date, startTime: e.start_time?.slice(0,5) ?? null, notes: e.notes, createdAt: e.created_at, meetingId: e.meeting_id ?? null, branchIds: e.branch_ids ?? null })
const PAGE = 1000
async function allMarks(): Promise<any[]> {
  const out: any[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase!.from('org_event_attendance')
      .select('event_id,member_id,branch_id,status,members(full_name)')
      .order('event_id').order('member_id').range(from, from + PAGE - 1)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return out
  }
}

/** Every event, newest first, with every mark */
export async function listEvents(): Promise<{ events: OrgEvent[]; marks: EventMark[] }> {
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo()
    return { events: [...d.events].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), marks: d.marks }
  }
  const [eventsR, marks] = await Promise.all([
    supabase.from('org_events').select(EVENT_COLS).order('event_date', { ascending: false }).order('created_at', { ascending: false }),
    allMarks(),
  ])
  if (eventsR.error) throw eventsR.error
  return {
    events: (eventsR.data ?? []).map(toEvent),
    marks: marks.map(m => ({ eventId: m.event_id, memberId: m.member_id, memberName: m.members?.full_name ?? 'Chưa rõ', branchId: m.branch_id, status: m.status })),
  }
}

/** Only this month's công tác and who missed them, for the home-screen warning (cheap: not the whole history) */
export async function monthWorkMisses(month: string): Promise<{ events: OrgEvent[]; marks: EventMark[] }> {
  const from = `${month}-01`, to = addMonths(from, 1)
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo(); const events = d.events.filter(e => e.kind === 'WORK' && e.date >= from && e.date < to); const ids = new Set(events.map(e => e.id))
    return { events, marks: d.marks.filter(m => ids.has(m.eventId) && (m.status === 'ABSENT' || m.status === 'EXCUSED')) }
  }
  const { data: evs, error } = await supabase.from('org_events').select(EVENT_COLS).eq('kind', 'WORK').gte('event_date', from).lt('event_date', to)
  if (error) throw error
  if (!evs?.length) return { events: [], marks: [] }
  const { data: ms, error: e2 } = await supabase.from('org_event_attendance').select('event_id,member_id,branch_id,status,members(full_name)').in('event_id', evs.map(e => e.id)).in('status', ['ABSENT', 'EXCUSED'])
  if (e2) throw e2
  return {
    events: evs.map(toEvent),
    marks: (ms ?? []).map((m: any) => ({ eventId: m.event_id, memberId: m.member_id, memberName: m.members?.full_name ?? 'Chưa rõ', branchId: m.branch_id, status: m.status })),
  }
}

export async function saveEvent(input: { id?: string; kind: EventKind; title: string; date: string; startTime?: string | null; notes: string | null; branchIds?: string[] | null }): Promise<string> {
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo()
    const existing = d.events.find(e => e.id === input.id)
    if (existing) { Object.assign(existing, { kind: input.kind, title: input.title, date: input.date, startTime: input.startTime ?? null, notes: input.notes, branchIds: input.branchIds ?? null }); writeDemo(d); return existing.id }
    const id = crypto.randomUUID()
    d.events.push({ id, kind: input.kind, title: input.title, date: input.date, startTime: input.startTime ?? null, notes: input.notes, branchIds: input.branchIds ?? null, createdAt: new Date().toISOString() })
    writeDemo(d); return id
  }
  const row = { kind: input.kind, title: input.title, event_date: input.date, start_time: input.kind === 'WORK' ? input.startTime ?? null : null, notes: input.notes, branch_ids: input.kind === 'WORK' ? input.branchIds ?? null : null }
  const { data, error } = input.id
    ? await supabase.from('org_events').update(row).eq('id', input.id).select('id').single()
    : await supabase.from('org_events').insert(row).select('id').single()
  if (error) throw error
  return data.id
}

/** One event per date, same kind/title/notes (a công tác lasting several days); each day is marked on its own */
export async function createEvents(input: { kind: EventKind; title: string; startTime?: string | null; notes: string | null; branchIds?: string[] | null }, dates: string[]): Promise<string[]> {
  if (!dates.length) return []
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo(); const now = new Date().toISOString()
    const created = dates.map(date => ({ id: crypto.randomUUID(), kind: input.kind, title: input.title, date, startTime: input.startTime ?? null, notes: input.notes, branchIds: input.branchIds ?? null, createdAt: now }))
    d.events.push(...created); writeDemo(d); return created.map(e => e.id)
  }
  // A single insert: either every day is created or none
  const { data, error } = await supabase.from('org_events')
    .insert(dates.map(date => ({ kind: input.kind, title: input.title, event_date: date, start_time: input.kind === 'WORK' ? input.startTime ?? null : null, notes: input.notes, branch_ids: input.kind === 'WORK' ? input.branchIds ?? null : null }))).select('id')
  if (error) throw error
  return (data ?? []).map(r => r.id)
}

export async function deleteEvent(id: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo(); d.events = d.events.filter(e => e.id !== id); d.marks = d.marks.filter(m => m.eventId !== id); writeDemo(d); return
  }
  const { error } = await supabase.from('org_events').delete().eq('id', id)
  if (error) throw error
}

/** Clears one branch's attendance for one event. Existing row-level policies authorize the deletion. */
export async function clearEventBranchMarks(eventId: string, branchId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    const demo = readDemo()
    demo.marks = demo.marks.filter(mark => mark.eventId !== eventId || mark.branchId !== branchId)
    writeDemo(demo)
    return
  }
  const { count, error } = await supabase.from('org_event_attendance').delete({ count: 'exact' })
    .eq('event_id', eventId).eq('branch_id', branchId)
  if (error) throw error
  if (count !== 0) return

  // RLS can make a forbidden DELETE affect zero rows without returning an error.
  const remaining = await supabase.from('org_event_attendance').select('member_id', { count: 'exact', head: true })
    .eq('event_id', eventId).eq('branch_id', branchId)
  if (remaining.error) throw remaining.error
  if (remaining.count) throw new Error('Bạn không có quyền bỏ điểm danh của ngành này.')
}

/** Saves these marks; removeMemberIds is used when an individually-added helper is removed. */
export async function saveEventMarks(eventId: string, rows: { memberId: string; memberName: string; branchId: string; status: AttendanceStatus }[], removeMemberIds: string[] = []): Promise<void> {
  if (!rows.length && !removeMemberIds.length) return
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo()
    const changed = new Set([...rows.map(r => r.memberId), ...removeMemberIds])
    const keep = d.marks.filter(m => m.eventId !== eventId || !changed.has(m.memberId))
    d.marks = [...keep, ...rows.map(r => ({ eventId, ...r }))]
    writeDemo(d); return
  }
  if (removeMemberIds.length) {
    const { error } = await supabase.from('org_event_attendance').delete().eq('event_id', eventId).in('member_id', removeMemberIds)
    if (error) throw error
  }
  if (!rows.length) return
  const now = new Date().toISOString()
  const { error } = await supabase.from('org_event_attendance').upsert(
    rows.map(r => ({ event_id: eventId, member_id: r.memberId, branch_id: r.branchId, status: r.status, marked_at: now })),
    { onConflict: 'event_id,member_id' },
  )
  if (error) throw error
}

// ── Họp tháng & tài liệu ↔ điểm danh ────────────────────────────────────────
/** The attendance event of a meeting, created (Ban điều hành) or brought in line with the meeting's title and date */
export async function ensureMeetingEvent(m: { id: string; title: string; date: string }): Promise<string> {
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo(); const e = d.events.find(x => x.meetingId === m.id)
    if (e) { e.title = m.title; e.date = m.date; writeDemo(d); return e.id }
    const id = crypto.randomUUID()
    d.events.push({ id, kind: 'MEETING', title: m.title, date: m.date, notes: null, createdAt: new Date().toISOString(), meetingId: m.id })
    writeDemo(d); return id
  }
  const { data: found, error } = await supabase.from('org_events').select('id,title,event_date').eq('meeting_id', m.id).maybeSingle()
  if (error) throw error
  if (found) {
    if (found.title !== m.title || found.event_date !== m.date) {
      const { error: e2 } = await supabase.from('org_events').update({ title: m.title, event_date: m.date }).eq('id', found.id)
      if (e2) throw e2
    }
    return found.id
  }
  const { data, error: e3 } = await supabase.from('org_events').insert({ kind: 'MEETING', title: m.title, event_date: m.date, notes: null, meeting_id: m.id }).select('id').single()
  if (e3) throw e3
  return data.id
}

/** A meeting's attendance at a glance: how many came out of those marked; null when it has no attendance yet */
export async function meetingAttendance(meetingId: string): Promise<{ eventId: string; came: number; total: number } | null> {
  const count = (statuses: string[]) => ({ came: statuses.filter(s => s === 'PRESENT' || s === 'LATE').length, total: statuses.length })
  if (!isSupabaseConfigured || !supabase) {
    const d = readDemo(); const e = d.events.find(x => x.meetingId === meetingId)
    return e ? { eventId: e.id, ...count(d.marks.filter(m => m.eventId === e.id).map(m => m.status)) } : null
  }
  const { data: e, error } = await supabase.from('org_events').select('id').eq('meeting_id', meetingId).maybeSingle()
  if (error) throw error
  if (!e) return null
  const { data: ms, error: e2 } = await supabase.from('org_event_attendance').select('status').eq('event_id', e.id)
  if (e2) throw e2
  return { eventId: e.id, ...count((ms ?? []).map(m => m.status)) }
}

/** One event's marks (a meeting's attendance, opened from Họp tháng & tài liệu) */
export async function eventMarks(eventId: string): Promise<EventMark[]> {
  if (!isSupabaseConfigured || !supabase) return readDemo().marks.filter(m => m.eventId === eventId)
  const { data, error } = await supabase.from('org_event_attendance').select('event_id,member_id,branch_id,status,members(full_name)').eq('event_id', eventId)
  if (error) throw error
  return (data ?? []).map((m: any) => ({ eventId: m.event_id, memberId: m.member_id, memberName: m.members?.full_name ?? 'Chưa rõ', branchId: m.branch_id, status: m.status }))
}
