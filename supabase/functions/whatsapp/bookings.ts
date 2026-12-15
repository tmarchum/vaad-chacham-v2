// Room bookings on WhatsApp: the committee member in charge of the room gets
// the request with "approve" / "decline", and the booker hears the answer.
// Approving keeps the slot; payment is recorded by the committee in the app.
import { isHeld } from '../_shared/restDays.js'
import { bookingClash, bookingWhen } from '../_shared/bookingSlots.js'
import { buildingInactive, inactiveBuildingIds, primaryPerUnit } from '../_shared/mod.ts'
import { isCommitteePhone, windowOpen, type JobCtx } from './jobs.ts'

type Row = Record<string, any>
const COLS = 'id, building_id, resource_id, unit_id, booker_name, booker_phone, booker_email, booking_date, slot, status, price, notes, is_guest'
const ilToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const mobile = (ctx: JobCtx, p: unknown) => { const x = ctx.toE164(String(p || '')); return x && /^9725\d{8}$/.test(x) ? x : null }
const priceText = (bk: Row) => (Number(bk.price) > 0 ? `₪${Number(bk.price).toLocaleString('he-IL')}` : 'ללא תשלום')

/** "דירה 11, משפחת כהן": flat and family name only. */
async function whoBooked(ctx: JobCtx, bk: Row) {
  if (bk.is_guest || !bk.unit_id) return `אורח: ${bk.booker_name || 'ללא שם'}`
  const { data: u } = await ctx.svc.from('units').select('number').eq('id', bk.unit_id).maybeSingle()
  return [`דירה ${u?.number || ''}`.trim(), bk.booker_name ? `משפחת ${bk.booker_name}` : ''].filter(Boolean).join(', ')
}

/** The member in charge while he is on the committee; else the whole committee. */
async function managers(ctx: JobCtx, room: Row) {
  const { data } = await ctx.svc.from('unit_residents').select('id, last_name, phone, unit_id, is_primary, units!inner(building_id, board_member)')
    .eq('units.building_id', room.building_id).eq('units.board_member', true).eq('archived', false)
  const all = ((data || []) as Row[]).map((r) => ({ ...r, to: mobile(ctx, r.phone) })) as Row[]
  const one = all.find((r) => r.id === room.manager_resident_id && r.to)
  const list = one ? [one] : primaryPerUnit(all).filter((r) => r.to)
  return [...new Map(list.map((r) => [r.to as string, r])).values()]
}

/** One new request, told once. Shabbat and holidays: it waits for the sweep. */
export async function tellBooking(ctx: JobCtx, id: string) {
  if (!ctx.ready || isHeld()) return { ok: true, state: 'waits' }
  const { data: first } = await ctx.svc.from('bookings').select('building_id').eq('id', id).maybeSingle()
  if (!first || await buildingInactive(ctx.svc, first.building_id)) return { ok: true, state: 'none' }
  const { data: bk } = await ctx.svc.from('bookings').update({ committee_told_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').is('committee_told_at', null).select(COLS).maybeSingle()
  if (!bk) return { ok: true, state: 'already' }
  const { data: room } = await ctx.svc.from('booking_resources').select('id, name, building_id, manager_resident_id').eq('id', bk.resource_id).maybeSingle()
  if (!room) return { ok: false, error: 'no_room' }
  const { data: t } = await ctx.svc.from('message_templates').select('*').eq('key', 'committee_booking_request').maybeSingle()
  const who = await whoBooked(ctx, bk), when = bookingWhen(bk), ids = [`bk:${bk.id}:ok`, `bk:${bk.id}:no`]
  let sent = 0
  for (const m of await managers(ctx, room)) {
    const greet = m.last_name ? `משפחת ${m.last_name}` : 'חבר ועד'
    let body: string, payload: Row
    if (await windowOpen(ctx.svc, m.to)) {
      body = `שלום ${greet}, כאן ועד1.\nבקשת שריון חדשה ל${room.name}:\n${who}\n${when}\nמחיר: ${priceText(bk)}${bk.notes ? `\nהערה: ${String(bk.notes).slice(0, 300)}` : ''}`
      payload = { messaging_product: 'whatsapp', to: m.to, type: 'interactive', interactive: { type: 'button', body: { text: body.slice(0, 1024) },
        action: { buttons: [['אישור', ids[0]], ['דחייה', ids[1]]].map(([title, bid]) => ({ type: 'reply', reply: { id: bid, title } })) } } }
    } else if (t?.meta_status === 'APPROVED' && t.active !== false) {
      const vars = [greet, room.name, who, when, priceText(bk)].map(ctx.cleanParam)
      body = ctx.render(t.body, vars)
      payload = { messaging_product: 'whatsapp', to: m.to, type: 'template', template: { name: t.meta_name, language: { code: t.language || 'he' },
        components: [{ type: 'body', parameters: vars.map((text) => ({ type: 'text', text })) },
          ...ids.map((p, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: p }] }))] } }
    } else continue
    const r = await ctx.send(payload)
    if (r.ok) sent++
    await ctx.log({ recipient: m.to, audience: 'resident', building_id: bk.building_id, subject: `בקשת שריון: ${room.name}`, body,
      status: r.ok ? 'sent' : 'failed', delivery_status: r.ok ? 'sent' : null, external_id: r.wamid, error_message: r.error })
  }
  return { ok: true, state: 'told', sent }
}

