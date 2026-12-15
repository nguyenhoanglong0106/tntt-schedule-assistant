// Raises the app version in app-version.json and prints it: YYYY.MMDD.NNNN, by Vietnam date.
// Same day: one higher (2026.1215.0001 → 2026.1215.0002). A new day starts over: 2026.1216.0001.
// Run before every push to GitHub (npm run version:bump); the pre-push hook does it if forgotten.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function nextVersion(version, now = Date.now()) {
  const m = /^(\d{4})\.(\d+)\.(\d+)$/.exec(version)
  if (!m) throw new Error(`app-version.json: "${version}" không đúng dạng NĂM.THÁNGNGÀY.0001`)
  const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10)
  const day = `${today.slice(0, 4)}.${today.slice(5, 7)}${today.slice(8, 10)}`
  return `${day}.${String(`${m[1]}.${m[2]}` === day ? Number(m[3]) + 1 : 1).padStart(4, '0')}`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('../app-version.json', import.meta.url))
  try {
    const next = nextVersion(JSON.parse(readFileSync(file, 'utf8')).version)
    writeFileSync(file, `${JSON.stringify({ version: next }, null, 2)}\n`)
    console.log(next)
  } catch (e) { console.error(e.message); process.exit(1) }
}
