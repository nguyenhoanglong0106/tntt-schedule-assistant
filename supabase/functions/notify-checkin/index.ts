import { corsHeaders, json } from '../_shared/cors.ts'
import { requireUser, serviceClient } from '../_shared/clients.ts'
import { makePusher } from '../_shared/push.ts'

// Called by the app right after a member checks in (thư ký login): pushes the branch leader(s) a summary of the
// session's check-ins waiting for review. One notification per session on the phone (same tag), updated as more
// people check in. Sends only when there are check-ins newer than the last push, so repeated calls can't spam.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const { user } = await requireUser(req)
    const db = serviceClient()
    const { schedule_id } = await req.json().catch(() => ({}))
    if (!schedule_id) return json({ error: 'Thiếu schedule_id' }, 400)

    const [{ data: me }, { data: s, error }] = await Promise.all([
      db.from('profiles').select('role,branch_id').eq('id', user.id).maybeSingle(),
      db.from('schedules').select('id,branch_id,scheduled_date,checkin_notified_at,task_types(name,icon)').eq('id', schedule_id).maybeSingle(),
    ])
    if (error) throw error
    if (!s) return json({ error: 'Không tìm thấy công việc' }, 404)
    if (me?.role !== 'SUPER_ADMIN' && me?.branch_id !== s.branch_id) return json({ error: 'Không phải công việc của ngành bạn' }, 403)

    const { data: checkins, error: ce } = await db.from('attendance_checkins').select('checked_in_at,members(full_name)').eq('schedule_id', s.id).order('checked_in_at')
    if (ce) throw ce
    const list = checkins ?? []
    const last = list.at(-1)?.checked_in_at
    if (!last || (s.checkin_notified_at && Date.parse(last) <= Date.parse(s.checkin_notified_at))) return json({ ok: true, skipped: 'no new check-ins' })

    const task = (s as any).task_types ?? {}
    const d = s.scheduled_date as string
    const names = list.map((c: any) => c.members?.full_name).filter(Boolean)
    const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ` và ${names.length - 5} người khác` : '')
    const title = `🙋 ${list.length} người tự check-in`
    const body = `${task.icon ?? ''} ${task.name ?? 'Công việc'} ${d.slice(8, 10)}/${d.slice(5, 7)}: ${shown}. Bấm để kiểm tra và duyệt.`.trim()

    const { data: leaders } = await db.from('profiles').select('id').eq('role', 'BRANCH_ADMIN').eq('branch_id', s.branch_id)
    const { pushToUser, stats } = makePusher(db)
    for (const l of leaders ?? []) await pushToUser(l.id, { title, body, url: '/attendance/schedules', tag: `tntt-checkin-${s.id}` })
    await db.from('schedules').update({ checkin_notified_at: last }).eq('id', s.id)
    if (stats.errors.length) console.error('[notify-checkin] push errors', stats.errors)
    return json({ ok: true, leaders: (leaders ?? []).length, sent: stats.sent, failed: stats.failed, push_configured: stats.configured })
  } catch (e: any) {
    if (e?.message === 'UNAUTHORIZED') return json({ error: 'Chưa đăng nhập' }, 401)
    console.error('[notify-checkin]', e)
    return json({ error: e?.message ?? 'Notify error' }, 500)
  }
})
