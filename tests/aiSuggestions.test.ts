import { describe, expect, it } from 'vitest'
import { breakfastAnswer, demoAnswer } from '../src/services/aiDemoAnswers'
import { suggestionsFor } from '../src/services/aiSuggestions'

const branches: any[] = [{ id: 'au', name: 'Ấu Nhi', rotationIndex: 0 }, { id: 'thieu', name: 'Thiếu Nhi', rotationIndex: 1 }]
const data: any = {
  branches, taskTypeBranchTimes: [], attendance: [], checkins: [], classes: [], rotation: { startDate: '2026-12-14', startBranchId: 'au' },
  members: [{ id: 'm1', branchId: 'thieu', classId: null, fullName: 'Giuse Trần An', active: true }],
  schedules: [{ id: 's1', taskCode: 'ICE_CREAM', taskIcon: '🍦', taskName: 'Bán kem', branchId: 'thieu', date: '2026-12-15', startTime: '07:00', status: 'ASSIGNED', assignees: [{ type: 'MEMBER', memberId: 'm1', label: 'An' }] }],
}
const ev = (id: string, title: string, date: string, startTime: string | null, branchIds: string[] | null, kind = 'WORK') => ({ id, kind, title, date, startTime, branchIds, notes: null, createdAt: '' })
const events: any[] = [ev('a', 'Bán hàng', '2026-12-15', '19:30', ['au', 'thieu']), ev('b', 'Vệ sinh', '2026-12-14', null, null), ev('c', 'Dọn kho', '2026-12-22', '08:00', ['au']), ev('d', 'Họp tháng 12', '2026-12-12', null, null, 'MEETING')]
const marks: any[] = [{ eventId: 'b', memberId: 'm1', memberName: 'Giuse Trần An', branchId: 'thieu', status: 'PRESENT' }]
const ask = (role: any, label: string) => {
  const s = suggestionsFor(role).find(x => x.label.includes(label))!
  return demoAnswer(s.q, { data, profile: { id: 'p', fullName: '', role, branchId: role === 'SUPER_ADMIN' ? null : 'thieu' }, today: '2026-12-15', events, marks, now: Date.parse('2026-12-15T14:00:00+07:00') })
}

describe('nút gợi ý của trang AI', () => {
  it('every button of every role has an answer', () => {
    for (const role of ['SUPER_ADMIN', 'BRANCH_ADMIN', 'BRANCH_SECRETARY'] as const)
      for (const s of suggestionsFor(role)) if (!s.steps && !s.label.includes('Ăn sáng')) expect(ask(role, s.label), `${role} ${s.label}`).not.toBeNull()
  })

  it('today: in order of time, công tác with its hour and branches, and the reading branch', () => {
    expect(ask('SUPER_ADMIN', 'Hôm nay')?.text.split('\n').slice(1)).toEqual(['• 07:00 – 🍦 Bán kem – Thiếu Nhi: An', '• 19:30 – 🛠️ Công tác: Bán hàng – Ấu Nhi, Thiếu Nhi', '• 📖 Đọc sách – Ấu Nhi (chưa nhập người đọc)'])
  })

  it('a leader only gets what concerns their branch', () => {
    expect(ask('BRANCH_ADMIN', 'Hôm nay')?.text).not.toContain('Đọc sách')
    expect(ask('BRANCH_ADMIN', 'tuần sau')?.text).not.toContain('Dọn kho')
    expect(ask('SUPER_ADMIN', 'tuần sau')?.text).toContain('08:00 – 🛠️ Công tác: Dọn kho – Ấu Nhi')
  })

  it('unmarked: not before it starts, and công tác / họp only for Ban điều hành', () => {
    expect(ask('SUPER_ADMIN', 'Chưa điểm danh')?.text).toContain('Họp tháng 12')
    expect(ask('SUPER_ADMIN', 'Chưa điểm danh')?.text).not.toContain('Bán hàng')
    expect(ask('BRANCH_ADMIN', 'Chưa điểm danh')?.text).not.toContain('Họp tháng 12')
  })

  it('guides open the right page', () => {
    expect(ask('SUPER_ADMIN', 'Excel')).toMatchObject({ link: { to: '/reports?tab=excel' } })
    expect(ask('SUPER_ADMIN', 'Họp tháng')).toMatchObject({ link: { to: '/meetings' } })
    expect(ask('BRANCH_ADMIN', 'Nhắc việc')).toMatchObject({ link: { to: '/reminders' } })
    expect(ask('BRANCH_ADMIN', 'Hướng dẫn')).toMatchObject({ link: { to: '/calendar' } })
    expect(ask('BRANCH_SECRETARY', 'Hướng dẫn')?.text).toContain('Check-in')
  })

  it('offers nobody a button they may not use', () => {
    const labels = (r: any) => suggestionsFor(r).map(s => s.label).join(' ')
    expect(labels('BRANCH_ADMIN')).not.toMatch(/Điểm danh nhanh|Tạo công tác|Excel/)
    expect(labels('BRANCH_SECRETARY')).not.toMatch(/iểm danh|Tạo công tác|Excel|Họp/)
  })

  it('breakfast: who leads, who has not chosen, or what was ordered', () => {
    const b: any = { sunday: '2026-12-20', time: '08:00', deadline: '2026-12-18 23:59', choosing_open: true, status: 'OPEN', ordered_dishes: [], note: null, menu: [], results: [{ dish: 'Phở', percent: 60 }, { dish: 'Bún bò', percent: 40 }], not_chosen: ['Ấu Nhi'], headcount_total: 20 }
    expect(breakfastAnswer(b).text).toBe('🍜 Ăn sáng Chủ nhật 20/12, 08:00\n• Đang dẫn: Phở (60% ngành chọn)\n• Tiếp theo: Bún bò (40%)\n• Chưa chọn món: Ấu Nhi\n• Tổng số suất đã báo: 20\n• Hạn chọn: 23:59 thứ 6 (18/12)')
    expect(breakfastAnswer({ ...b, status: 'ORDERED', ordered_dishes: ['Phở'], not_chosen: [] }).text).toContain('Đã chốt món: Phở')
    expect(breakfastAnswer({ ...b, results: [] }).text).toContain('Chưa ngành nào chọn món')
  })
})
