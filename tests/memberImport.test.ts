import { describe, expect, it } from 'vitest'
import { matchRoster, missingFrom, parseRoster, resolveClass } from '../src/utils/memberImport'

const branches: any[] = [['chien', 'CHIEN', 'Chiên Con'], ['au', 'AU', 'Ấu Nhi'], ['thieu', 'THIEU', 'Thiếu Nhi'], ['nghia', 'NGHIA', 'Nghĩa Sĩ'], ['hiep', 'HIEP', 'Hiệp Sĩ']].map(([id, code, name]) => ({ id, code, name }))
const classes = [['c1', 'chien', 'Chiên Con 1A'], ['a1', 'au', 'Ấu Nhi 1A'], ['a2', 'au', 'Ấu Nhi 2B'], ['h1', 'hiep', 'Hiệp Sĩ 1']].map(([id, branchId, name]) => ({ id, branchId, name }))
const member = (id: string, fullName: string, branchId: string, classId: string | null, active = true) => ({ id, fullName, branchId, classId, active })
const data: any = {
  branches, classes,
  members: [member('m1', 'Giuse Nguyễn Văn An', 'chien', 'c1'), member('m2', 'Maria Trần Thị Bình', 'au', 'a1'), member('m3', 'Anna Lê Thị Cúc', 'au', 'a2')],
  formerMembers: [member('m4', 'Giuse Phạm Văn Dũng', 'hiep', 'h1', false)],
}
const parse = (rows: string[][], name = 'Sheet1') => parseRoster([{ name, rows }], branches, classes)
const cls = (t: string, hint: string | null = null) => { const r = resolveClass(t, branches, classes, hint); return r && `${r.branchId}/${r.className}` }

describe('đọc lớp', () => {
  it('understands the usual ways to write a class', () => {
    expect(['Ấu Nhi 1A', 'ấu 1a', 'AN-1A', 'Lớp Ấu Nhi 1 A', 'Au nhi 1A'].map(t => cls(t))).toEqual(Array(5).fill('au/Ấu Nhi 1A'))
    expect(cls('Thiếu 3C')).toBe('thieu/Thiếu Nhi 3C')
    expect(cls('Hiệp 1')).toBe('hiep/Hiệp Sĩ 1')
    expect(cls('1A', 'chien')).toBe('chien/Chiên Con 1A')
    expect(cls('1A')).toBeNull()
    expect(cls('Dự trưởng')).toBeNull()
  })
})

describe('đọc danh sách', () => {
  it('finds the header below a title, skips totals and signatures', () => {
    const lines = parse([['DANH SÁCH HUYNH TRƯỞNG 2027-2028'], [], ['STT', 'Họ và Tên', 'Lớp phụ trách'], ['1', 'Giuse Nguyễn Văn An', 'Ấu Nhi 1A'], ['2', 'Maria Trần Thị Bình', 'Chiên 1A'], ['', 'Tổng số: 2', ''], ['', 'Người lập bảng', '']])
    expect(lines.map(l => [l.name, l.className])).toEqual([['Giuse Nguyễn Văn An', 'Ấu Nhi 1A'], ['Maria Trần Thị Bình', 'Chiên Con 1A']])
  })

  it('joins separate saint, surname and first-name columns', () => {
    const lines = parse([['Tên Thánh', 'Họ và tên đệm', 'Tên', 'Ngành', 'Lớp'], ['Giuse', 'NGUYỄN VĂN', 'AN', 'Ấu', '2B']])
    expect(lines).toMatchObject([{ name: 'Giuse NGUYỄN VĂN AN', branchId: 'au', className: 'Ấu Nhi 2B' }])
  })

  it('takes the class from a heading row or from the sheet name', () => {
    expect(parse([['STT', 'Họ tên'], ['Lớp Ấu Nhi 1A'], ['1', 'Giuse Nguyễn Văn An'], ['Lớp Ấu Nhi 2B'], ['2', 'Anna Lê Thị Cúc']]).map(l => l.className)).toEqual(['Ấu Nhi 1A', 'Ấu Nhi 2B'])
    expect(parse([['STT', 'Họ tên'], ['1', 'Giuse Nguyễn Văn An']], 'Hiệp Sĩ 1').map(l => l.className)).toEqual(['Hiệp Sĩ 1'])
  })
})

describe('nối tên với người cũ', () => {
  const match = (rows: string[][]) => matchRoster(parse([['Họ tên', 'Lớp'], ...rows]), data)

  it('pairs names despite case, accents or a missing saint name, and brings back someone who left', () => {
    const rows = match([['nguyễn văn an', 'Ấu 1A'], ['MARIA TRẦN THỊ BÌNH', 'Ấu 1A'], ['Giuse Phạm Văn Dũng', 'Hiệp 1'], ['Phêrô Võ Văn Em', 'Thiếu 1A']])
    expect(rows.map(r => r.match)).toEqual(['m1', 'm2', 'm4', 'new'])
    expect(rows.every(r => !r.review)).toBe(true)
    expect(missingFrom(rows, data).map(m => m.id)).toEqual(['m3'])
  })

  it('asks about a near miss, a repeated name and an unreadable class', () => {
    const rows = match([['Anna Lê Thi Thị Cúc', 'Ấu 1A'], ['Giuse Nguyễn Văn An', 'Ấu 1A'], ['Giuse Nguyễn Văn An', 'Ấu 2B'], ['Maria Trần Thị Bình', 'Dự trưởng']])
    expect(rows.map(r => r.match)).toEqual(['new', 'm1', 'skip', 'skip'])
    expect(rows.map(r => !!r.review)).toEqual([true, false, true, true])
    // Bình's line could not be read, so Bình is not offered as someone who left
    expect(missingFrom(rows, data).map(m => m.id)).toEqual(['m3'])
  })

  it('two people with the same name go to the one already in that class first', () => {
    const twins: any = { ...data, members: [member('t1', 'Giuse Lê An Bình', 'chien', 'c1'), member('t2', 'Giuse Lê An Bình', 'au', 'a1')], formerMembers: [] }
    const rows = matchRoster(parse([['Họ tên', 'Lớp'], ['Giuse Lê An Bình', 'Ấu 1A'], ['Giuse Lê An Bình', 'Ấu 2B']]), twins)
    expect(rows.map(r => r.match)).toEqual(['t2', 't1'])
    expect(rows.every(r => r.review)).toBe(true)
  })
})
