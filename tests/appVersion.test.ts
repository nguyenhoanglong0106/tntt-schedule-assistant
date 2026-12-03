import { describe, expect, it } from 'vitest'
import { appVersionLabel } from '../src/utils/appVersion'

describe('nhãn phiên bản', () => {
  it('shows the version, the build time in Vietnam time and the commit', () => {
    expect(appVersionLabel('2026.0.0001', '2026-12-04T03:55:10.000Z', '7f12790')).toBe('2026.0.0001 (04/12/2026 10:55 · 7f12790)')
  })
  it('without a build time: version and commit', () => {
    expect(appVersionLabel('2026.0.0001', 'not a date', 'dev')).toBe('2026.0.0001 (dev)')
  })
})
