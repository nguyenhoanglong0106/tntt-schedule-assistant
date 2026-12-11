import { describe, expect, it } from 'vitest'
import { describeChange, groupHistory, historyTime } from '../src/utils/attendanceHistory'

const change = (o: Partial<Parameters<typeof describeChange>[0]>) => ({ targetName: 'Em 1', oldStatus: null, newStatus: null, oldSubstitute: null, newSubstitute: null, by: 'Anh A', at: '2026-12-11T01:20:00.123+00:00', ...o })

describe('attendance history', () => {
  it('groups the rows of one save', () => {
    const later = '2026-12-11T01:25:00+00:00'
    const saves = groupHistory([
      change({ by: 'Chị B', at: later, targetName: 'Em 1', oldStatus: 'ABSENT', newStatus: 'PRESENT' }),
      change({ by: 'Chị B', at: later, targetName: 'Em 3', newStatus: 'LATE' }),
      change({ targetName: 'Em 1', newStatus: 'ABSENT' }),
    ])
    expect(saves.map(s => [s.by, s.changes.length])).toEqual([['Chị B', 2], ['Anh A', 1]])
  })

  it('says what changed', () => {
    expect(describeChange(change({ newStatus: 'LATE' }))).toBe('điểm ⏰ Trễ')
    expect(describeChange(change({ oldStatus: 'ABSENT', newStatus: 'PRESENT', oldSubstitute: false, newSubstitute: false }))).toBe('❌ Vắng → ✅ Có mặt')
    expect(describeChange(change({ oldStatus: 'PRESENT', oldSubstitute: true }))).toBe('bỏ khỏi danh sách (trước: ✅ Có mặt (làm thay))')
  })

  it('shows Vietnam time', () => {
    expect(historyTime('2026-12-11T01:20:00+00:00')).toBe('08:20 11/12')
  })
})
