import { describe, expect, it } from 'vitest'
import type { Branch, OrgEvent } from '../src/types'
import { eventBranchIds, eventIncludesBranch, eventRosterMembers, eventScopeLabel } from '../src/utils/eventScope'

const branches: Branch[] = [
  { id: 'au', code: 'AU', name: 'Ấu', colorHex: '#22c55e', rotationIndex: 0 },
  { id: 'th', code: 'TH', name: 'Thiếu', colorHex: '#3b82f6', rotationIndex: 1 },
]
const event = (kind: OrgEvent['kind'], branchId?: string | null): OrgEvent => ({ id: 'e', kind, branchId, title: 'Buổi', date: '2026-12-14', notes: null, createdAt: '' })

describe('phạm vi điểm danh công tác', () => {
  it('only expects the selected branch roster', () => {
    const e = event('WORK', 'au')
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

  it('keeps old whole-Đoàn work and meetings in all branches', () => {
    expect(eventBranchIds(event('WORK', null), branches)).toEqual(['au', 'th'])
    expect(eventBranchIds(event('MEETING', 'au'), branches)).toEqual(['au', 'th'])
    expect(eventScopeLabel(event('WORK'), branches)).toBe('Cả Đoàn')
  })
})
