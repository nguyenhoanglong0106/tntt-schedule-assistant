// Demo mode (no server AI): a small keyword reader for "tạo công tác …" and "điểm danh …".
// The real AI (ai-chat on the server) understands free Vietnamese; this only has to cover the usual phrasings.
import type { AttendanceStatus, Branch, EventMark, Member, OrgEvent, PendingAction, Profile } from '@/types'
import { addDays, startOfWeek } from '@/utils/date'
import { datesBetween, MAX_EVENT_DAYS, weeklyDates } from '@/utils/eventReport'
import { STATUS_META } from '@/utils/kpi'
import { normalizeVi } from '@/utils/normalize'
import { eventBranchIds, eventIncludesBranch } from '@/utils/eventScope'

const WEEKDAYS: [RegExp, number][] = [
  [/(^|[^a-z0-9])(cn|chu nhat)(?![a-z0-9])/, 0], [/(^|[^a-z0-9])(t2|thu 2|thu hai)(?![a-z0-9])/, 1], [/(^|[^a-z0-9])(t3|thu 3|thu ba)(?![a-z0-9])/, 2],
  [/(^|[^a-z0-9])(t4|thu 4|thu tu)(?![a-z0-9])/, 3], [/(^|[^a-z0-9])(t5|thu 5|thu nam)(?![a-z0-9])/, 4], [/(^|[^a-z0-9])(t6|thu 6|thu sau)(?![a-z0-9])/, 5],
  [/(^|[^a-z0-9])(t7|thu 7|thu bay)(?![a-z0-9])/, 6],
]
const pad = (n: number) => String(n).padStart(2, '0')
const lastOfMonth = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`
/** dd/mm without a year: this year, or next year when that day has already passed */
function dayMonth(d: number, m: number, today: string, y?: number): string {
  const year = y ?? Number(today.slice(0, 4))
  const iso = `${year}-${pad(m)}-${pad(d)}`
  return y || iso >= today ? iso : `${year + 1}-${pad(m)}-${pad(d)}`
}

/** "19:30", "7h tối", "7 giờ rưỡi sáng" → HH:MM (input already without accents) */
export function parseTime(n: string): string | null {
  const m = n.match(/(?:^|[^\d/])(\d{1,2})\s*(?:h|:|gio|g(?=\d|\s|$))\s*(\d{2}|ruoi)?(?!\d)/)
  if (!m) return null
  let h = +m[1]; const min = m[2] === 'ruoi' ? 30 : +(m[2] ?? 0)
  if (h < 12 && (/(toi|chieu)/.test(n) || (/trua/.test(n) && h < 11))) h += 12
  return h > 23 || min > 59 ? null : `${pad(h)}:${pad(min)}`
}

/** "Tạo công tác Vệ sinh Nhà Giáo Lý mỗi Chủ nhật từ nay đến hết tháng 2" → title and dates; null when it isn't such a request */
export function parseWorkRequest(message: string, today: string): { title: string; dates: string[]; time: string | null } | { error: string } | null {
  const n = normalizeVi(message)
  if (n.includes('diem danh') || !/(cong tac|ve sinh)/.test(n) || !/(^|\s)(tao|them|len lich|xep)(\s|$)/.test(n)) return null

  let title = message.trim().replace(/^\s*(tạo|thêm|lên lịch|xếp)\s+(buổi\s+)?(lịch\s+)?(công tác\s*)?/iu, '')
  title = title.split(/\s+(?:mỗi|từ|vào|đến|cả|trong|(?:hằng|hàng)\s+(?:tuần|ngày|tháng)|ngày|lúc|hôm nay|(?:sáng|trưa|chiều|tối)\s+(?:mai|nay)|\d{1,2}(?:h|:|\s*giờ)|(?:cho\s+)?ngành|cho\s+(?:chiên|ấu|thiếu|nghĩa|hiệp))(?=\s|\d|$)/iu)[0].replace(/[:,.]+$/, '').trim()
  if (!title || normalizeVi(title) === 'cong tac') title = n.includes('ve sinh') ? 'Vệ sinh Nhà Giáo Lý' : ''
  if (!title) return { error: 'Cho tôi biết tên buổi công tác, ví dụ: “Tạo công tác Dọn dẹp hang đá ngày 20/12”.' }

  const when = workDates(n, today)
  return 'error' in when ? when : { title, dates: when.dates, time: parseTime(n) }
}

/** The days a request names (input already without accents) */
export function workDates(n: string, today: string): { dates: string[] } | { error: string } {
  const from = (() => { const m = n.match(/tu (?:ngay\s*)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/); return m ? dayMonth(+m[1], +m[2], today, m[3] ? +m[3] : undefined) : today })()
  const to = (() => {
    let m = n.match(/het thang\s*(\d{1,2})(?:\s*\/\s*(\d{4}))?/)
    if (m) { const month = +m[1], y = m[2] ? +m[2] : Number(today.slice(0, 4)) + (month < Number(today.slice(5, 7)) ? 1 : 0); return lastOfMonth(y, month) }
    if (/het thang/.test(n)) return lastOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)))
    if (/het nam/.test(n)) return `${today.slice(0, 4)}-12-31`
    m = n.match(/den (?:het\s*)?(?:ngay\s*)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/)
    if (m) return dayMonth(+m[1], +m[2], today, m[3] ? +m[3] : undefined)
    m = n.match(/(\d{1,2})\s*tuan/)
    if (m) return addDays(from, 7 * +m[1] - 1)
    return null
  })()

  const weekdays = WEEKDAYS.filter(([re]) => re.test(n)).map(([, d]) => d)
  let dates: string[]
  const single = [...n.matchAll(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/g)].map(m => dayMonth(+m[1], +m[2], today, m[3] ? +m[3] : undefined))
  // "Chủ nhật này" is one day; only "mỗi / hằng tuần …" or an end date repeats
  const repeats = !!to || /(^|\s)(hang (tuan|ngay)|moi (tuan|ngay|cn|chu nhat|thu|t[2-7]|sang|trua|chieu|toi))/.test(n)
  if (weekdays.length && repeats) dates = weeklyDates(from, to ?? addDays(from, 90), weekdays)
  else if (weekdays.length && !single.length) dates = /tuan (sau|toi)/.test(n) ? weeklyDates(addDays(startOfWeek(today), 7), addDays(startOfWeek(today), 13), weekdays) : weeklyDates(today, addDays(today, 6), weekdays)
  else if (to && /(moi ngay|ca tuan|lien tuc|tu .* den)/.test(n)) dates = datesBetween(from, to)
  else {
    // One or more single days: "ngày 20/12", "20/12 và 27/12"
    dates = single
    if (/(hom|sang|trua|chieu|toi) nay/.test(n)) dates.push(today)
    if (/(ngay|sang|trua|chieu|toi) mai/.test(n)) dates.push(addDays(today, 1))
  }
  dates = [...new Set(dates)].sort()
  if (!dates.length) return { error: 'Tôi chưa rõ ngày nào. Ví dụ: “mỗi Chủ nhật đến hết tháng 2”, “ngày 20/12” hoặc “từ 21/12 đến 27/12”.' }
  if (dates.length > 60) return { error: 'Mỗi lần tạo tối đa 60 buổi. Hãy chọn khoảng thời gian ngắn hơn.' }
  if (!weekdays.length && dates.length > MAX_EVENT_DAYS) return { error: `Nhiều ngày liên tục tối đa ${MAX_EVENT_DAYS} ngày mỗi lần.` }
  return { dates }
}

type Group = { status: AttendanceStatus; names: string[] }
/** "…: cả Đoàn có mặt, vắng An, Bình trễ, Chi có phép" → who is set to what; scope = whose members all start present */
export function parseQuickMarks(message: string): { scope: 'DOAN' | 'BRANCH' | null; branchWord: string | null; groups: Group[] } {
  const n = normalizeVi(message)
  const body = n.includes(':') ? n.slice(n.indexOf(':') + 1) : n.replace(/^.*?diem danh\s*/, '')
  const scope = /ca doan/.test(n) ? 'DOAN' : /(co mat het|co mat du|du het|ca nganh|nganh minh|di du|du\b)/.test(body) ? 'BRANCH' : null
  const branchWord = n.match(/nganh ([a-z]+)/)?.[1] ?? null
  const FILLER = /\b(ca doan|ca nganh|nganh [a-z]+|co mat het|co mat du|co mat|du het|di du|du|het|vang co phep|vang khong phep|co phep|xin phep|vang|nghi|di tre|den tre|tre|den muon|muon)\b/g
  const groups: Group[] = []
  for (const seg of body.split(/[,;\n]+/)) {
    const status: AttendanceStatus | null = /(co phep|xin phep)/.test(seg) ? 'EXCUSED' : /\b(tre|muon)\b/.test(seg) ? 'LATE' : /\b(vang|nghi)\b/.test(seg) ? 'ABSENT' : /co mat/.test(seg) ? 'PRESENT' : null
    if (!status) continue
    const names = seg.replace(FILLER, ' ').split(/\s+va\s+|&/).map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 2)
    if (names.length) groups.push({ status, names })
  }
  return { scope, branchWord, groups }
}

/** Members a typed name points to: whole words first ("An" is not "Tuấn Anh"), then any part of the name for a half-typed one */
export function findMembers(name: string, pool: Member[]): Member[] {
  const q = normalizeVi(name)
  const words = pool.filter(m => ` ${normalizeVi(m.fullName)} `.includes(` ${q} `))
  return words.length ? words : pool.filter(m => normalizeVi(m.fullName).includes(q))
}

const hasWord = (name: string, pool: Member[]) => pool.some(m => ` ${normalizeVi(m.fullName)} `.includes(` ${normalizeVi(name)} `))

/** Answer to "nhập người vắng" in the Tạo công tác steps: "An, Bình trễ, Chi có phép" (a bare name = vắng) */
/** `outsiders`: people of branches outside the event, who can only be added as helpers ("Long hỗ trợ") */
export function parseAbsentees(text: string, members: Member[], outsiders: Member[] = []): { marks: { memberId: string; status: AttendanceStatus }[] } | { error: string } {
  const marks: { memberId: string; status: AttendanceStatus }[] = []
  const pool = members.filter(m => m.active)
  for (const part of normalizeVi(text).split(/[,;\n]+|\s+va\s+/)) {
    const status: AttendanceStatus = /(co phep|xin phep)/.test(part) ? 'EXCUSED' : /\b(tre|muon)\b/.test(part) ? 'LATE' : 'ABSENT'
    const helps = /(ho tro|den phu|phu giup)/.test(part)
    const name = part.replace(/\b(ho tro|den phu|phu giup|vang co phep|vang khong phep|co phep|xin phep|vang|nghi|di tre|den tre|tre|den muon|muon)\b/g, ' ').replace(/\s+/g, ' ').trim()
    if (name.length < 2) continue
    // A whole word in the other group wins over a part of a word here: "An" is not "Hoàng"
    const [mine, others] = helps && outsiders.length ? [outsiders, pool] : [pool, outsiders]
    let hits = !hasWord(name, mine) && hasWord(name, others) ? [] : findMembers(name, mine)
    if (helps && !hits.length && findMembers(name, pool).length) return { error: `“${name}” thuộc ngành của buổi này nên đã tính có mặt, không cần ghi hỗ trợ.` }
    const away = hits.length || helps ? [] : findMembers(name, outsiders)
    if (away.length) return { error: `${away.length === 1 ? away[0].fullName : `“${name}”`} không thuộc ngành của buổi này nên không tính vắng. Nếu người đó đến phụ, thêm chữ “hỗ trợ” sau tên.` }
    hits = [...new Set(hits)]
    if (!hits.length) return { error: `Tôi chưa tìm thấy “${name}”. Hãy nhập lại danh sách (cách nhau bằng dấu phẩy).` }
    if (hits.length > 1) return { error: `Có nhiều người khớp “${name}”: ${hits.map(h => h.fullName).join(', ')}. Hãy nhập lại cho rõ hơn.` }
    if (!marks.some(x => x.memberId === hits[0].id)) marks.push({ memberId: hits[0].id, status: helps ? (status === 'LATE' ? 'LATE' : 'PRESENT') : status })
  }
  if (!marks.length) return { error: 'Tôi chưa đọc được tên nào. Nhập tên người vắng cách nhau bằng dấu phẩy, gõ “đủ” nếu mọi người có mặt, hoặc “không” để chỉ tạo công tác.' }
  return { marks }
}

/** Preview lines for "everyone of these branches present, then these people" */
export function markPreview(allBranchIds: string[], marks: { memberId: string; status: AttendanceStatus }[], branches: Branch[], members: Member[], helperIds: string[] = []): string[] {
  const bName = (id: string) => branches.find(b => b.id === id)?.name ?? '?'
  const mOf = (id: string) => members.find(m => m.id === id)!
  const lines: string[] = []
  for (const b of allBranchIds) {
    const size = members.filter(m => m.active && m.branchId === b).length
    lines.push(`Ngành ${bName(b)}: ${size - marks.filter(x => mOf(x.memberId).branchId === b && x.status !== 'PRESENT').length}/${size} có mặt`)
  }
  for (const st of ['ABSENT', 'EXCUSED', 'LATE', 'PRESENT'] as AttendanceStatus[]) {
    const who = marks.filter(x => x.status === st && !helperIds.includes(x.memberId)).map(x => `${mOf(x.memberId).fullName} (${bName(mOf(x.memberId).branchId)})`)
    if (who.length) lines.push(`${STATUS_META[st].icon} ${STATUS_META[st].label}: ${who.join(', ')}`)
  }
  const helpers = marks.filter(x => helperIds.includes(x.memberId)).map(x => `${mOf(x.memberId).fullName} (${bName(mOf(x.memberId).branchId)}${x.status === 'LATE' ? ', trễ' : ''})`)
  if (helpers.length) lines.push(`🤝 Hỗ trợ: ${helpers.join(', ')}`)
  return lines
}

export const dmw = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return `${w === 0 ? 'CN' : `T${w + 1}`} ${d.slice(8, 10)}/${d.slice(5, 7)}` }

/** Builds the pending action for a công tác or quick-attendance request in demo mode; null when the message is neither */
export function demoEventAction(message: string, ctx: { today: string; profile: Profile; branches: Branch[]; members: Member[]; events: OrgEvent[] }):
  { kind: 'pending'; action: PendingAction } | { kind: 'clarify' | 'answer'; text: string } | null {
  const { today, profile, branches, members, events } = ctx
  const n = normalizeVi(message)

  const work = parseWorkRequest(message, today)
  if (work) {
    if ('error' in work) return { kind: 'clarify', text: work.error }
    if (profile.role !== 'SUPER_ADMIN') return { kind: 'answer', text: 'Chỉ Ban điều hành tạo được buổi công tác.' }
    const fresh = work.dates.filter(d => !events.some(e => e.kind === 'WORK' && e.date === d && normalizeVi(e.title) === normalizeVi(work.title)))
    if (!fresh.length) return { kind: 'answer', text: `Các ngày này đã có buổi "${work.title}" rồi.` }
    const said = n.split(/\b(?:cho|nganh)\b/).slice(1).join(' ')
    const branchIds = branches.filter(b => new RegExp(`\\b${normalizeVi(b.name).split(' ')[0]}\\b`).test(said)).map(b => b.id)
    const scope = branchIds.length && branchIds.length < branches.length ? branchIds : null
    return { kind: 'pending', action: { id: crypto.randomUUID(), intent: 'CREATE_WORK_EVENTS', payload: { workEvents: { title: work.title, dates: fresh, startTime: work.time, branchIds: scope } }, previewTitle: '🛠️ Tạo buổi công tác', previewLines: [`🛠️ Tạo ${fresh.length} buổi công tác "${work.title}":`, `${fresh.map(dmw).join(', ')}${work.time ? ` · ${work.time}` : ''}`, `Ngành: ${scope ? scope.map(id => branches.find(b => b.id === id)!.name).join(', ') : 'Cả Đoàn'}`], status: 'PENDING' } }
  }

  // A question ("còn buổi nào chưa điểm danh?") is answered elsewhere; only an instruction to mark is handled here
  if (!n.includes('diem danh') || n.includes('chua diem danh') || n.trim().endsWith('?')) return null
  if (profile.role === 'BRANCH_SECRETARY') return { kind: 'answer', text: 'Tài khoản thư ký ngành chỉ xem, không điểm danh được. Hãy nhờ trưởng ngành nhé.' }
  // Which event: the latest one so far, matching "vệ sinh" / "họp" / a word of its title when given
  const head = normalizeVi(message.split(':')[0])
  const past = events.filter(e => e.date <= today).sort((a, b) => b.date.localeCompare(a.date))
  const pick = past.find(e => /\bhop\b/.test(head) ? e.kind === 'MEETING' : /ve sinh/.test(head) ? normalizeVi(e.title).includes('ve sinh') : e.kind === 'WORK')
  if (!pick) return { kind: 'clarify', text: 'Tôi chưa tìm thấy buổi nào đã diễn ra để điểm danh. Hãy nói rõ tên buổi (vd “vệ sinh Chủ nhật vừa rồi”).' }

  const q = parseQuickMarks(message)
  const own = profile.role === 'SUPER_ADMIN' ? null : profile.branchId
  const expected = eventBranchIds(pick, branches)
  if (own && !eventIncludesBranch(pick, own)) return { kind: 'answer', text: 'Buổi công tác này không thuộc ngành bạn.' }
  const named = q.branchWord ? branches.find(b => normalizeVi(b.name).startsWith(q.branchWord!)) : undefined
  const allBranchIds = q.scope === 'DOAN' ? (own ? [own] : expected) : q.scope === 'BRANCH' ? [named?.id ?? own].filter(Boolean) as string[] : []
  if (allBranchIds.some(b => !expected.includes(b))) return { kind: 'clarify', text: 'Ngành đó không nằm trong phạm vi của buổi công tác. Nếu có người đến phụ, hãy điểm danh riêng người đó trên màn hình Công tác.' }
  if (own && allBranchIds.some(b => b !== own)) return { kind: 'answer', text: 'Bạn chỉ điểm danh được ngành mình.' }
  const marks: { memberId: string; status: AttendanceStatus }[] = []
  for (const g of q.groups) for (const name of g.names) {
    const hits = findMembers(name, members.filter(m =>m.active && expected.includes(m.branchId) && (!own || m.branchId === own)))
    if (!hits.length) return { kind: 'clarify', text: `Tôi chưa tìm thấy “${name}”${own ? ' trong ngành bạn' : ''}. Hãy kiểm tra lại tên.` }
    if (hits.length > 1) return { kind: 'clarify', text: `Có nhiều người khớp “${name}”: ${hits.map(h => h.fullName).join(', ')}. Hãy nói rõ hơn.` }
    marks.push({ memberId: hits[0].id, status: g.status })
  }
  if (!allBranchIds.length && !marks.length) return { kind: 'clarify', text: 'Cho tôi biết ngành nào có mặt và ai vắng / trễ, ví dụ: “cả Đoàn có mặt, vắng An, Bình trễ”.' }

  const lines = [`📋 ${pick.kind === 'MEETING' ? 'Họp' : 'Công tác'} "${pick.title}" · ${dmw(pick.date)}`, ...markPreview(allBranchIds, marks, branches, members)]
  return { kind: 'pending', action: { id: crypto.randomUUID(), intent: 'MARK_EVENT_ATTENDANCE', payload: { mark: { eventId: pick.id, allBranchIds, marks } }, previewTitle: '📋 Điểm danh nhanh', previewLines: lines, status: 'PENDING' } }
}

/** The marks a confirmed quick attendance saves: everyone of the given branches present, then each named person */
export function quickMarkRows(p: { allBranchIds: string[]; marks: { memberId: string; status: AttendanceStatus }[] }, members: Member[], existing: EventMark[]) {
  const rows = new Map<string, { memberId: string; memberName: string; branchId: string; status: AttendanceStatus }>()
  const branchOf = (m: Member) => existing.find(e => e.memberId === m.id)?.branchId ?? m.branchId
  for (const m of members) if (m.active && p.allBranchIds.includes(m.branchId)) rows.set(m.id, { memberId: m.id, memberName: m.fullName, branchId: branchOf(m), status: 'PRESENT' })
  for (const x of p.marks) { const m = members.find(y => y.id === x.memberId); if (m) rows.set(m.id, { memberId: m.id, memberName: m.fullName, branchId: branchOf(m), status: x.status }) }
  return [...rows.values()]
}
