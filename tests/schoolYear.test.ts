import { describe, expect, it } from 'vitest'
import { computeScores, groupMembersOf } from '../src/utils/kpi'
import { liveYear, membersOn, schoolYearOf } from '../src/utils/schoolYear'

const today = '2027-10-10'
// An moved from Chiên 1A to Ấu 1A; Bình stopped in September 2027; Chi joined in 2027; Dũng has no row for 2027 yet
const data: any = {
  branches: [{ id: 'chien' }, { id: 'au' }], taskTypeBranchTimes: [],
  classes: [{ id: 'c1', branchId: 'chien', name: 'Chiên Con 1A' }, { id: 'a1', branchId: 'au', name: 'Ấu Nhi 1A' }],
  members: [
    { id: 'an', branchId: 'au', classId: 'a1', fullName: 'An', active: true },
    { id: 'chi', branchId: 'chien', classId: 'c1', fullName: 'Chi', active: true },
    { id: 'dung', branchId: 'chien', classId: null, fullName: 'Dũng', active: true },
  ],
  formerMembers: [{ id: 'binh', branchId: 'chien', classId: 'c1', fullName: 'Bình', active: false }],
  enrollments: [
    { memberId: 'an', year: 2026, branchId: 'chien', classId: 'c1', active: true }, { memberId: 'an', year: 2027, branchId: 'au', classId: 'a1', active: true },
    { memberId: 'binh', year: 2026, branchId: 'chien', classId: 'c1', active: true }, { memberId: 'binh', year: 2027, branchId: 'chien', classId: 'c1', active: false },
    { memberId: 'chi', year: 2027, branchId: 'chien', classId: 'c1', active: true },
    { memberId: 'dung', year: 2026, branchId: 'chien', classId: null, active: true },
  ],
  schedules: [], attendance: [],
  orgEvents: [{ id: 'e1', kind: 'WORK', title: 'Bán hàng', date: '2027-03-01', branchIds: ['chien'] }],
  orgMarks: ['an', 'binh'].map(memberId => ({ eventId: 'e1', memberId, memberName: memberId, branchId: 'chien', status: 'PRESENT' })),
}
const year26 = { from: '2026-09-01', to: '2027-08-31', today }
const ids = (list: any[]) => list.map(m => m.id).sort()

describe('thành viên & lớp theo năm học', () => {
  it('a school year runs from 1 September to 31 August', () => {
    expect([schoolYearOf('2026-08-31'), schoolYearOf('2026-09-01'), schoolYearOf('2027-08-31')]).toEqual([2025, 2026, 2026])
  })

  it('keeps last year as it was after people changed class or left', () => {
    const then = membersOn(data, '2027-03-01', today)
    expect(ids(then)).toEqual(['an', 'binh', 'dung'])
    expect(then.find(m => m.id === 'an')).toMatchObject({ branchId: 'chien', classId: 'c1' })
    expect(ids(membersOn(data, today, today).filter(m => m.active))).toEqual(['an', 'chi', 'dung'])
  })

  it('keeps work points under the branch and class of that year, people who left included', () => {
    const chien = computeScores(data, { ...year26, branchId: 'chien' })
    expect(chien.map(s => [s.member.id, s.member.classId, s.points])).toEqual([['an', 'c1', 10], ['binh', 'c1', 10], ['dung', null, 0]])
    expect(computeScores(data, { ...year26, branchId: 'au' })).toEqual([])
    // Whoever left and did nothing this year is not listed this year
    expect(ids(computeScores(data, { from: '2027-09-01', to: '2028-08-31', today }).map(s => s.member))).toEqual(['an', 'chi', 'dung'])
  })

  it('a calendar year spanning two school years keeps the points of someone who changed branch', () => {
    const own = { ...data, schedules: [{ id: 's1', branchId: 'chien', date: '2027-03-02', status: 'ASSIGNED', assignees: [{ type: 'MEMBER', memberId: 'an', label: 'An' }] }], attendance: [{ scheduleId: 's1', memberId: 'an', status: 'PRESENT', isSubstitute: false }] }
    const au = computeScores(own, { from: '2027-01-01', to: '2027-12-31', today, branchId: 'au' })
    expect(au.map(s => [s.member.id, s.points])).toEqual([['an', 20]])
  })

  it('a class task of last year lists the class of last year', () => {
    const s: any = { id: 's', branchId: 'chien', date: '2027-03-02', assignees: [{ type: 'CLASS', classId: 'c1', label: 'Chiên Con 1A' }] }
    expect(ids(groupMembersOf(s, data).map(x => x.member))).toEqual(['an', 'binh'])
  })

  it('a list imported in the summer does not touch the year still running', () => {
    expect(liveYear(data, '2027-08-15')).toBe(2027)
    expect(membersOn(data, '2027-08-20', '2027-08-15').find(m => m.id === 'an')?.classId).toBe('c1')
  })

  it('without yearly rows (before the migration) everyone stays in their current class', () => {
    const { enrollments: _, ...old } = data
    expect(ids(membersOn(old, '2025-01-01', today).filter(m => m.active))).toEqual(['an', 'chi', 'dung'])
  })
})
