import { describe, expect, it } from 'vitest'
import { demoAnswer } from '../src/services/aiDemoAnswers'
import { demoEventAction, markPreview, parseAbsentees, parseTime } from '../src/services/aiDemoEvents'
import { branchesIn, candidates, findPeople, nextOpenDate, parseWhen, personAnswer, revertMarks, topicsOf } from '../src/services/aiSteps'
import { normalizeVi } from '../src/utils/normalize'

const today = '2026-12-15' // thứ 3
const branches: any[] = [['chien', 'Chiên Con'], ['au', 'Ấu Nhi'], ['thieu', 'Thiếu Nhi']].map(([id, name], i) => ({ id, name, rotationIndex: i }))
const member = (id: string, fullName: string, branchId: string, active = true) => ({ id, fullName, branchId, classId: null, active })
const members = [member('an', 'Giuse Trần Văn An', 'au'), member('binh', 'Maria Lê Thị Bình', 'au'), member('long', 'Giuse Nguyễn Hoàng Long', 'thieu')]
const sched = (id: string, date: string, taskCode: string, memberId: string, branchId = 'au') => ({ id, date, taskCode, branchId, status: 'ASSIGNED', assignees: [{ type: 'MEMBER', memberId, label: '' }] })
const data: any = {
  branches, members, classes: [], taskTypeBranchTimes: [], attendance: [], checkins: [], rotation: { startDate: '2026-12-14', startBranchId: 'au' },
  taskTypes: [{ id: 't1', code: 'ICE_CREAM', name: 'Bán kem' }, { id: 't2', code: 'READING', name: 'Đọc sách' }],
  schedules: [sched('1', '2026-11-29', 'ICE_CREAM', 'an'), sched('2', '2026-12-06', 'ICE_CREAM', 'an'), sched('3', '2026-12-15', 'READING', 'binh')],
}

describe('ngày, giờ và ngành khi tạo công tác', () => {
  it('reads the hour', () => {
    const t = (s: string) => parseTime(normalizeVi(s))
    expect([t('CN này 19:30'), t('7h tối'), t('7 giờ rưỡi sáng'), t('2h chiều'), t('1h trưa'), t('ngày 20/12'), t('25h')]).toEqual(['19:30', '19:00', '07:30', '14:00', '13:00', null, null])
  })

  it('one weekday is the coming one; only "mỗi" repeats', () => {
    expect(parseWhen('CN này 19:30', today)).toEqual({ dates: ['2026-12-20'], time: '19:30' })
    expect(parseWhen('Chủ nhật tuần sau', today)).toEqual({ dates: ['2026-12-27'], time: null })
    expect(parseWhen('tối mai 7h', today)).toEqual({ dates: ['2026-12-16'], time: '19:00' })
    expect(parseWhen('Ngày mai T4 16/12', today)).toMatchObject({ dates: ['2026-12-16'] })
    expect(parseWhen('Hôm nay T3 15/12', today)).toMatchObject({ dates: [today] })
    expect(parseWhen('T7 19/12', today)).toMatchObject({ dates: ['2026-12-19'] })
    expect(parseWhen('20/12 và 27/12 lúc 7h', today)).toEqual({ dates: ['2026-12-20', '2026-12-27'], time: '07:00' })
    expect(parseWhen('mỗi Chủ nhật đến hết tháng 12', today)).toMatchObject({ dates: ['2026-12-20', '2026-12-27'] })
    expect(parseWhen('lúc nào cũng được', today)).toHaveProperty('error')
  })

  it('reads the branches', () => {
    expect(branchesIn('Ấu, Thiếu', branches)).toEqual(['au', 'thieu'])
    expect(branchesIn('ngành Ấu Nhi', branches)).toEqual(['au'])
    expect(branchesIn('không biết', branches)).toEqual([])
  })

  it('a whole sentence keeps hour and branches out of the name', () => {
    const r: any = demoEventAction('Tạo công tác Bán hàng tối mai 19:30 cho Ấu và Thiếu', { today, profile: { role: 'SUPER_ADMIN' } as any, branches, members, events: [] })
    expect(r.action.payload.workEvents).toEqual({ title: 'Bán hàng', dates: ['2026-12-16'], startTime: '19:30', branchIds: ['au', 'thieu'] })
  })
})

describe('người hỗ trợ khi điểm danh nhanh', () => {
  const pool = members.filter(m => m.branchId === 'au'), out = members.filter(m => m.branchId !== 'au')
  it('adds someone from another branch', () => {
    const r: any = parseAbsentees('An vắng, Hoàng Long hỗ trợ', pool, out)
    expect(r.marks).toEqual([{ memberId: 'an', status: 'ABSENT' }, { memberId: 'long', status: 'PRESENT' }])
    expect(markPreview(['au'], r.marks, branches, members as any, ['long'])).toEqual(['Ngành Ấu Nhi: 1/2 có mặt', '❌ Vắng không phép: Giuse Trần Văn An (Ấu Nhi)', '🤝 Hỗ trợ: Giuse Nguyễn Hoàng Long (Thiếu Nhi)'])
  })
  it('explains instead of marking the wrong way', () => {
    expect(parseAbsentees('Long', pool, out)).toMatchObject({ error: expect.stringContaining('Giuse Nguyễn Hoàng Long không thuộc ngành') })
    expect(parseAbsentees('An hỗ trợ', pool, out)).toMatchObject({ error: expect.stringContaining('không cần ghi hỗ trợ') })
  })
})

