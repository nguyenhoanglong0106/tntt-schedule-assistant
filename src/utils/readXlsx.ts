/** Reads the text of an Excel .xlsx file in the browser, without a library: a .xlsx is a zip of XML files */
export type Sheet = { name: string; rows: string[][] }

async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf), files = new Map<string, () => Promise<string>>()
  let end = buf.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('Không đọc được file. Hãy chọn file Excel đuôi .xlsx.')
  const utf8 = new TextDecoder()
  let p = v.getUint32(end + 16, true)
  for (let i = v.getUint16(end + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true)
    files.set(utf8.decode(new Uint8Array(buf, p + 46, nameLen)), async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
      const raw = new Blob([new Uint8Array(buf, start, size)])
      return method === 0 ? raw.text() : new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
    })
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  return files
}

const tags = (el: Document | Element, name: string) => [...el.getElementsByTagNameNS('*', name)]
// <rPh> holds phonetic hints, not text
const textOf = (el: Element) => tags(el, 't').filter(t => t.parentElement?.localName !== 'rPh').map(t => t.textContent ?? '').join('')
/** "C5" → [4, 2] (row, column) */
function cellAt(ref: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!
  return [Number(m[2]) - 1, [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1]
}

export async function readXlsx(file: Blob): Promise<Sheet[]> {
  const buf = await file.arrayBuffer()
  if (buf.byteLength > 8 && new DataView(buf).getUint32(0) === 0xd0cf11e0) throw new Error('File này là Excel đời cũ (.xls) hoặc có mật khẩu. Hãy mở bằng Excel, chọn Lưu thành (Save As) → Excel Workbook (.xlsx) rồi tải lại.')
  if (typeof DecompressionStream === 'undefined') throw new Error('Trình duyệt này quá cũ để đọc file Excel. Hãy cập nhật trình duyệt hoặc dùng máy tính.')
  const files = await unzip(buf)
  const xml = async (path: string) => { const f = files.get(path); return f ? new DOMParser().parseFromString(await f(), 'application/xml') : null }
  const book = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels')
  if (!book || !rels) throw new Error('Không đọc được file. Hãy chọn file Excel đuôi .xlsx.')
  const target = new Map(tags(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']))
  const shared = await xml('xl/sharedStrings.xml')
  const strings = shared ? tags(shared, 'si').map(textOf) : []

  const out: Sheet[] = []
  for (const s of tags(book, 'sheet')) {
    if ((s.getAttribute('state') ?? 'visible') !== 'visible') continue
    const id = [...s.attributes].find(a => a.localName === 'id')?.value ?? null
    const path = target.get(id) ?? ''
    const doc = await xml(path.startsWith('/') ? path.slice(1) : `xl/${path}`)
    if (!doc) continue
    const rows: string[][] = []
    let next = 0
    for (const row of tags(doc, 'row')) {
      const r = row.getAttribute('r') ? Number(row.getAttribute('r')) - 1 : next
      next = r + 1
      let col = 0
      for (const c of tags(row, 'c')) {
        if (c.getAttribute('r')) col = cellAt(c.getAttribute('r')!)[1]
        const type = c.getAttribute('t'), value = tags(c, 'v')[0]?.textContent ?? ''
        const text = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? textOf(c) : type === 'e' ? '' : value
        if (text.trim()) (rows[r] ??= [])[col] = text.replace(/\s+/g, ' ').trim()
        col++
      }
    }
    // A merged cell (one class name beside several people) keeps its text only in the first cell: give it to all of them
    for (const m of tags(doc, 'mergeCell')) {
      const [a, b] = (m.getAttribute('ref') ?? '').split(':')
      if (!a || !b) continue
      const [r1, c1] = cellAt(a), [r2, c2] = cellAt(b)
      const text = rows[r1]?.[c1]
      if (text && c1 === c2) for (let r = r1; r <= r2 && r < rows.length; r++) (rows[r] ??= [])[c1] = text
    }
    out.push({ name: s.getAttribute('name') ?? '', rows: Array.from(rows, r => Array.from(r ?? [], x => x ?? '')) })
  }
  return out
}
