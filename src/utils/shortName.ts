/** Last two words: "Giuse Nguyễn Hoàng Long" → "Hoàng Long" */
export const shortName = (fullName: string) => fullName.trim().split(/\s+/).slice(-2).join(' ')

/** Short names for a list shown together; two different people who would read the same keep their full names */
export function shortNames(people: { memberId: string; memberName: string }[]): (memberName: string) => string {
  const ids = new Map<string, Set<string>>()
  for (const p of people) {
    const key = shortName(p.memberName).toLocaleLowerCase('vi')
    ids.set(key, (ids.get(key) ?? new Set()).add(p.memberId))
  }
  return name => (ids.get(shortName(name).toLocaleLowerCase('vi'))?.size ?? 0) > 1 ? name.trim() : shortName(name)
}
