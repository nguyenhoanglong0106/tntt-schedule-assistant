import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
const { rememberCheckin, forgetCheckin, undoTokenFor, undoMinutesLeft } = await import('../src/services/myCheckins')

const t0 = Date.parse('2026-11-29T08:00:00+07:00')
const at = new Date(t0).toISOString()
const min = 60_000

describe('taking back a check-in from this phone', () => {
  beforeEach(() => store.clear())

  it('works for 10 minutes, then not any more', () => {
    rememberCheckin('c1', 'tok', at, t0)
    expect(undoTokenFor('c1', t0 + 9 * min)).toBe('tok')
    expect(undoMinutesLeft('c1', t0 + 9 * min + 1)).toBe(1)
    expect(undoTokenFor('c1', t0 + 10 * min)).toBeNull()
    expect(undoMinutesLeft('c1', t0 + 10 * min)).toBe(0)
  })

  it('is not offered for a check-in made on another phone or without a token', () => {
    expect(undoTokenFor('someone-else', t0)).toBeNull()
    rememberCheckin('c2', null, at, t0) // already checked in from another phone: the server gave no token
    expect(undoTokenFor('c2', t0)).toBeNull()
    expect(undoMinutesLeft('c2', t0)).toBe(0)
  })

  it('forgets undone and expired ones', () => {
    rememberCheckin('c1', 'a', at, t0)
    forgetCheckin('c1')
    expect(undoTokenFor('c1', t0)).toBeNull()
    rememberCheckin('old', 'b', at, t0)
    rememberCheckin('new', 'c', new Date(t0 + 30 * min).toISOString(), t0 + 30 * min)
    expect(Object.keys(JSON.parse(store.get('tntt-my-checkins-v1')!))).toEqual(['new'])
  })
})
