import { describe, expect, it } from 'vitest'
import { absenceWarnings, byBranch, byPerson, datesBetween, inRange, monthMisses, rate, tally, weeklyDates } from '../src/utils/eventReport'
import type { Branch, EventMark, OrgEvent } from '../src/types'

const branches: Branch[] = [
  { id: 'au', code: 'AU', name: 'Ấu', colorHex: '#22C55E', rotationIndex: 0 },
  { id: 'thieu', code: 'THIEU', name: 'Thiếu', colorHex: '#3B82F6', rotationIndex: 1 },
]
const ev = (id: string, date: string, kind: OrgEvent['kind']): OrgEvent => ({ id, kind, title: id, date, notes: null, createdAt: `${date}T00:00:00Z` })
const events = [ev('h1', '2026-01-10', 'MEETING'), ev('c1', '2026-03-05', 'WORK'), ev('h2', '2026-12-20', 'MEETING'), ev('old', '2025-12-31', 'MEETING')]
const mk = (eventId: string, memberId: string, branchId: string, status: EventMark['status']): EventMark => ({ eventId, memberId, memberName: memberId, branchId, status })
const marks: EventMark[] = [
  mk('h1', 'an', 'au', 'PRESENT'), mk('h1', 'binh', 'thieu', 'ABSENT'),
  mk('c1', 'an', 'au', 'LATE'), mk('c1', 'binh', 'thieu', 'PRESENT'),
  // Bình moved to Ấu before the December meeting
  mk('h2', 'an', 'au', 'EXCUSED'), mk('h2', 'binh', 'au', 'PRESENT'),
  mk('old', 'an', 'au', 'ABSENT'),
]

describe('báo cáo điểm danh họp & công tác', () => {
  it('keeps only events inside the chosen period', () => {
    expect(inRange(events, '2026-01-01', '2026-12-31').map(e => e.id)).toEqual(['h1', 'c1', 'h2'])
    expect(inRange(events, '2026-03-01', '2026-03-31').map(e => e.id)).toEqual(['c1'])
  })

  it('counts late as attending, excused and absent as not', () => {
    const t = tally(marks.filter(m => m.memberId === 'an' && m.eventId !== 'old'))
    expect(t).toEqual({ total: 3, PRESENT: 1, LATE: 1, EXCUSED: 1, ABSENT: 0 })
    expect(rate(t)).toBeCloseTo(2 / 3)
    expect(rate(tally([]))).toBeNull()
  })

  it('totals each branch by the branch the member was in on that day', () => {
    const year = inRange(events, '2026-01-01', '2026-12-31')
    const [au, thieu] = byBranch(year, marks, branches)
    expect(au.events).toBe(3)
    expect(au.tally).toEqual({ total: 4, PRESENT: 2, LATE: 1, EXCUSED: 1, ABSENT: 0 })
    expect(au.meeting.total).toBe(3); expect(au.work.total).toBe(1)
    expect(thieu.events).toBe(2)
    expect(rate(thieu.tally)).toBe(0.5)
    expect(rate(thieu.meeting)).toBe(0); expect(rate(thieu.work)).toBe(1)
  })

  it('lists each person once, under their latest branch, best attendance first', () => {
    const year = inRange(events, '2026-01-01', '2026-12-31')
    const people = byPerson(year, marks, branches)
    expect(people.map(p => [p.memberId, p.branchId])).toEqual([['an', 'au'], ['binh', 'au']])
    const binh = people.find(p => p.memberId === 'binh')!
    expect(binh.tally.total).toBe(3)
    expect(binh.meeting).toMatchObject({ total: 2, PRESENT: 1, ABSENT: 1 })
    expect(binh.work).toMatchObject({ total: 1, PRESENT: 1 })
    // Last year's meeting is not counted
    expect(people.find(p => p.memberId === 'an')!.tally.ABSENT).toBe(0)
  })
})

describe('cảnh báo nghỉ công tác', () => {
  const w = (id: string, date: string) => ev(id, date, 'WORK')
  const evs = [w('c1', '2026-11-02'), w('c2', '2026-11-09'), w('c3', '2026-11-16'), w('c4', '2026-12-01'), ev('h', '2026-11-20', 'MEETING')]
  const ms = [
    mk('c1', 'an', 'au', 'ABSENT'), mk('c2', 'an', 'au', 'EXCUSED'), mk('c3', 'an', 'au', 'ABSENT'),
    // December does not add to November
    mk('c4', 'an', 'au', 'ABSENT'),
    // Meetings are not counted
    mk('c1', 'binh', 'thieu', 'ABSENT'), mk('c2', 'binh', 'thieu', 'LATE'), mk('c3', 'binh', 'thieu', 'ABSENT'), mk('h', 'binh', 'thieu', 'ABSENT'),
  ]

  it('flags 3 missed công tác in a month, with or without permission', () => {
    const list = absenceWarnings(evs, ms)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ month: '2026-11', memberId: 'an', absent: 2, excused: 1, dates: ['2026-11-02', '2026-11-09', '2026-11-16'] })
  })

  it('counts the absence being marked right now', () => {
    const c3 = evs[2]
    expect(monthMisses(c3, 'binh', 'ABSENT', evs, ms)).toBe(2)
    expect(monthMisses(c3, 'an', 'ABSENT', evs, ms)).toBe(3)
    expect(monthMisses(c3, 'an', 'PRESENT', evs, ms)).toBe(2)
    expect(monthMisses(evs[4], 'binh', 'ABSENT', evs, ms)).toBe(0)
  })
})

describe('công tác nhiều ngày', () => {
  it('lists every day of the range, across month ends', () => {
    expect(datesBetween('2026-12-28', '2027-01-02')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(datesBetween('2026-12-07', '2026-12-07')).toEqual(['2026-12-07'])
  })
  it('refuses a backwards or too long range', () => {
    expect(datesBetween('2026-12-08', '2026-12-07')).toEqual([])
    expect(datesBetween('2026-12-01', '2027-12-01')).toEqual([])
    expect(datesBetween('2026-12-01', '2026-12-31')).toHaveLength(31)
  })
})

describe('công tác lặp hằng tuần', () => {
  it('picks every chosen weekday of the range', () => {
    // 06/12/2026 is a Sunday
    expect(weeklyDates('2026-12-01', '2026-12-31', [0])).toEqual(['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'])
    expect(weeklyDates('2026-12-01', '2026-12-08', [0, 6])).toEqual(['2026-12-05', '2026-12-06'])
  })
  it('refuses no weekday, a backwards range or more than about six months', () => {
    expect(weeklyDates('2026-12-01', '2026-12-31', [])).toEqual([])
    expect(weeklyDates('2026-12-31', '2026-12-01', [0])).toEqual([])
    expect(weeklyDates('2026-12-01', '2027-12-01', [0])).toEqual([])
    expect(weeklyDates('2026-12-01', '2027-05-31', [0]).length).toBe(26)
  })
})
