// A phone only opens its keyboard when a tap gives a field focus. A field that already has focus without a keyboard
// (focused by script, or the app was left and opened again) can stay stuck on some phones: tapping it changes nothing.
const TEXT_FIELD = 'textarea,input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=date]):not([type=time]):not([type=month])'

/** Takes focus away and gives it back, inside the tap that calls this: the phone then opens the keyboard */
export function reopenKeyboard(el: HTMLInputElement | HTMLTextAreaElement) {
  let at: [number | null, number | null] | null = null
  try { at = [el.selectionStart, el.selectionEnd] } catch { /* number fields have no selection */ }
  el.blur(); el.focus({ preventScroll: true })
  try { if (at && at[0] != null) el.setSelectionRange(at[0], at[1]) } catch { /* same */ }
}

const height = () => window.visualViewport?.height ?? window.innerHeight
// The tallest the screen has been at this width = no keyboard
let width = window.innerWidth, full = height()
export const keyboardShown = () => full - height() >= 120

/** What this phone is and which field it is on: shown on the login page to be photographed when the keyboard still does not come */
export const keyboardReport = () => [
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone ? 'mở từ biểu tượng app' : 'mở bằng trình duyệt',
  `ô: ${(document.activeElement as HTMLInputElement | null)?.name || 'không'}`,
  `màn hình ${window.innerWidth}×${window.innerHeight}, thấy ${Math.round(height())}/${Math.round(full)}`,
  navigator.userAgent,
].join(' · ')

/** Every text field of the app: a tap on one that already has focus while no keyboard shows opens it again */
export function watchStuckKeyboard() {
  const measure = () => { if (window.innerWidth !== width) { width = window.innerWidth; full = height() } else full = Math.max(full, height()) }
  window.addEventListener('resize', measure); window.visualViewport?.addEventListener('resize', measure)
  let stuck: EventTarget | null = null
  document.addEventListener('pointerdown', e => {
    const el = e.target as Element | null
    stuck = e.pointerType === 'touch' && el === document.activeElement && el?.matches(TEXT_FIELD) && !keyboardShown() ? el : null
  }, true)
  document.addEventListener('click', e => {
    const el = stuck; stuck = null
    if (el && el === e.target) reopenKeyboard(el as HTMLInputElement)
  }, true)
}
