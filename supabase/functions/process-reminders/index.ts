import { corsHeaders, json } from '../_shared/cors.ts'
import { serviceClient } from '../_shared/clients.ts'
import { makePusher } from '../_shared/push.ts'
import { addDaysISO, ddmm, rankDishes } from '../_shared/breakfast.ts'
import { workReminderStage } from '../_shared/workReminder.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const expected = Deno.env.get('CRON_SECRET')
  if (expected && req.headers.get('x-cron-secret') !== expected) return json({ error: 'Unauthorized' }, 401)
  try {
    const db = serviceClient()
    const { pushToUser, stats } = makePusher(db)

    const body = await req.json().catch(() => ({}))
    if (body?.test) {
      if (!stats.configured) return json({ error: 'FIREBASE_SERVICE_ACCOUNT chưa được cấu hình' }, 500)
      // Only Ban điều hành, so a test does not disturb the branch leaders; {"test":true,"all":true} reaches everyone
      const query = db.from('profiles').select('id')
      const { data: people, error } = body.all === true ? await query : await query.eq('role', 'SUPER_ADMIN')
      if (error) throw error
      const userIds = (people ?? []).map(p => p.id)
      const at = new Date(Date.now() + 7 * 3600_000).toISOString().slice(11, 16)
      for (const uid of userIds) await pushToUser(uid, { title: '🔔 Thử thông báo TNTT', body: `Tin thử lúc ${at}. Nếu bạn thấy tin này, thông báo đã hoạt động.`, url: '/reminders' })
      return json({ ok: true, test: true, users: userIds.length, sent: stats.sent, failed: stats.failed, errors: stats.errors })
    }

    const now = Date.now()
    const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10)
    const yesterday = new Date(now + 7 * 3600_000 - 86400_000).toISOString().slice(0, 10)
    const horizon = new Date(now + 7 * 3600_000 + 2 * 86400_000).toISOString().slice(0, 10)
    const [{ data: items, error }, { data: branchTimes }] = await Promise.all([
      db.from('reminders')
        .select('id,offset_minutes,schedules!inner(id,task_type_id,branch_id,scheduled_date,start_time,status,task_types(name),assignment_assignees(members(full_name),classes(name)))')
        .is('delivered_at', null)
        .gte('schedules.scheduled_date', yesterday)
        .lte('schedules.scheduled_date', horizon),
      db.from('task_type_branch_times').select('task_type_id,branch_id,start_time'),
    ])
    if (error) throw error

    const startOf = (s: any): string | null => s.start_time
      ?? (branchTimes ?? []).find((t: any) => t.task_type_id === s.task_type_id && t.branch_id === s.branch_id)?.start_time
      ?? null
    // Everyone on the branch, its thư ký ngành included (members follow reminders there), plus Ban điều hành
    async function notifyBranch(s: any, title: string, body: string, url: string) {
      const { data: profiles } = await db.from('profiles').select('id').or(`role.eq.SUPER_ADMIN,branch_id.eq.${s.branch_id}`)
      for (const p of profiles ?? []) {
        await db.from('notifications').insert({ user_id: p.id, schedule_id: s.id, title, body })
        await pushToUser(p.id, { title, body, url, schedule_id: s.id })
      }
    }

    let delivered = 0
    for (const r of items ?? []) {
      const s: any = r.schedules
      if (['COMPLETED', 'CANCELLED'].includes(s.status)) continue
      const startTime = startOf(s)
      if (!startTime) continue
      const eventMs = new Date(`${s.scheduled_date}T${startTime.slice(0, 5)}:00+07:00`).getTime()
      const dueMs = eventMs - r.offset_minutes * 60_000
      if (dueMs > now || dueMs < now - 60 * 60_000) continue

      const assignees: string[] = (s.assignment_assignees ?? []).map((a: any) => a.members?.full_name ?? a.classes?.name).filter(Boolean)
      const title = `🔔 ${s.task_types?.name ?? 'Công việc'}`
      const timeStr = startTime.slice(0, 5)
      const dayStr = s.scheduled_date === today ? 'hôm nay' : `ngày ${s.scheduled_date}`
      const msg = assignees.length ? `${assignees.join(', ')} – ${timeStr} ${dayStr}` : `Bắt đầu lúc ${timeStr} ${dayStr}`

      await notifyBranch(s, title, msg, '/reminders')

      await db.from('reminders').update({ delivered_at: new Date().toISOString() }).eq('id', r.id)
      delivered++
    }

    // Remind each branch about today's unmarked schedules from 21:00 VN time.
    let attendanceReminded = 0
    const vnHour = new Date(now + 7 * 3600_000).getUTCHours()
    if (vnHour >= 21) {
      const { data: unmarked, error: ue } = await db.from('schedules')
        .select('id,branch_id,scheduled_date,start_time,task_type_id,task_types(name),assignment_assignees(id),attendance(id)')
        .eq('scheduled_date', today)
        .not('status', 'in', '(CANCELLED,COMPLETED)')
        .is('attendance_reminded_at', null)
      if (ue) throw ue
      // Nobody picked = the whole branch, which is marked person by person too
      const { data: activeMembers } = await db.from('members').select('branch_id').eq('active', true)
      const branchesWithMembers = new Set((activeMembers ?? []).map((m: any) => m.branch_id))
      const due = (unmarked ?? []).filter((s: any) => (s.assignment_assignees?.length || branchesWithMembers.has(s.branch_id)) && !s.attendance?.length)
      const byBranch = new Map<string, any[]>()
      for (const s of due) byBranch.set(s.branch_id, [...(byBranch.get(s.branch_id) ?? []), s])
      for (const [branchId, list] of byBranch) {
        // Branch admins mark their own branch; fall back to Ban điều hành when the branch has none.
        let { data: admins } = await db.from('profiles').select('id').eq('branch_id', branchId).neq('role', 'BRANCH_SECRETARY')
        if (!admins?.length) ({ data: admins } = await db.from('profiles').select('id').eq('role', 'SUPER_ADMIN'))
        const what = list.map((s: any) => [s.task_types?.name ?? 'Công việc', startOf(s)?.slice(0, 5)].filter(Boolean).join(' ')).join(', ')
        const title = '📋 Nhớ điểm danh nhé'
        const body = `${what} chưa được điểm danh. Bấm để điểm danh.`
        for (const p of admins ?? []) {
          await db.from('notifications').insert({ user_id: p.id, title, body })
          await pushToUser(p.id, { title, body, url: '/attendance/schedules' })
        }
        await db.from('schedules').update({ attendance_reminded_at: new Date().toISOString() }).in('id', list.map((s: any) => s.id))
        attendanceReminded += list.length
      }
    }

    // Công tác nobody has marked: remind Ban điều hành 30 minutes after it starts, and once more the next morning
    let workReminded = 0
    const { data: works, error: we } = await db.from('org_events')
      .select('id,title,event_date,start_time,branch_ids,attendance_reminded,org_event_attendance(member_id)')
      .eq('kind', 'WORK').gte('event_date', yesterday).lte('event_date', today)
      .limit(1, { referencedTable: 'org_event_attendance' })
    if (we) throw we
    const dueWorks = (works ?? []).map((e: any) => ({ e, stage: workReminderStage(e, now) }))
      .filter(({ e, stage }) => stage > e.attendance_reminded && !e.org_event_attendance?.length)
    if (dueWorks.length) {
      const [{ data: supers }, { data: branches }] = await Promise.all([
        db.from('profiles').select('id').eq('role', 'SUPER_ADMIN'),
        db.from('branches').select('id,name').order('rotation_index'),
      ])
      for (const { e, stage } of dueWorks) {
        // Claim it first, so overlapping cron runs cannot send twice
        const { data: claimed } = await db.from('org_events').update({ attendance_reminded: stage }).eq('id', e.id).lt('attendance_reminded', stage).select('id')
        if (!claimed?.length) continue
        const scope = e.branch_ids?.length ? (branches ?? []).filter((b: any) => e.branch_ids.includes(b.id)).map((b: any) => b.name).join(', ') : 'Cả Đoàn'
        const when = [e.start_time?.slice(0, 5), e.event_date === today ? 'hôm nay' : `ngày ${ddmm(e.event_date)}`].filter(Boolean).join(' ')
        const title = '🛠️ Nhớ điểm danh công tác'
        const body = `${e.title} (${scope}) – ${when} chưa được điểm danh. Bấm để điểm danh.`
        for (const p of supers ?? []) {
          await db.from('notifications').insert({ user_id: p.id, title, body })
          await pushToUser(p.id, { title, body, url: `/attendance?tab=cong-tac&open=${e.id}` })
        }
        workReminded++
      }
    }

    // "Báo cáo tháng": from 08:00 on the 1st, tell Ban điều hành once that last month's report is ready
    let monthReports = 0
    const vnNow = new Date(now + 7 * 3600_000)
    if (vnNow.getUTCDate() === 1 && vnHour >= 8) {
      const prev = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth() - 1, 1))
      const ym = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`
      const title = `📊 Báo cáo tháng ${prev.getUTCMonth() + 1}/${prev.getUTCFullYear()}`
      const body = 'Báo cáo chuyên cần tháng trước đã sẵn sàng. Bấm để xem, gửi Zalo hoặc đính kèm vào buổi họp.'
      const { data: supers } = await db.from('profiles').select('id').eq('role', 'SUPER_ADMIN')
      for (const p of supers ?? []) {
        // The notification row doubles as the "already sent" marker, so the 5-minute cron sends it once
        const { count } = await db.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', p.id).eq('title', title)
        if (count) continue
        await db.from('notifications').insert({ user_id: p.id, title, body })
        await pushToUser(p.id, { title, body, url: `/kpi?report=${ym}` })
        monthReports++
      }
    }

    // "Ăn sáng Chủ nhật 08:00": once a day remind branches that haven't chosen for the coming Sunday
    // (Mon–Thu from 19:00; Friday, the deadline day, from 08:00), then from 07:00 Saturday send Ban điều hành the result
    let breakfastReminded = 0, breakfastResults = 0
    const dow = vnNow.getUTCDay()
    const sunday = addDaysISO(today, dow === 0 ? 7 : 7 - dow)
    const nagDue = (dow >= 1 && dow <= 4 && vnHour >= 19 && vnHour < 22) || (dow === 5 && vnHour >= 8)
    const resultsDue = dow === 6 && vnHour >= 7
    if (nagDue || resultsDue) {
      const [{ data: menu }, { data: week }, { data: ballots }] = await Promise.all([
        db.from('breakfast_menu_items').select('id,name,active'),
        db.from('breakfast_weeks').select('status,results_sent_at').eq('week_date', sunday).maybeSingle(),
        db.from('breakfast_ballots').select('branch_id,item_ids,headcount').eq('week_date', sunday),
      ])
      // Nothing to choose from, the week is off, or Ban điều hành already ordered
      if ((menu ?? []).some((m: any) => m.active) && !['SKIPPED', 'ORDERED'].includes(week?.status)) {
        const voted = new Set((ballots ?? []).map((b: any) => b.branch_id))
        if (nagDue) {
          const { data: leaders } = await db.from('profiles').select('id,branch_id').eq('role', 'BRANCH_ADMIN')
          const friday = dow === 5
          const title = friday ? '⏰ Hôm nay là hạn chót chọn món ăn sáng' : `🍜 Chọn món ăn sáng CN ${ddmm(sunday)}`
          const body = friday
            ? `Ngành mình chưa chọn món cho Chủ nhật ${ddmm(sunday)}. Chọn trước 23:59 tối nay nhé.`
            : `Ngành mình chưa chọn món. Hạn chót: thứ 6 ${ddmm(addDaysISO(sunday, -2))}, 23:59. Bấm để chọn 2–3 món.`
          for (const branchId of new Set((leaders ?? []).map((l: any) => l.branch_id).filter((b: string) => b && !voted.has(b)))) {
            // Claim today's marker first, so overlapping cron runs cannot send twice
            const { data: claimed } = await db.from('breakfast_reminders')
              .upsert({ week_date: sunday, branch_id: branchId, sent_on: today }, { onConflict: 'week_date,branch_id,sent_on', ignoreDuplicates: true })
              .select('branch_id')
            if (!claimed?.length) continue
            for (const p of (leaders ?? []).filter((l: any) => l.branch_id === branchId)) {
              await db.from('notifications').insert({ user_id: p.id, title, body })
              await pushToUser(p.id, { title, body, url: '/breakfast' })
            }
            breakfastReminded++
          }
        }
        if (resultsDue && !week?.results_sent_at) {
          await db.from('breakfast_weeks').upsert({ week_date: sunday }, { onConflict: 'week_date', ignoreDuplicates: true })
          const { data: claimed } = await db.from('breakfast_weeks').update({ results_sent_at: new Date().toISOString() })
            .eq('week_date', sunday).is('results_sent_at', null).select('week_date')
          if (claimed?.length) {
            const [{ data: branches }, { data: history }] = await Promise.all([
              db.from('branches').select('id,name').order('rotation_index'),
              db.from('breakfast_weeks').select('week_date,final_item_ids').eq('status', 'ORDERED').lt('week_date', sunday).order('week_date', { ascending: false }).limit(26),
            ])
            const lastServed: Record<string, string> = {}
            for (const w of history ?? []) for (const id of w.final_item_ids ?? []) lastServed[id] ??= w.week_date
            const { rows, voters } = rankDishes(menu ?? [], ballots ?? [], lastServed)
            const missing = (branches ?? []).filter((b: any) => !voted.has(b.id)).map((b: any) => b.name)
            const meals = (ballots ?? []).reduce((s: number, b: any) => s + (b.headcount ?? 0), 0)
            const title = `🍜 Kết quả chọn món ăn sáng CN ${ddmm(sunday)}`
            const body = voters
              ? `${rows.slice(0, 3).map(r => `${r.name} ${r.percent}%`).join(' · ')} (${voters}/${(branches ?? []).length} ngành${meals ? `, ${meals} suất` : ''}).${missing.length ? ` Chưa chọn: ${missing.join(', ')}.` : ''} Bấm để chốt món.`
              : 'Chưa ngành nào chọn món. Bấm để chọn hộ hoặc chốt món.'
            const { data: supers } = await db.from('profiles').select('id').eq('role', 'SUPER_ADMIN')
            for (const p of supers ?? []) {
              await db.from('notifications').insert({ user_id: p.id, title, body })
              await pushToUser(p.id, { title, body, url: '/breakfast' })
              breakfastResults++
            }
          }
        }
      }
    }

    if (stats.errors.length) console.error('[process-reminders] push errors', stats.errors)
    return json({ ok: true, delivered, attendance_reminded: attendanceReminded, work_reminded: workReminded, month_reports: monthReports, breakfast_reminded: breakfastReminded, breakfast_results: breakfastResults, sent: stats.sent, failed: stats.failed, push_configured: stats.configured, errors: stats.errors.slice(0, 5) })
  } catch (e: any) {
    console.error('[process-reminders]', e)
    return json({ error: e?.message ?? 'Reminder error' }, 500)
  }
})
