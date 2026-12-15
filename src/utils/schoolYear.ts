import type { AppData, ClassGroup, Member } from '@/types'
import { todayISO } from './date'

// A school year runs 01/09 → 31/08 and is named by the year it starts in
export const schoolYearOf = (date: string) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) >= 9 ? 0 : 1)
export const schoolYearLabel = (year: number) => `${year}–${year + 1}`
export const schoolYearRange = (year: number) => ({ from: `${year}-09-01`, to: `${year + 1}-08-31` })

/** Everyone who has ever been in the Đoàn, those who left included (active = false), so old records keep their names */
export const allMembers = (data: AppData): Member[] => data.formerMembers?.length ? [...data.members, ...data.formerMembers] : data.members
export const allClasses = (data: AppData): ClassGroup[] => data.formerClasses?.length ? [...data.classes, ...data.formerClasses] : data.classes

/** The year the people list is in now: this school year, or the next one once its list has been imported ahead of time */
export const liveYear = (data: AppData, today = todayISO()) => Math.max(schoolYearOf(today), ...(data.enrollments ?? []).map(e => e.year))
/** The earliest year on record */
export const firstYear = (data: AppData, today = todayISO()) => Math.min(liveYear(data, today), ...(data.enrollments ?? []).map(e => e.year))

/**
 * Everyone of a school year with the branch and class they had then; `active` false = stopped during that year.
 * Someone without a record for the year keeps the one of the year before, until they leave.
 */
export function membersInYear(data: AppData, year: number, today = todayISO()): Member[] {
  if (!data.enrollments?.length || year >= liveYear(data, today)) return allMembers(data)
  const latest = new Map<string, NonNullable<AppData['enrollments']>[number]>()
  for (const e of data.enrollments) if (e.year <= year && e.year > (latest.get(e.memberId)?.year ?? -1)) latest.set(e.memberId, e)
  return allMembers(data).flatMap(m => {
    const e = latest.get(m.id)
    return e && (e.active || e.year === year) ? [{ ...m, branchId: e.branchId, classId: e.classId, active: e.active }] : []
  })
}
/** The people list as it was on a day */
export const membersOn = (data: AppData, date: string, today = todayISO()) => membersInYear(data, schoolYearOf(date), today)
