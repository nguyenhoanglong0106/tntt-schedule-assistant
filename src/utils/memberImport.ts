import type { AppData, Branch, ClassGroup, Member } from '@/types'
import { normalizeVi } from './normalize'
import type { Sheet } from './readXlsx'
import { allMembers } from './schoolYear'

/** One person read from the yearly Excel list */
export type RosterLine = { name: string; where: string; classText: string; branchId: string | null; className: string | null }
/** match: the person already in the app; 'new' adds someone; 'skip' leaves the line out. review: why the user should look at it */
export type RosterRow = RosterLine & { match: string | 'new' | 'skip'; review: string | null }

const norm = (s: string) => normalizeVi(s).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const ALIASES: Record<string, string[]> = { CHIEN: ['chien con', 'chien', 'cc'], AU: ['au nhi', 'au', 'an'], THIEU: ['thieu nhi', 'thieu', 'tn'], NGHIA: ['nghia si', 'nghia', 'ns'], HIEP: ['hiep si', 'hiep', 'hs'] }
const CODE = /^\d{1,2}[a-z]?$/

/** "Ấu Nhi 1A", "Ấu 1a", "AN-1A", "Lớp 1A" (with a branch known from elsewhere) → the branch and its class name */
export function resolveClass(text: string, branches: Branch[], classes: ClassGroup[], hint: string | null = null): { branchId: string; className: string | null } | null {
  const t = norm(text).replace(/^(lop|nganh) /, '')
  if (!t) return null
  const same = classes.filter(c => norm(c.name) === t)
  const exact = same.find(c => c.branchId === hint) ?? (same.length === 1 ? same[0] : undefined)
  if (exact) return { branchId: exact.branchId, className: exact.name }
  const named = (branchId: string, code: string) => {
    const own = classes.filter(c => c.branchId === branchId)
    const codeOf = (c: ClassGroup) => norm(c.name).replace(/ (?=[a-z]$)/, '').split(' ').pop()
    const known = own.find(c => codeOf(c) === code)
    // A class never seen before is named like the others of its branch
    const prefix = own.map(c => /^(.*\S)\s+\d{1,2}\s?[a-z]?$/i.exec(c.name)?.[1]).find(Boolean) ?? branches.find(b => b.id === branchId)!.name
    return { branchId, className: known?.name ?? `${prefix} ${code.toUpperCase()}` }
  }
  for (const b of branches) {
    for (const alias of [norm(b.name), ...(ALIASES[b.code] ?? [])]) {
      if (t === alias) return { branchId: b.id, className: null }
      if (!t.startsWith(alias)) continue
      const code = t.slice(alias.length).replace(/ /g, '')
      if (CODE.test(code)) return named(b.id, code)
    }
  }
  if (!hint) return null
  const code = t.replace(/ /g, '')
  return CODE.test(code) ? named(hint, code) : { branchId: hint, className: text.trim() }
}

type Cols = { saint: number; full: number; last: number; first: number; cls: number; branch: number }
function headerOf(row: string[]): Cols | null {
  const c: Cols = { saint: -1, full: -1, last: -1, first: -1, cls: -1, branch: -1 }
  const set = (k: keyof Cols, i: number) => { if (c[k] < 0) c[k] = i }
  row.forEach((cell, i) => {
    const t = norm(cell)
    if (!t || t.length > 40) return
    if (/^ten thanh$/.test(t)) set('saint', i)
    else if (/^ho( va)?( ten)? (ten )?(dem|lot)\b/.test(t) || t === 'ho') set('last', i)
    else if (/\bho (va )?ten\b/.test(t) || /^(huynh truong|giao ly vien|thanh vien|glv)$/.test(t)) set('full', i)
    else if (t === 'ten') set('first', i)
    else if (/^(ten )?lop\b/.test(t) || /phu trach/.test(t)) set('cls', i)
    else if (/^nganh\b/.test(t)) set('branch', i)
  })
  return c.full >= 0 || c.first >= 0 ? c : null
}

const capitals = (s: string) => s === s.toLocaleUpperCase('vi') ? s.toLocaleLowerCase('vi').replace(/(^|\s)\S/g, x => x.toLocaleUpperCase('vi')) : s

