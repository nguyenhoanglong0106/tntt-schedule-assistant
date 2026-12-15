import type { Branch, Member, OrgEvent } from '@/types'

/** A công tác given to some branches only; otherwise the whole Đoàn is expected */
export const isScoped = (event: OrgEvent) => event.kind === 'WORK' && !!event.branchIds?.length

/** Branches whose full roster is expected at an event. Helpers outside this list are marked individually. */
export function eventBranchIds(event: OrgEvent, branches: Branch[]): string[] {
  return branches.filter(b => eventIncludesBranch(event, b.id)).map(b => b.id)
}

export const eventIncludesBranch = (event: OrgEvent, branchId: string | null | undefined) =>
  !!branchId && (!isScoped(event) || event.branchIds!.includes(branchId))

/** The default roster. Members from another branch are never pulled in implicitly. */
export function eventRosterMembers(event: OrgEvent, branches: Branch[], members: Member[]): Member[] {
  const ids = new Set(eventBranchIds(event, branches))
  return members.filter(m => m.active && ids.has(m.branchId))
}

/** "Cả Đoàn", "Ấu" or "Ấu, Thiếu"; short: "2 ngành" where there is room for one name only */
export function eventScopeLabel(event: OrgEvent, branches: Branch[], short = false): string {
  if (!isScoped(event)) return 'Cả Đoàn'
  const names = branches.filter(b => event.branchIds!.includes(b.id)).map(b => b.name)
  return short && names.length > 1 ? `${names.length} ngành` : names.join(', ') || 'Ngành đã chọn'
}