/** Scheduler: what the trigger missed, or what waited over a holiday. */
export async function sweepBookings(ctx: JobCtx) {
  if (!ctx.ready || isHeld()) return 0
  const off = await inactiveBuildingIds(ctx.svc)
  const { data } = await ctx.svc.from('bookings').select('id, building_id').eq('status', 'pending').is('committee_told_at', null)
    .gte('booking_date', ilToday()).lte('created_at', new Date(Date.now() - 3 * 60000).toISOString()).limit(20)
  let n = 0
  for (const b of data || []) if (!off.includes(b.building_id) && (await tellBooking(ctx, b.id)).sent) n++
  return n
}

/** "bk:<bookingId>:ok|no" */
export async function handleBookingButton(ctx: JobCtx, from: string, payload: string) {
  const [, id, act] = payload.split(':')
  const r = await decide(ctx, id, act === 'ok', from)
  if (!ctx.ready) return
  const s = await ctx.send({ messaging_product: 'whatsapp', to: from, type: 'text', text: { body: r.text } })
  await ctx.log({ recipient: from, audience: 'resident', building_id: r.building || null, subject: 'החלטה על שריון', body: r.text,
    status: s.ok ? 'sent' : 'failed', delivery_status: s.ok ? 'sent' : null, external_id: s.wamid, error_message: s.error })
}

const STATE: Record<string, string> = { approved: 'כבר אושר', confirmed: 'כבר אושר', rejected: 'כבר נדחה', cancelled: 'בוטל' }

