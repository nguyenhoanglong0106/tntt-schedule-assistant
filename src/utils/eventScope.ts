import type { Branch, Member, OrgEvent } from '@/types'

/** Branches whose full roster is expected at an event. Helpers outside this list are marked individually. */
export function eventBranchIds(event: OrgEvent, branches: Branch[]): string[] {
  if (event.kind === 'WORK' && event.branchId) return branches.some(b => b.id === event.branchId) ? [event.branchId] : []
  return branches.map(b => b.id)
}

export const eventIncludesBranch = (event: OrgEvent, branchId: string | null | undefined) =>
  !!branchId && (event.kind !== 'WORK' || !event.branchId || event.branchId === branchId)

/** The default roster. Members from another branch are never pulled in implicitly. */
export function eventRosterMembers(event: OrgEvent, branches: Branch[], members: Member[]): Member[] {
  const ids = new Set(eventBranchIds(event, branches))
  return members.filter(m => m.active && ids.has(m.branchId))
}

export function eventScopeLabel(event: OrgEvent, branches: Branch[]): string {
  if (event.kind !== 'WORK' || !event.branchId) return 'Cả Đoàn'
  return branches.find(b => b.id === event.branchId)?.name ?? 'Ngành đã chọn'
}
