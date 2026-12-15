import { expect, it } from 'vitest'
import { nameWithClass, sortByClass } from '../src/utils/memberClass'

const classes = ['Ấu Nhi 10A', 'Ấu Nhi 2A', 'Ấu Nhi 1B'].map((name, i) => ({ id: `c${i}`, branchId: 'b', name }))
const m = (fullName: string, classId: string | null) => ({ id: fullName, branchId: 'b', classId, fullName, active: true })

it('people come in class order, then by name, those without a class last', () => {
  const list = [m('An', null), m('Bình', 'c0'), m('Dũng', 'c1'), m('Chi', 'c1'), m('Yến', 'c2')]
  expect(sortByClass(list, classes).map(x => nameWithClass(x, classes))).toEqual(['Yến (Ấu Nhi 1B)', 'Chi (Ấu Nhi 2A)', 'Dũng (Ấu Nhi 2A)', 'Bình (Ấu Nhi 10A)', 'An'])
})
