export type Role = 'SUPER_ADMIN' | 'BRANCH_ADMIN' | 'BRANCH_SECRETARY'
export type TaskCode = string
export type ScheduleStatus = 'UNASSIGNED' | 'ASSIGNED' | 'UPCOMING' | 'REMINDED' | 'COMPLETED' | 'MISSED' | 'CANCELLED'
export type AssigneeType = 'MEMBER' | 'CLASS'

export interface Branch { id: string; code: string; name: string; colorHex: string; rotationIndex: number }
export interface Profile { id: string; fullName: string; role: Role; branchId: string | null }
export interface ClassGroup { id: string; branchId: string; name: string }
export interface Member { id: string; branchId: string; classId?: string | null; fullName: string; active: boolean }
/** Which branch and class a member was in during one school year (`year` = the year it starts in) */
export interface Enrollment { memberId: string; year: number; branchId: string; classId: string | null; active: boolean }
export interface TaskType { id: string; code: TaskCode; name: string; icon: string }
export interface TaskTypeBranchTime { taskTypeId: string; branchId: string; startTime: string; fixedDayOfWeek?: number | null }
export interface Assignee { id?: string; type: AssigneeType; memberId?: string; classId?: string; label: string }
export interface Schedule {
  id: string
  taskTypeId: string
  taskCode: TaskCode
  taskName: string
  taskIcon: string
  branchId: string
  date: string
  startTime?: string | null
  status: ScheduleStatus
  notes?: string | null
  assignees: Assignee[]
  reminderOffsets: number[]
  createdBy?: string | null
  completedAt?: string | null
  completedBy?: string | null
}
export interface ReadingRotationConfig { startDate: string; startBranchId: string }
export interface AppNotification { id:string; scheduleId?:string|null; title:string; body:string; readAt?:string|null; createdAt:string }
export type AttendanceStatus = 'PRESENT' | 'LATE' | 'EXCUSED' | 'ABSENT'
// One per assigned member/class of a schedule, plus substitutes (members who came in someone's place)
export interface Attendance { scheduleId: string; memberId?: string | null; classId?: string | null; status: AttendanceStatus; isSubstitute: boolean }
/** A member saying "I took part" (through the thư ký login), waiting for the branch leader to confirm or remove it; earns no points yet */
export interface Checkin { id: string; scheduleId: string; memberId: string; checkedInAt: string }
export interface AppData { branches: Branch[]; taskTypes: TaskType[]; members: Member[]; classes: ClassGroup[]; schedules: Schedule[]; rotation: ReadingRotationConfig; notifications: AppNotification[]; taskTypeBranchTimes: TaskTypeBranchTime[]; attendance: Attendance[]; checkins: Checkin[]; orgEvents?: OrgEvent[]; orgMarks?: EventMark[]
  /** People and classes no longer in use: never offered for new work, only there so old records keep their names */
  formerMembers?: Member[]; formerClasses?: ClassGroup[]
  enrollments?: Enrollment[] }
export interface PendingAction {
  id: string
  intent: string
  previewTitle: string
  previewLines: string[]
  payload: Record<string, unknown>
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED'
}
export interface MeetingFile { id: string; meetingId: string; name: string; path: string; mime: string | null; size: number | null; createdAt: string; url: string | null }
export interface MeetingSummary { points: string[]; actions: { task: string; owner: string; due: string }[]; skipped?: string[] }
export interface MeetingViewer { userId: string; name: string; viewedAt: string | null }
export interface Meeting {
  id: string; title: string; date: string; notes: string | null; createdAt: string; notifiedAt: string | null
  summary: MeetingSummary | null; summarizedAt: string | null
  files: MeetingFile[]; viewedByMe: boolean
  /** Ban điều hành only: every branch leader and when they opened it (null = not yet) */
  viewers: MeetingViewer[] | null
}
/** Họp or công tác that Ban điều hành marks attendance for, branch by branch */
export type EventKind = 'MEETING' | 'WORK'
/**
 * meetingId: the Họp tháng (documents) this attendance belongs to, if any.
 * branchId: a WORK event's responsible branch; null means the whole Đoàn.
 */
/** branchIds: the branches responsible for a công tác; null or empty = the whole Đoàn */
export interface OrgEvent { id: string; kind: EventKind; title: string; date: string; startTime?: string | null; notes: string | null; createdAt: string; meetingId?: string | null; branchIds?: string[] | null }
/** One member's attendance at an event; branchId is their branch on that day */
export interface EventMark { eventId: string; memberId: string; memberName: string; branchId: string; status: AttendanceStatus }
export interface BreakfastItem { id: string; name: string; note: string | null; active: boolean; sortOrder: number }
export type BreakfastWeekStatus = 'OPEN' | 'SKIPPED' | 'ORDERED'
export interface BreakfastWeek { weekDate: string; status: BreakfastWeekStatus; finalItemIds: string[]; note: string | null; orderedAt: string | null; notifiedAt: string | null }
/** One branch's choice for a Sunday; itemIds are in order of preference (① ② ③) */
export interface BreakfastBallot { weekDate: string; branchId: string; itemIds: string[]; headcount: number | null; updatedBy: string | null; updatedAt: string }