describe('hoàn tác điểm danh', () => {
  it('puts back what was there and keeps what others changed since', () => {
    const m = (memberId: string, status: string): any => ({ eventId: 'e', memberId, memberName: '', branchId: 'au', status })
    const r = revertMarks([m('an', 'LATE')], [{ memberId: 'an', status: 'PRESENT' }, { memberId: 'binh', status: 'PRESENT' }, { memberId: 'long', status: 'PRESENT' }], [m('an', 'PRESENT'), m('binh', 'PRESENT'), m('long', 'ABSENT')])
    expect(r.restore.map(x => [x.memberId, x.status])).toEqual([['an', 'LATE']])
    expect(r.remove).toEqual(['binh'])
  })
})

describe('xếp người', () => {
  it('who did it least comes first, someone busy that week last', () => {
    const others = { ...data, members: [...members, member('chi', 'Anna Chi', 'au')] }
    expect(candidates(others, 'ICE_CREAM', 'au', '2026-12-20').map(c => [c.member.id, c.count, c.busy])).toEqual([['chi', 0, false], ['an', 2, false], ['binh', 0, true]])
  })
  it('finds the next open day: Sunday, or the branch\'s reading day', () => {
    expect(nextOpenDate(data, 'ICE_CREAM', 'au', today)).toBe('2026-12-20')
    expect(nextOpenDate(data, 'READING', 'au', today)).toBe('2026-12-17') // thứ 3 đã có người
    expect(nextOpenDate(data, 'READING', 'thieu', today)).toBe('2026-12-21')
  })
})

describe('xem một người, ai vắng nhiều', () => {
  const work = ['01', '06', '08', '13'].map(d => ({ id: d, kind: 'WORK', title: `Công tác ${d}`, date: `2026-12-${d}`, branchIds: null, notes: null, createdAt: '' }))
  const marks = [...work.slice(0, 3).map(e => ({ eventId: e.id, memberId: 'an', memberName: 'Giuse Trần Văn An', branchId: 'au', status: 'ABSENT' })), ...work.slice(0, 2).map(e => ({ eventId: e.id, memberId: 'long', memberName: 'Giuse Nguyễn Hoàng Long', branchId: 'thieu', status: 'EXCUSED' }))]
  const ask = (role: string, branchId: string | null) => demoAnswer('Tháng này ai vắng công tác nhiều?', { data, profile: { role, branchId } as any, today, events: work as any, marks: marks as any })!
  it('lists 3 or more, then who is close to it, with a message to send', () => {
    const r = ask('SUPER_ADMIN', null)
    expect(r.text).toContain('• Giuse Trần Văn An (Ấu Nhi): nghỉ 3 buổi – 01/12, 06/12, 08/12')
    expect(r.text).toContain('Đã nghỉ 2 buổi:\n• Giuse Nguyễn Hoàng Long (Thiếu Nhi): nghỉ 2 buổi, 2 có phép')
    expect(r.message).toContain('Chào bạn')
    expect(ask('BRANCH_ADMIN', 'thieu').text).not.toContain('An (Ấu Nhi)')
    expect(ask('BRANCH_ADMIN', 'thieu').message).toBeUndefined()
  })
  it('finds and describes one person', () => {
    expect(findPeople('hoàng long', data).map(m => m.id)).toEqual(['long'])
    const text = personAnswer(members[0] as any, { ...data, schedules: [], orgEvents: work, orgMarks: marks }, today)
    expect(text).toContain('📅 2026–2027 · Ấu Nhi, chưa xếp lớp')
    expect(text).toContain('❌ 3 vắng')
    expect(text).toContain('• 08/12 Công tác 08: Vắng')
  })
})

describe('chỉ gửi Gemini phần liên quan', () => {
  it('sends only what the question is about', () => {
    expect(topicsOf('Tuần này ai đọc sách?')).toEqual({ attendance: false, meetings: false, breakfast: false, assign: false })
    expect(topicsOf('Ai vắng nhiều nhất?')).toMatchObject({ attendance: true, meetings: false })
    expect(topicsOf('Họp tháng 12 có việc gì cần làm?')).toMatchObject({ meetings: true, breakfast: false })
    expect(topicsOf('Chủ nhật này ăn sáng món gì')).toMatchObject({ breakfast: true })
    expect(topicsOf('Xếp người bán kem cho công bằng')).toMatchObject({ assign: true })
  })
  it('"Nghĩa Sĩ" is not "nghỉ"', () => {
    expect(topicsOf('Tối thứ 7 gói quà cho ngành Nghĩa Sĩ')).toEqual({ attendance: false, meetings: false, breakfast: false, assign: false })
    expect(topicsOf('Ai xin nghỉ tuần này?')).toMatchObject({ attendance: true })
  })
  it('a follow-up keeps the topic of the question before', () => {
    expect(topicsOf('còn ngành Ấu?', [{ from: 'user', text: 'Ai vắng nhiều?' }, { from: 'ai', text: '…' }])).toMatchObject({ attendance: true })
  })
})
