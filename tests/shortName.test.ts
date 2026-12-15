import { describe, expect, it } from 'vitest'
import { shortName, shortNames } from '../src/utils/shortName'

describe('tên rút gọn', () => {
  it('keeps the last two words', () => {
    expect(shortName('Giuse Nguyễn Hoàng Long')).toBe('Hoàng Long')
    expect(shortName('  Anna  Nguyễn Thị Ánh   Phượng ')).toBe('Ánh Phượng')
    expect(shortName('Long')).toBe('Long')
  })
  it('keeps full names when two people would read the same', () => {
    const short = shortNames([
      { memberId: '1', memberName: 'Giuse Nguyễn Hoàng Long' }, { memberId: '2', memberName: 'Phêrô Trần Hoàng Long' }, { memberId: '3', memberName: 'Anna Vũ Ngọc Thùy Linh' },
    ])
    expect(['Giuse Nguyễn Hoàng Long', 'Phêrô Trần Hoàng Long', 'Anna Vũ Ngọc Thùy Linh'].map(short)).toEqual(['Giuse Nguyễn Hoàng Long', 'Phêrô Trần Hoàng Long', 'Thùy Linh'])
  })
})
