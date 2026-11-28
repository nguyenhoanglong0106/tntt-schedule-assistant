// Check-ins made on this phone, with the secret token that lets this phone (and only it) take one back for a while.
// The thư ký login is shared by the whole branch, so the token, not the account, is what proves "it was me".
export const UNDO_MINUTES = 10 // same as undo_self_check_in() on the server
const KEY = 'tntt-my-checkins-v1'
type Mine = Record<string, { token: string | null; at: string }>

function read(): Mine {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} }
}
function write(m: Mine) {
  try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* storage blocked: undo just isn't offered */ }
}
const fresh = (at: string, now: number) => now - Date.parse(at) < UNDO_MINUTES * 60_000

export function rememberCheckin(id: string, token: string | null, at: string, now = Date.now()) {
  const m = read()
  // Forget the ones that can no longer be taken back, so this never grows
  for (const k of Object.keys(m)) if (!fresh(m[k].at, now)) delete m[k]
  m[id] = { token, at }
  write(m)
}
export function forgetCheckin(id: string) { const m = read(); delete m[id]; write(m) }

/** The token to take back this check-in, while this phone made it and it is still within the undo window */
export function undoTokenFor(id: string, now = Date.now()): string | null {
  const e = read()[id]
  return e?.token && fresh(e.at, now) ? e.token : null
}
/** Minutes left to take it back (rounded up), or 0 */
export function undoMinutesLeft(id: string, now = Date.now()): number {
  const e = read()[id]
  if (!e?.token) return 0
  const left = UNDO_MINUTES * 60_000 - (now - Date.parse(e.at))
  return left > 0 ? Math.ceil(left / 60_000) : 0
}
