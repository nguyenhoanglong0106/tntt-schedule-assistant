import { describe, expect, it } from 'vitest'
// @ts-expect-error plain script without types
import { nextVersion } from '../scripts/bump-version.mjs'
import { appVersionLabel } from '../src/utils/appVersion'

describe('nhãn phiên bản', () => {
  it('shows the version, the build time in Vietnam time and the commit', () => {
    expect(appVersionLabel('2026.1215.0001', '2026-12-04T03:55:10.000Z', '7f12790')).toBe('2026.1215.0001 (04/12/2026 10:55 · 7f12790)')
  })
  it('without a build time: version and commit', () => {
    expect(appVersionLabel('2026.1215.0001', 'not a date', 'dev')).toBe('2026.1215.0001 (dev)')
  })
})

describe('tăng phiên bản theo ngày', () => {
  const at = (s: string) => Date.parse(s)
  it('counts up within a day and starts over on a new one', () => {
    expect(nextVersion('2026.1215.0001', at('2026-12-15T08:00:00Z'))).toBe('2026.1215.0002')
    expect(nextVersion('2026.1215.0012', at('2026-12-16T01:00:00Z'))).toBe('2026.1216.0001')
    expect(nextVersion('2026.1231.0003', at('2027-01-01T01:00:00Z'))).toBe('2027.0101.0001')
  })
  it('goes by the Vietnam date', () => {
    expect(nextVersion('2026.1215.0001', at('2026-12-15T17:30:00Z'))).toBe('2026.1216.0001')
  })
  it('takes over from the old numbering', () => {
    expect(nextVersion('2026.0.0009', at('2026-12-15T08:00:00Z'))).toBe('2026.1215.0001')
  })
})
