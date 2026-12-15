import { describe, expect, it } from 'vitest'
import { demoEventAction, parseQuickMarks, parseWorkRequest, quickMarkRows } from '../src/services/aiDemoEvents'
import type { Branch, Member, OrgEvent, Profile } from '../src/types'

// Friday 04/12/2026
const today = '2026-12-04'

describe('AI demo: tạo công tác', () => {
  it('needs no branch: every Sunday to the end of this month', () => {
    expect(parseWorkRequest('Tạo công tác Vệ sinh Nhà Giáo Lý mỗi Chủ nhật từ nay đến hết tháng', today))
      .toMatchObject({ title: 'Vệ sinh Nhà Giáo Lý', dates: ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'] })
  })
  it('"hết tháng 2" means next February', () => {
    const r = parseWorkRequest('Tạo công tác Vệ sinh Nhà Giáo Lý mỗi Chủ nhật từ nay đến hết tháng 2', today) as { dates: string[] }
    expect(r.dates[0]).toBe('2026-12-06')
    expect(r.dates[r.dates.length - 1]).toBe('2027-02-28')
    expect(r.dates).toHaveLength(13)
  })
  it('single days and a stretch of days', () => {
    expect(parseWorkRequest('Tạo công tác Dọn hang đá ngày 20/12', today)).toMatchObject({ title: 'Dọn hang đá', dates: ['2026-12-20'] })
    expect((parseWorkRequest('Tạo công tác Trại đông từ 28/12 đến 30/12', today) as { dates: string[] }).dates).toEqual(['2026-12-28', '2026-12-29', '2026-12-30'])
  })
  it('asks when the day is missing, ignores other requests', () => {
    expect(parseWorkRequest('Tạo công tác Dọn hang đá', today)).toHaveProperty('error')
    expect(parseWorkRequest('Chủ nhật này ai bán kem?', today)).toBeNull()
    expect(parseWorkRequest('Điểm danh vệ sinh CN: cả Đoàn có mặt', today)).toBeNull()
  })
})

describe('AI demo: điểm danh nhanh', () => {
  it('reads who is absent, late or excused', () => {
    const q = parseQuickMarks('Điểm danh buổi vệ sinh Chủ nhật vừa rồi: cả Đoàn có mặt, vắng An và Bình, Chi trễ, Dũng có phép')
    expect(q.scope).toBe('DOAN')
    expect(q.groups).toEqual([
      { status: 'ABSENT', names: ['an', 'binh'] }, { status: 'LATE', names: ['chi'] }, { status: 'EXCUSED', names: ['dung'] },
    ])
  })

  const branches: Branch[] = [{ id: 'au', code: 'AU', name: 'Ấu', colorHex: '#22C55E', rotationIndex: 0 }, { id: 'th', code: 'TH', name: 'Thiếu', colorHex: '#3B82F6', rotationIndex: 1 }]
  const members: Member[] = [
    { id: 'm1', branchId: 'au', fullName: 'Nguyễn Văn An', active: true }, { id: 'm2', branchId: 'au', fullName: 'Lê Thị Hoa', active: true },
    { id: 'm3', branchId: 'th', fullName: 'Trần Bình', active: true }, { id: 'm4', branchId: 'th', fullName: 'Phạm Tuấn Anh', active: true },
  ]
  const events: OrgEvent[] = [
    { id: 'e1', kind: 'WORK', title: 'Vệ sinh Nhà Giáo Lý', date: '2026-11-29', notes: null, createdAt: '' },
    { id: 'e2', kind: 'WORK', title: 'Vệ sinh Nhà Giáo Lý', date: '2026-12-06', notes: null, createdAt: '' },
  ]
  const boss: Profile = { id: 's', fullName: 'BĐH', role: 'SUPER_ADMIN', branchId: null }
  const leader: Profile = { id: 'l', fullName: 'Thiếu', role: 'BRANCH_ADMIN', branchId: 'th' }

  it('marks the latest cleaning so far: whole Đoàn present except the named', () => {
    const r = demoEventAction('Điểm danh vệ sinh CN vừa rồi: cả Đoàn có mặt, vắng An, Bình trễ', { today, profile: boss, branches, members, events })
    expect(r?.kind).toBe('pending')
    const p = (r as any).action.payload.mark
    expect(p).toEqual({ eventId: 'e1', allBranchIds: ['au', 'th'], marks: [{ memberId: 'm1', status: 'ABSENT' }, { memberId: 'm3', status: 'LATE' }] })
    const rows = quickMarkRows(p, members, [])
    expect(rows.map(r => [r.memberId, r.status])).toEqual([['m1', 'ABSENT'], ['m2', 'PRESENT'], ['m3', 'LATE'], ['m4', 'PRESENT']])
  })

  it('a branch leader marks only their own branch', () => {
    const r = demoEventAction('Điểm danh vệ sinh CN vừa rồi: ngành mình có mặt hết, vắng Anh', { today, profile: leader, branches, members, events })
    expect((r as any).action.payload.mark).toEqual({ eventId: 'e1', allBranchIds: ['th'], marks: [{ memberId: 'm4', status: 'ABSENT' }] })
    const outside = demoEventAction('Điểm danh vệ sinh: vắng Hoa', { today, profile: leader, branches, members, events })
    expect(outside?.kind).toBe('clarify')
  })

  it('only defaults the responsible branch present for a branch-scoped work event', () => {
    const scoped = [...events, { id: 'e3', kind: 'WORK' as const, title: 'Dọn sân', date: '2026-12-03', notes: null, createdAt: '', branchIds: ['au'] }]
    const r = demoEventAction('Điểm danh công tác dọn sân: cả Đoàn có mặt', { today, profile: boss, branches, members, events: scoped })
    const p = (r as any).action.payload.mark
    expect(p.allBranchIds).toEqual(['au'])
    expect(quickMarkRows(p, members, []).map(row => row.memberId)).toEqual(['m1', 'm2'])
    expect(demoEventAction('Điểm danh công tác dọn sân: đủ', { today, profile: leader, branches, members, events: scoped })?.kind).toBe('answer')
  })

  it('only Ban điều hành creates công tác', () => {
    expect(demoEventAction('Tạo công tác Vệ sinh Nhà Giáo Lý mỗi Chủ nhật đến hết tháng', { today, profile: leader, branches, members, events })?.kind).toBe('answer')
    const r = demoEventAction('Tạo công tác Vệ sinh Nhà Giáo Lý mỗi Chủ nhật đến hết tháng', { today, profile: boss, branches, members, events })
    // 06/12 already exists, so only the other Sundays are created
    expect((r as any).action.payload.workEvents.dates).toEqual(['2026-12-13', '2026-12-20', '2026-12-27'])
  })
})

describe('AI: Tạo công tác từng bước, nhập người vắng', () => {
  const members: Member[] = [
    { id: 'm1', branchId: 'au', fullName: 'Nguyễn Văn An', active: true }, { id: 'm3', branchId: 'th', fullName: 'Trần Bình', active: true },
    { id: 'm4', branchId: 'th', fullName: 'Phạm Tuấn Anh', active: true }, { id: 'm5', branchId: 'th', fullName: 'Lê Chi', active: true },
  ]
  it('a bare name is absent; "trễ" and "có phép" after a name', async () => {
    const { parseAbsentees } = await import('../src/services/aiDemoEvents')
    expect(parseAbsentees('An, Bình trễ và Chi có phép', members)).toEqual({ marks: [
      { memberId: 'm1', status: 'ABSENT' }, { memberId: 'm3', status: 'LATE' }, { memberId: 'm5', status: 'EXCUSED' },
    ] })
  })
  it('asks again for an unknown name', async () => {
    const { parseAbsentees } = await import('../src/services/aiDemoEvents')
    expect(parseAbsentees('Hùng', members)).toHaveProperty('error')
  })
})

describe('AI demo: nút gợi ý', () => {
  it('answers "Hôm nay có gì?" from the schedules and công tác of today', async () => {
    const { demoAnswer } = await import('../src/services/aiDemoAnswers')
    const data: any = {
      branches: [{ id: 'au', name: 'Ấu' }], taskTypeBranchTimes: [], attendance: [], checkins: [], members: [], classes: [],
      schedules: [{ id: 's1', taskCode: 'ICE_CREAM', taskIcon: '🍦', taskName: 'Bán kem', branchId: 'au', date: '2026-12-04', startTime: '07:00', status: 'ASSIGNED', assignees: [{ label: 'An' }] }],
    }
    const profile: any = { id: 's', role: 'SUPER_ADMIN', branchId: null }
    const events: any = [{ id: 'e', kind: 'WORK', title: 'Vệ sinh Nhà Giáo Lý', date: '2026-12-04' }]
    const r = demoAnswer('Hôm nay có lịch gì? Ghi giờ và người phụ trách', { data, profile, today: '2026-12-04', events, marks: [] })
    expect(r?.kind).toBe('answer')
    expect(r?.text).toContain('07:00 – 🍦 Bán kem – Ấu: An')
    expect(r?.text).toContain('🛠️ Công tác: Vệ sinh Nhà Giáo Lý – cả Đoàn')
  })
})

describe('AI demo: câu hỏi không bị hiểu thành lệnh điểm danh', () => {
  it('"Còn những buổi nào chưa điểm danh?" is not a quick attendance', () => {
    const ctx: any = { today: '2026-12-04', profile: { role: 'SUPER_ADMIN', branchId: null }, branches: [], members: [], events: [] }
    expect(demoEventAction('Còn những buổi nào (lịch, công tác, họp) chưa điểm danh?', ctx)).toBeNull()
    expect(demoEventAction('Điểm danh vệ sinh rồi chưa?', ctx)).toBeNull()
  })
  it('lists what is still unmarked', async () => {
    const { demoAnswer } = await import('../src/services/aiDemoAnswers')
    const data: any = { branches: [], taskTypeBranchTimes: [], attendance: [], checkins: [], members: [], classes: [], schedules: [] }
    const events: any = [{ id: 'e', kind: 'WORK', title: 'Vệ sinh Nhà Giáo Lý', date: '2026-11-29' }]
    const r = demoAnswer('Còn những buổi nào (lịch, công tác, họp) chưa điểm danh?', { data, profile: { role: 'SUPER_ADMIN', branchId: null } as any, today: '2026-12-04', events, marks: [] })
    expect(r?.text).toContain('Còn 1 buổi chưa điểm danh')
    expect(r?.text).toContain('🛠️ Công tác Vệ sinh Nhà Giáo Lý')
  })
})

describe('AI demo: chỉ đường trong app', () => {
  const ctx: any = { data: { branches: [], taskTypeBranchTimes: [], attendance: [], checkins: [], members: [], classes: [], schedules: [] }, profile: { role: 'SUPER_ADMIN', branchId: null }, today: '2026-12-04', events: [], marks: [] }
  it('points to the merged pages', async () => {
    const { demoAnswer } = await import('../src/services/aiDemoAnswers')
    expect(demoAnswer('Xuất Excel ở đâu?', ctx)?.text).toContain('📊 Thống kê & báo cáo → tab 📥 Xuất Excel')
    expect(demoAnswer('Điểm danh họp ở đâu?', ctx)?.text).toContain('tab 📁 Họp')
    expect(demoAnswer('Bảng siêng năng ở đâu?', ctx)?.text).toContain('tab 🏆 Siêng năng')
    expect(demoAnswer('Làm sao tạo lịch vệ sinh?', ctx)?.text).toContain('tab Công tác')
  })
})