/** Finds the people in the sheets. A class may come from a "Lớp" column, a heading row above the names, or the sheet's name. */
export function parseRoster(sheets: Sheet[], branches: Branch[], classes: ClassGroup[]): RosterLine[] {
  const out: RosterLine[] = []
  for (const sheet of sheets) {
    const ofSheet = resolveClass(sheet.name, branches, classes)
    let cols: Cols | null = null
    let section = ofSheet
    sheet.rows.forEach((row, i) => {
      const header = headerOf(row)
      if (header) { cols = header; return }
      const filled = row.filter(Boolean)
      if (filled.length === 1) { const s = resolveClass(filled[0], branches, classes, section?.branchId ?? null); if (s && norm(filled[0]).split(' ').length <= 5 && (s.className === null || classes.some(c => c.name === s.className) || /\d/.test(filled[0]))) { section = s; return } }
      if (!cols) return
      const at = (n: number) => n >= 0 ? row[n] ?? '' : ''
      const name = [at(cols.saint), cols.full >= 0 ? at(cols.full) : `${at(cols.last)} ${at(cols.first)}`].join(' ').replace(/\s+/g, ' ').trim()
      // Totals, signatures and notes below the list are not people
      if (name.split(' ').length < 2 || /\d|:/.test(name) || /^(tong|nguoi lap|ngay|ghi chu|ban dieu hanh|ky ten)\b/.test(norm(name))) return
      const branch = resolveClass(at(cols.branch), branches, classes)?.branchId ?? null
      const classText = at(cols.cls)
      const found = classText ? resolveClass(classText, branches, classes, branch ?? section?.branchId ?? null) : branch ? { branchId: branch, className: null } : section
      out.push({ name: capitals(name), where: `${sheets.length > 1 ? `${sheet.name}, ` : ''}dòng ${i + 1}`, classText: classText || at(cols.branch), branchId: found?.branchId ?? null, className: found?.className ?? null })
    })
  }
  return out
}

const lastTwo = (n: string) => n.split(' ').slice(-2).join(' ')

/** Pairs each line with the person already in the app, so that person keeps their history */
export function matchRoster(lines: RosterLine[], data: AppData): RosterRow[] {
  const people = allMembers(data).map(m => ({ m, key: norm(m.fullName) }))
  const className = (m: Member) => data.classes.find(c => c.id === m.classId)?.name ?? null
  const used = new Set<string>(), seen = new Set<string>()
  const rank = (m: Member, l: RosterLine) => (m.active ? 4 : 0) + (m.branchId === l.branchId ? 2 : 0) + (className(m) === l.className ? 1 : 0)
  const rows = lines.map<RosterRow>(line => {
    if (!line.branchId) return { ...line, match: 'skip', review: line.classText ? `Không hiểu lớp “${line.classText}”` : 'Không có lớp hoặc ngành' }
    const key = norm(line.name)
    let found = people.filter(p => p.key === key)
    // The list may leave out the saint's name ("Nguyễn Văn An" for "Giuse Nguyễn Văn An"), or the app may
    if (!found.length && key.split(' ').length >= 3) found = people.filter(p => p.key.endsWith(` ${key}`))
    if (!found.length) found = people.filter(p => p.key.split(' ').length >= 3 && key.endsWith(` ${p.key}`))
    const free = found.filter(p => !used.has(p.m.id)).sort((a, b) => rank(b.m, line) - rank(a.m, line))
    const again = seen.has(key); seen.add(key)
    if (!free.length) return again ? { ...line, match: 'skip', review: 'Tên này có nhiều dòng trong file' } : { ...line, match: 'new', review: null }
    used.add(free[0].m.id)
    return { ...line, match: free[0].m.id, review: found.length > 1 ? `Có ${found.length} người trùng tên này` : null }
  })
  // A new name close to someone the file does not mention is probably a spelling slip
  for (const r of rows) if (r.match === 'new') {
    const near = people.find(p => p.m.active && !used.has(p.m.id) && lastTwo(p.key) === lastTwo(norm(r.name)))
    if (near) r.review = `Gần giống “${near.m.fullName}” đã có trong app`
  }
  return rows
}

/** People here now whom no line of the list stands for */
export function missingFrom(rows: RosterRow[], data: AppData): Member[] {
  const used = new Set(rows.map(r => r.match))
  // A line that could not be read still shows the person is in the list
  const unread = new Set(rows.filter(r => r.match === 'skip').map(r => norm(r.name)))
  return data.members.filter(m => !used.has(m.id) && !unread.has(norm(m.fullName)))
}
