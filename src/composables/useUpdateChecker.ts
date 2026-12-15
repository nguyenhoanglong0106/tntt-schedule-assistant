import { onBeforeUnmount, onMounted, ref } from 'vue'

const CHECK_EVERY = 10 * 60_000
const RELOAD_KEY = 'tntt-update-reload-at'

/** Reload to pick up a new deploy, at most once per 30s so a broken deploy can't cause a reload loop */
export function reloadForNewVersion(path?: string): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Date.now() - last < 30_000) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch { /* storage blocked: still reload once */ }
  if (path) window.location.assign(path)
  else window.location.reload()
  return true
}

/** A text field has focus: the person is typing, so the page must not reload or be covered */
export function isTyping(): boolean {
  const el = document.activeElement
  return !!el && el.matches('textarea,select,[contenteditable]:not([contenteditable=false]),input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file])')
}

type Latest = { version: string; number?: string }
async function latestVersion(): Promise<Latest | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const v = await res.json()
    return v.version ? v : null
  } catch { return null }
}

const SEEN_KEY = 'tntt-version-seen'
/** The version number when this phone runs another one than last time, else '' (also on the very first visit) */
export function newlyUpdated(current = __APP_NUMBER__): string {
  try {
    const before = localStorage.getItem(SEEN_KEY)
    if (before !== current) localStorage.setItem(SEEN_KEY, current)
    return before && before !== current ? current : ''
  } catch { return '' }
}

const ASK_AGAIN = 60 * 60_000

export function useUpdateChecker() {
  const updateAvailable = ref(false)
  const latestNumber = ref('')
  const asking = ref(false)
  const updating = ref(false)
  const updateError = ref('')
  const updatedTo = ref('')
  let timer: ReturnType<typeof setInterval> | undefined
  let doneTimer: ReturnType<typeof setTimeout> | undefined
  let putOffAt = 0

  async function checkUpdate(): Promise<boolean> {
    // The dev server has no version.json; only built deploys update themselves
    if (import.meta.env.DEV) return false
    const latest = await latestVersion()
    if (latest && latest.version !== __APP_VERSION__) { updateAvailable.value = true; latestNumber.value = latest.number ?? '' }
    return updateAvailable.value
  }

  async function applyUpdate(): Promise<boolean> {
    updating.value = true; updateError.value = ''
    try { await (await navigator.serviceWorker?.getRegistration())?.update() } catch { /* the page reload alone is enough */ }
    if (reloadForNewVersion()) return true
    updating.value = false
    updateError.value = 'Chưa cập nhật được. Bạn đợi nửa phút rồi bấm Thử lại, hoặc đóng hẳn app rồi mở lại.'
    return false
  }
  function later() { asking.value = false; updateError.value = ''; putOffAt = Date.now() }

  // Opening the app or coming back to it is when the card asks. Never a reload without a tap: people did not understand
  // why the app started over, and it closed the keyboard of someone coming back from Zalo with their password.
  // Not over a field being typed in or an open sheet; the bar at the bottom shows there instead.
  async function ask() {
    if (document.visibilityState !== 'visible' || !await checkUpdate()) return
    if (!isTyping() && !document.querySelector('.sheet-overlay') && Date.now() - putOffAt > ASK_AGAIN) asking.value = true
  }

  onMounted(() => {
    updatedTo.value = newlyUpdated()
    if (updatedTo.value) doneTimer = setTimeout(() => { updatedTo.value = '' }, 8000)
    ask()
    document.addEventListener('visibilitychange', ask)
    timer = setInterval(() => { if (document.visibilityState === 'visible') checkUpdate() }, CHECK_EVERY)
  })
  onBeforeUnmount(() => { document.removeEventListener('visibilitychange', ask); clearInterval(timer); clearTimeout(doneTimer) })

  return { updateAvailable, latestNumber, asking, updating, updateError, updatedTo, applyUpdate, later }
}
