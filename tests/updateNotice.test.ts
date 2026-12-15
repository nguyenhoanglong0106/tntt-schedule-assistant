import { beforeEach, expect, it, vi } from 'vitest'
import { newlyUpdated } from '../src/composables/useUpdateChecker'

beforeEach(() => {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } })
})
it('says once that the app was updated, not on the first visit', () => {
  expect(newlyUpdated('2026.1215.0001')).toBe('')
  expect(newlyUpdated('2026.1215.0001')).toBe('')
  expect(newlyUpdated('2026.1215.0002')).toBe('2026.1215.0002')
  expect(newlyUpdated('2026.1215.0002')).toBe('')
})
