// Raises the app version in app-version.json by one: 2026.0.0001 → 2026.0.0002, and prints it.
// A new year (Vietnam time) starts over: 2027.0.0001. The middle number only changes by hand.
// Run before every push to GitHub (npm run version:bump); the pre-push hook does it if forgotten.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../app-version.json', import.meta.url))
const { version } = JSON.parse(readFileSync(file, 'utf8'))
const m = /^(\d{4})\.(\d+)\.(\d+)$/.exec(version)
if (!m) { console.error(`app-version.json: "${version}" không đúng dạng NĂM.0.0001`); process.exit(1) }
const year = new Date(Date.now() + 7 * 3600_000).getUTCFullYear()
const next = Number(m[1]) !== year ? `${year}.${m[2]}.0001` : `${m[1]}.${m[2]}.${String(Number(m[3]) + 1).padStart(4, '0')}`
writeFileSync(file, `${JSON.stringify({ version: next }, null, 2)}\n`)
console.log(next)
