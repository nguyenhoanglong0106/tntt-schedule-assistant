import { describe, expect, it } from 'vitest'
import type { EventMark, OrgEvent } from '../src/types'
import { eventsToMark } from '../src/utils/eventTodo'
import { workReminderStage } from '../supabase/functions/_shared/workReminder'

const vn = (s: string) => Date.parse(`${s}:00+07:00`)
const ev = (id: string, date: string, startTime: string | null = null, kind: OrgEvent['kind'] = 'WORK'): OrgEvent => ({ id, kind, title: id, date, startTime, notes: null, createdAt: '' })

describe('buổi cần điểm danh', () => {
  const events = [ev('old', '2026-11-01'), ev('a', '2026-12-13'), ev('done', '2026-12-14', '19:00'), ev('tonight', '2026-12-15', '19:00'), ev('meet', '2026-12-15', null, 'MEETING'), ev('next', '2026-12-16')]
  const marks = [{ eventId: 'done', memberId: 'm', memberName: 'M', branchId: 'b', status: 'PRESENT' }] as EventMark[]
  const ids = (now: string) => eventsToMark(events, marks, vn(now)).map(e => e.id)
  it('waits for the start time, and skips marked, future and month-old events', () => {
    expect(ids('2026-12-15T18:59')).toEqual(['meet', 'a'])
    expect(ids('2026-12-15T19:00')).toEqual(['tonight', 'meet', 'a'])
  })
  it('uses Vietnam time around midnight', () => {
    expect(ids('2026-12-16T00:10')).toContain('next')
    expect(ids('2026-12-15T23:50')).not.toContain('next')
  })
})

describe('giờ nhắc điểm danh công tác', () => {
  const stage = (start: string | null, now: string) => workReminderStage({ event_date: '2026-12-15', start_time: start }, vn(now))
  it('reminds 30 minutes after the start, then the next morning', () => {
    expect(stage('19:00:00', '2026-12-15T19:29')).toBe(0)
    expect(stage('19:00:00', '2026-12-15T19:30')).toBe(1)
    expect(stage('19:00:00', '2026-12-16T07:59')).toBe(1)
    expect(stage('19:00:00', '2026-12-16T08:00')).toBe(2)
    expect(stage('19:00:00', '2026-12-16T22:00')).toBe(0)
  })
  it('falls back to 21:00 without a start time', () => {
    expect(stage(null, '2026-12-15T20:59')).toBe(0)
    expect(stage(null, '2026-12-15T21:00')).toBe(1)
  })
})
