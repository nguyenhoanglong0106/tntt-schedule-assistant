import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveAttendance = vi.fn()
vi.mock('../src/services/dataService', () => ({ saveAttendance }))

// Node has no localStorage/navigator; give the outbox a minimal phone-like environment
const store = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
const nav = { onLine: true }
vi.stubGlobal('navigator', nav)

const { saveAttendanceOrQueue, flushOutbox, applyOutbox, outboxIds, outboxError } = await import('../src/services/attendanceOutbox')
const rows = [{ memberId: 'm1', classId: null, status: 'ABSENT' as const, isSubstitute: false }]
const data: any = { attendance: [], schedules: [{ id: 's1', status: 'ASSIGNED' }, { id: 's2', status: 'ASSIGNED' }] }

describe('offline attendance', () => {
  beforeEach(() => { store.clear(); outboxIds.value = []; outboxError.value = ''; nav.onLine = true; saveAttendance.mockReset() })

  it('queues without signal and shows it as marked', async () => {
    nav.onLine = false
    expect(await saveAttendanceOrQueue('s1', rows)).toBe('queued')
    expect(saveAttendance).not.toHaveBeenCalled()
    expect(outboxIds.value).toEqual(['s1'])
    const shown = applyOutbox(data)
    expect(shown.attendance).toEqual([{ ...rows[0], scheduleId: 's1' }])
    expect(shown.schedules.find(s => s.id === 's1')?.status).toBe('COMPLETED')
  })

  it('queues when the request fails on a dropped connection', async () => {
    saveAttendance.mockRejectedValueOnce(new TypeError('Load failed'))
    expect(await saveAttendanceOrQueue('s1', rows)).toBe('queued')
    expect(outboxIds.value).toEqual(['s1'])
  })

  it('surfaces server errors instead of queueing them', async () => {
    saveAttendance.mockRejectedValueOnce({ message: 'permission denied for table attendance' })
    await expect(saveAttendanceOrQueue('s1', rows)).rejects.toBeTruthy()
    expect(outboxIds.value).toEqual([])
  })

  it('sends waiting saves once back online', async () => {
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows); await saveAttendanceOrQueue('s2', rows)
    nav.onLine = true; saveAttendance.mockResolvedValue(undefined)
    expect(await flushOutbox()).toBe(2)
    expect(saveAttendance).toHaveBeenCalledWith('s1', rows, [], [])
    expect(outboxIds.value).toEqual([])
  })

  it('keeps the rest when the signal drops mid-way', async () => {
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows); await saveAttendanceOrQueue('s2', rows)
    nav.onLine = true
    saveAttendance.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await flushOutbox()).toBe(1)
    expect(outboxIds.value).toEqual(['s2'])
  })

  it('drops a save the server refuses and tells the user', async () => {
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows)
    nav.onLine = true; saveAttendance.mockRejectedValueOnce({ message: 'schedule not found' })
    expect(await flushOutbox()).toBe(0)
    expect(outboxIds.value).toEqual([])
    expect(outboxError.value).toContain('schedule not found')
  })

  it('hides the reviewed check-ins while waiting and settles them when sent', async () => {
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows, ['c1'])
    const withCheckins = { ...data, checkins: [{ id: 'c1', scheduleId: 's1', memberId: 'm1', checkedInAt: '' }, { id: 'c2', scheduleId: 's1', memberId: 'm2', checkedInAt: '' }] }
    // c2 arrived after the leader marked, so it still needs review
    expect(applyOutbox(withCheckins).checkins.map((c: any) => c.id)).toEqual(['c2'])
    nav.onLine = true; saveAttendance.mockResolvedValue(undefined)
    await flushOutbox()
    expect(saveAttendance).toHaveBeenCalledWith('s1', rows, ['c1'], [])
  })

  it('keeps check-ins settled by an earlier waiting save when re-marked', async () => {
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows, ['c1'])
    await saveAttendanceOrQueue('s1', rows, ['c2'])
    nav.onLine = true; saveAttendance.mockResolvedValue(undefined)
    await saveAttendanceOrQueue('s1', rows, ['c3'])
    // Re-marked over waiting saves whose rows count as changed (no flag = changed), so they stay changed
    expect(saveAttendance).toHaveBeenCalledWith('s1', rows.map(r => ({ ...r, changed: true })), ['c1', 'c2', 'c3'], [])
    expect(outboxIds.value).toEqual([])
  })

  it('only lets a save take off marks the server had when the list was first opened', async () => {
    const serverSeen = [{ memberId: 'm1', classId: null, status: 'PRESENT' as const, isSubstitute: false }]
    nav.onLine = false
    await saveAttendanceOrQueue('s1', rows, [], serverSeen)
    // Re-opened offline, the list showed the waiting save as if it were on the server
    await saveAttendanceOrQueue('s1', rows, [], rows)
    nav.onLine = true; saveAttendance.mockResolvedValue(undefined)
    await flushOutbox()
    expect(saveAttendance).toHaveBeenCalledWith('s1', rows.map(r => ({ ...r, changed: true })), [], serverSeen)
  })

  it('keeps a person changed in a waiting save changed when the list is saved again untouched', async () => {
    const m = (id: string, changed: boolean) => ({ memberId: id, classId: null, status: 'ABSENT' as const, isSubstitute: false, changed })
    nav.onLine = false
    await saveAttendanceOrQueue('s1', [m('m1', true), m('m2', false)])
    // Re-opened: the list shows the waiting marks, so nothing looks changed
    await saveAttendanceOrQueue('s1', [m('m1', false), m('m2', false)])
    nav.onLine = true; saveAttendance.mockResolvedValue(undefined)
    await flushOutbox()
    expect(saveAttendance).toHaveBeenCalledWith('s1', [m('m1', true), m('m2', false)], [], [])
    // The flag is for the server only, not shown as part of the marks
    nav.onLine = false; await saveAttendanceOrQueue('s1', [m('m1', true)])
    expect(applyOutbox(data).attendance).toEqual([{ memberId: 'm1', classId: null, status: 'ABSENT', isSubstitute: false, scheduleId: 's1' }])
  })
})
