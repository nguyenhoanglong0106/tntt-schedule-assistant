import { describe, expect, it } from 'vitest'
import { checkinStatus, checkinWindow, expectedPeople, pendingCheckins } from '../src/utils/kpi'

const leader = { id: 'l', fullName: 'Admin Thiếu', role: 'BRANCH_ADMIN' as const, branchId: 'thieu' }
const otherLeader = { id: 'o', fullName: 'Admin Ấu', role: 'BRANCH_ADMIN' as const, branchId: 'au' }
const secretary = { id: 't', fullName: 'Thư ký Thiếu', role: 'BRANCH_SECRETARY' as const, branchId: 'thieu' }

const sched = (id: string, assignees: any[], extra: any = {}) => ({ id, branchId: 'thieu', taskTypeId: 'tt', date: '2026-11-29', startTime: '08:00', status: 'ASSIGNED', assignees, ...extra })
const named = sched('s1', [{ type: 'MEMBER', memberId: 'an', label: 'An' }, { type: 'CLASS', classId: 'c1', label: 'Thiếu 1' }])
const base: any = {
  members: [
    { id: 'an', branchId: 'thieu', classId: null, fullName: 'An', active: true },
    { id: 'binh', branchId: 'thieu', classId: 'c1', fullName: 'Bình', active: true },
    { id: 'chi', branchId: 'thieu', classId: 'c1', fullName: 'Chi', active: true },
    { id: 'dung', branchId: 'thieu', classId: null, fullName: 'Dũng', active: true },
  ],
  classes: [{ id: 'c1', branchId: 'thieu', name: 'Thiếu 1' }],
  taskTypeBranchTimes: [], attendance: [], checkins: [], schedules: [named],
}
const at = (iso: string) => new Date(iso)

describe('self check-in window', () => {
  it('opens an hour before the start, on that day only', () => {
    expect(checkinWindow(named as any, base, '2026-11-29', at('2026-11-29T06:59:00+07:00'))).toBe('notYet')
    expect(checkinWindow(named as any, base, '2026-11-29', at('2026-11-29T07:00:00+07:00'))).toBe('open')
    expect(checkinWindow(named as any, base, '2026-11-29', at('2026-11-29T23:30:00+07:00'))).toBe('open')
    expect(checkinWindow(named as any, base, '2026-11-30', at('2026-11-30T08:00:00+07:00'))).toBe('closed')
  })
  it('uses the branch default time when the schedule has none, and is closed when cancelled', () => {
    const noTime = sched('s2', [], { startTime: null })
    const data = { ...base, taskTypeBranchTimes: [{ taskTypeId: 'tt', branchId: 'thieu', startTime: '18:00' }] }
    expect(checkinWindow(noTime as any, data, '2026-11-29', at('2026-11-29T16:30:00+07:00'))).toBe('notYet')
    expect(checkinWindow(noTime as any, data, '2026-11-29', at('2026-11-29T17:00:00+07:00'))).toBe('open')
    expect(checkinWindow(sched('s3', [], { status: 'CANCELLED' }) as any, base, '2026-11-29', at('2026-11-29T09:00:00+07:00'))).toBe('closed')
  })
})

describe('who can check in', () => {
  it('lists named members, then each member of an assigned class, once', () => {
    expect(expectedPeople(named as any, base).map(x => x.member.id)).toEqual(['an', 'binh', 'chi'])
  })
  it('lists the whole branch when nobody was picked', () => {
    expect(expectedPeople(sched('s4', []) as any, base).map(x => x.member.id)).toEqual(['an', 'binh', 'chi', 'dung'])
  })
})

describe('review', () => {
  const data = { ...base, checkins: [{ id: 'c1', scheduleId: 's1', memberId: 'binh', checkedInAt: '2026-11-29T08:05:00+07:00' }],
    attendance: [{ scheduleId: 's1', memberId: 'an', classId: null, status: 'PRESENT', isSubstitute: false }, { scheduleId: 's1', memberId: 'chi', classId: null, status: 'ABSENT', isSubstitute: false }] }
  it('tells pending, confirmed and nothing apart', () => {
    expect(checkinStatus(named as any, data, 'binh')).toBe('pending')
    expect(checkinStatus(named as any, data, 'an')).toBe('confirmed')
    // Marked absent by the leader: may check in again (to be reviewed again)
    expect(checkinStatus(named as any, data, 'chi')).toBe('none')
  })
  it('only the branch leader sees check-ins to review, never the thư ký', () => {
    expect(pendingCheckins(data, leader).map(x => [x.schedule.id, x.checkins.length])).toEqual([['s1', 1]])
    expect(pendingCheckins(data, otherLeader)).toEqual([])
    expect(pendingCheckins(data, secretary)).toEqual([])
  })
})
