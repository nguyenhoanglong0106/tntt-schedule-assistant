import type { ClassGroup, Member } from '@/types'

// Attendance lists are one list of names with the class in brackets, "Hoàng Long (Nghĩa Sĩ 3C)", in class order
export const classNameOf = (classes: ClassGroup[], id?: string | null) => (id && classes.find(c => c.id === id)?.name) || ''

/** Choice in the class select of a member form that asks for the name of a class to make */
export const NEW_CLASS = 'NEW'

/** Class first ("Ấu Nhi 2A" before "Ấu Nhi 10A", nobody's class last), then name */
export const compareByClass = (a: { className: string; name: string }, b: { className: string; name: string }) =>
  Number(!a.className) - Number(!b.className) || a.className.localeCompare(b.className, 'vi', { numeric: true }) || a.name.localeCompare(b.name, 'vi')

export function sortByClass(members: Member[], classes: ClassGroup[]): Member[] {
  const key = (m: Member) => ({ className: classNameOf(classes, m.classId), name: m.fullName })
  return [...members].sort((a, b) => compareByClass(key(a), key(b)))
}

/** For plain text places (select options): "Hoàng Long (Nghĩa Sĩ 3C)" */
export const nameWithClass = (m: Member, classes: ClassGroup[]) => { const c = classNameOf(classes, m.classId); return c ? `${m.fullName} (${c})` : m.fullName }