async function decide(ctx: JobCtx, id: string, yes: boolean, from: string): Promise<{ text: string; building?: string }> {
  const { data: bk } = await ctx.svc.from('bookings').select(COLS).eq('id', id).maybeSingle()
  if (!bk) return { text: 'השריון הזה כבר לא קיים במערכת.' }
  const building = bk.building_id as string
  if (!(await isCommitteePhone(ctx.svc, building, from))) return { building, text: 'רק חברי ועד הבניין יכולים לאשר שריון.' }
  const what = `${await whoBooked(ctx, bk)}, ${bookingWhen(bk)}`
  if (bk.status !== 'pending') return { building, text: `השריון ${STATE[bk.status] || 'כבר טופל'}: ${what}.` }
  if (yes) {
    if (bk.booking_date < ilToday()) return { building, text: `המועד כבר עבר: ${what}. השריון לא אושר.` }
    const { data: day, error } = await ctx.svc.from('bookings').select('id, slot, status, booker_name, unit_id, is_guest')
      .eq('resource_id', bk.resource_id).eq('booking_date', bk.booking_date).in('status', ['approved', 'confirmed'])
    if (error) return { building, text: 'לא הצלחנו לבדוק אם המועד פנוי, ולכן השריון לא אושר. אפשר לנסות שוב או לאשר באפליקציה.' }
    const clash = bookingClash(day || [], bk.slot, bk.id)
    if (clash) return { building, text: `המועד כבר תפוס על ידי ${await whoBooked(ctx, clash)}, ולכן השריון לא אושר. אפשר לדחות את הבקשה או לשנות מועד באפליקציה.` }
  }
  const { data: done } = await ctx.svc.from('bookings').update({ status: yes ? 'approved' : 'rejected', updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').select('id').maybeSingle()
  if (!done) return { building, text: 'השריון השתנה בינתיים ולא עודכן. אפשר לבדוק באפליקציה.' }
  const told = await tellBooker(ctx, bk, yes)
  return { building, text: `${yes ? '✅ השריון אושר' : 'השריון נדחה והמועד התפנה'}: ${what}.\n`
    + `${told ? 'הדייר קיבל הודעה.' : 'לא הצלחנו להודיע לדייר, כדאי לעדכן אותו.'}`
    + (yes && Number(bk.price) > 0 ? '\nאת קבלת התשלום מסמנים באפליקציה.' : '') }
}

const bookerName = (bk: Row) => (bk.is_guest ? String(bk.booker_name || 'אורח') : bk.booker_name ? `משפחת ${bk.booker_name}` : 'דייר/ת')

/** The answer to the booker's own phone, by the approved template. */
async function writeBooker(ctx: JobCtx, bk: Row, yes: boolean, roomName: string) {
  const { data: t } = await ctx.svc.from('message_templates').select('*').eq('key', 'resident_booking_status').maybeSingle()
  const to = mobile(ctx, bk.booker_phone)
  if (!ctx.ready || !to || t?.meta_status !== 'APPROVED' || t.active === false) return false
  const vars = [bookerName(bk), roomName, bookingWhen(bk), yes ? 'אושרה' : 'נדחתה'].map(ctx.cleanParam)
  const s = await ctx.send({ messaging_product: 'whatsapp', to, type: 'template', template: { name: t.meta_name, language: { code: t.language || 'he' },
    components: [{ type: 'body', parameters: vars.map((text) => ({ type: 'text', text })) }] } })
  await ctx.log({ recipient: to, audience: 'resident', building_id: bk.building_id, template_key: t.key, subject: `שריון ${yes ? 'אושר' : 'נדחה'}: ${roomName}`,
    body: ctx.render(t.body, vars), status: s.ok ? 'sent' : 'failed', delivery_status: s.ok ? 'sent' : null, external_id: s.wamid, error_message: s.error })
  return s.ok
}

/** Approved or declined in the app, which sends the email itself: WhatsApp only. Only to the committee's own building. */
export async function bookingDecided(ctx: JobCtx, id: string, allowed: (buildingId: string) => Promise<boolean>) {
  const { data: bk } = await ctx.svc.from('bookings').select(COLS).eq('id', id).maybeSingle()
  if (!bk) return { ok: false, error: 'not_found' }
  if (!(await allowed(bk.building_id))) return { ok: false, error: 'forbidden' }
  if (await buildingInactive(ctx.svc, bk.building_id)) return { ok: false, error: 'building_inactive' }
  if (!['approved', 'rejected'].includes(bk.status)) return { ok: false, error: 'not_decided' }
  const { data: room } = await ctx.svc.from('booking_resources').select('name').eq('id', bk.resource_id).maybeSingle()
  return { ok: true, sent: await writeBooker(ctx, bk, bk.status === 'approved', room?.name || 'החדר') }
}

/** The booker: WhatsApp with the answer, and the email with the room's instructions. */
async function tellBooker(ctx: JobCtx, bk: Row, yes: boolean) {
  const { data: room } = await ctx.svc.from('booking_resources').select('name, approval_message').eq('id', bk.resource_id).maybeSingle()
  const { data: b } = await ctx.svc.from('buildings').select('name').eq('id', bk.building_id).maybeSingle()
  const name = bookerName(bk), roomName = room?.name || 'החדר', when = bookingWhen(bk)
  let told = await writeBooker(ctx, bk, yes, roomName)
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (bk.booker_email && url && key) {
    const esc = (x: unknown) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
    const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.7;max-width:600px;margin:0 auto">
<h2 style="margin:0 0 8px">${yes ? 'השריון שלך אושר' : 'השריון שלך נדחה'}</h2>
<p>שלום ${esc(name)},<br>${yes ? 'הוועד אישר את השריון:' : 'לצערנו הוועד לא אישר את השריון:'}</p>
<p><b>${esc(roomName)}</b>, ${esc(b?.name || '')}<br>${esc(when)}${Number(bk.price) > 0 && yes ? `<br>מחיר: ${esc(priceText(bk))}` : ''}</p>
${yes && room?.approval_message ? `<p><b>הנחיות:</b><br>${esc(room.approval_message).replace(/\n/g, '<br>')}</p>` : ''}<p>ועד1</p></div>`
    const r = await fetch(`${url}/functions/v1/send-notification`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ to: bk.booker_email, subject: `${b?.name ? `${b.name} — ` : ''}${yes ? 'שריון מאושר' : 'שריון נדחה'}: ${roomName}`, html, buildingId: bk.building_id, channel: 'email' }) }).catch(() => null)
    told = told || !!r?.ok
  }
  return told
}
