// When Ban điều hành is reminded to mark a công tác nobody has marked yet (pure, so it can be tested)
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+07:00`)

/**
 * 0: not now. 1: first reminder, 30 minutes after it starts (21:00 when it has no start time).
 * 2: last reminder, the next morning from 08:00 until 22:00.
 */
export function workReminderStage(e: { event_date: string; start_time: string | null }, now: number): 0 | 1 | 2 {
  const first = e.start_time ? at(e.event_date, e.start_time.slice(0, 5)) + 30 * 60_000 : at(e.event_date, '21:00')
  const morning = at(e.event_date, '08:00') + 24 * 3600_000
  if (now >= morning) return now < morning + 14 * 3600_000 ? 2 : 0
  return now >= first ? 1 : 0
}
