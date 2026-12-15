import { describe, expect, it } from 'vitest'
import type { Branch, OrgEvent } from '../src/types'
import { eventBranchIds, eventIncludesBranch, eventRosterMembers, eventScopeLabel } from '../src/utils/eventScope'
import { isEventHelperMark } from '../src/utils/eventReport'

const branches: Branch[] = [
  { id: 'au', code: 'AU', name: 'Ấu', colorHex: '#22c55e', rotationIndex: 0 },
  { id: 'th', code: 'TH', name: 'Thiếu', colorHex: '#3b82f6', rotationIndex: 1 },
]
const event = (kind: OrgEvent['kind'], branchIds?: string[] | null): OrgEvent => ({ id: 'e', kind, branchIds, title: 'Buổi', date: '2026-12-14', notes: null, createdAt: '' })

describe('phạm vi điểm danh công tác', () => {
  it('only expects the selected branch roster', () => {
    const e = event('WORK', ['au'])
    expect(eventBranchIds(e, branches)).toEqual(['au'])
    expect(eventIncludesBranch(e, 'au')).toBe(true)
    expect(eventIncludesBranch(e, 'th')).toBe(false)
    expect(eventScopeLabel(e, branches)).toBe('Ấu')
    const roster = eventRosterMembers(e, branches, [
      { id: 'a', branchId: 'au', fullName: 'An', active: true },
      { id: 'b', branchId: 'th', fullName: 'Bình', active: true },
    ])
    expect(roster.map(m => m.id)).toEqual(['a'])
  })

  it('expects every branch of a công tác shared by several', () => {
    const three = [...branches, { id: 'ng', code: 'NG', name: 'Nghĩa', colorHex: '#eab308', rotationIndex: 2 }]
    const e = event('WORK', ['th', 'au'])
    expect(eventBranchIds(e, three)).toEqual(['au', 'th'])
    expect(eventScopeLabel(e, three)).toBe('Ấu, Thiếu')
    expect(eventScopeLabel(e, three, true)).toBe('2 ngành')
    const mark = (branchId: string) => ({ eventId: 'e', memberId: 'm', memberName: 'M', branchId, status: 'PRESENT' as const })
    expect(['au', 'th', 'ng'].map(b => isEventHelperMark(e, mark(b)))).toEqual([false, false, true])
    expect(isEventHelperMark(event('WORK', []), mark('ng'))).toBe(false)
  })

  it('keeps old whole-Đoàn work and meetings in all branches', () => {
    expect(eventBranchIds(event('WORK', null), branches)).toEqual(['au', 'th'])
    expect(eventBranchIds(event('MEETING', ['au']), branches)).toEqual(['au', 'th'])
    expect(eventScopeLabel(event('WORK'), branches)).toBe('Cả Đoàn')
  })
})
