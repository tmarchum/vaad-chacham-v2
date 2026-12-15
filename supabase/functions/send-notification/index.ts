// send-notification — sends email from the committee Gmail via SMTP.
//
// AUTHORIZATION (fail closed — this function was an open relay until 2026-10):
//   - service-role bearer (mcp-proxy / monthly-summary)  → free-form send
//   - admin/committee JWT                                → free-form send
//   - any other authenticated user (resident)            → ONLY the 'booking'
//     template: HTML + recipients are built server-side from the booking row,
//     which must belong to the caller's own unit.
//   - no/invalid token (anon key included)               → 401
//
// Collection emails (caseId present) are additionally gated by the building's
// collection_notifications_enabled toggle. Fail CLOSED — missing buildingId,
// a lookup error, or a null/disabled value all block.

import { corsHeaders, json, serviceClient, identifyCaller, isPrivileged, buildingInactive } from '../_shared/mod.ts'
import { sendPushToUser, sendPushToUsers } from '../_shared/push.ts'
import { suggestBuildingVendor, vendorGreeting } from '../_shared/vendorMatch.js'

const GMAIL_USER = Deno.env.get('GMAIL_USER') || ''
const GMAIL_APP_PASSWORD = Deno.env.get('GMAIL_APP_PASSWORD') || ''

// ── SMTP helpers ──────────────────────────────────────────────────

const enc = new TextEncoder()
const dec = new TextDecoder()

async function smtpRead(conn: Deno.Conn): Promise<string> {
  const buf = new Uint8Array(8192)
  let result = ''
  while (true) {
    const n = await conn.read(buf)
    if (!n) break
    result += dec.decode(buf.subarray(0, n))
    const last = result.trimEnd().split('\n').pop() || ''
    if (/^\d{3} /.test(last)) break
  }
  return result
}

async function smtpCmd(conn: Deno.Conn, cmd: string): Promise<string> {
  await conn.write(enc.encode(cmd + '\r\n'))
  return smtpRead(conn)
}

const EMAIL_RE = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

// RFC 2047 encoded-word for non-ASCII subjects (Gmail mangles raw UTF-8 headers
// on some receivers).
function encodeSubject(subject: string): string {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject
  const bytes = enc.encode(subject)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `=?UTF-8?B?${btoa(bin)}?=`
}

// ── Send via Gmail SMTP (port 465, implicit TLS) ─────────────────

async function sendGmail(to: string, subject: string, html: string): Promise<void> {
  // Reject header/SMTP injection before anything touches the wire.
  if (!EMAIL_RE.test(to)) throw new Error('invalid recipient address')
  if (/[\r\n]/.test(subject)) throw new Error('invalid subject')

  const conn = await Deno.connect({ hostname: 'smtp.gmail.com', port: 465 })
  const tls = await Deno.startTls(conn, { hostname: 'smtp.gmail.com' })
  const cmd = (c: string) => smtpCmd(tls, c)

  // Hard deadline: a stalled Gmail connection must not hang the function.
  const deadline = setTimeout(() => { try { tls.close() } catch { /* */ } }, 30_000)

  try {
    await smtpRead(tls) // greeting
    await cmd('EHLO localhost')

    // AUTH LOGIN
    const a1 = await cmd('AUTH LOGIN')
    if (!a1.startsWith('334')) throw new Error('AUTH rejected: ' + a1)
    const a2 = await cmd(btoa(GMAIL_USER))
    if (!a2.startsWith('334')) throw new Error('User rejected: ' + a2)
    const a3 = await cmd(btoa(GMAIL_APP_PASSWORD))
    if (!a3.startsWith('235')) throw new Error('Auth failed: ' + a3)

    const mf = await cmd(`MAIL FROM:<${GMAIL_USER}> BODY=8BITMIME`)
    if (!mf.startsWith('250')) throw new Error('MAIL FROM: ' + mf)
    const rt = await cmd(`RCPT TO:<${to}>`)
    if (!rt.startsWith('250')) throw new Error('RCPT TO: ' + rt)
    const dr = await cmd('DATA')
    if (!dr.startsWith('354')) throw new Error('DATA: ' + dr)

    // Simple text/html email — NO multipart, just direct HTML.
    // Dot-stuff the body so a line starting with "." can't terminate DATA early.
    const stuffedHtml = html.replace(/(^|\r\n)\./g, '$1..')
    const rawEmail = [
      `From: Vaad1 <${GMAIL_USER}>`,
      `To: <${to}>`,
      `Subject: ${encodeSubject(subject)}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/html; charset=UTF-8`,
      `Content-Transfer-Encoding: 8bit`,
      ``,
      stuffedHtml,
    ].join('\r\n')

    await tls.write(enc.encode(rawEmail + '\r\n.\r\n'))
    const sent = await smtpRead(tls)
    if (!sent.startsWith('250')) throw new Error('Send: ' + sent)

    await cmd('QUIT')
  } finally {
    clearTimeout(deadline)
    try { tls.close() } catch { /* */ }
  }
}

// ── Booking template (resident-safe path) ─────────────────────────
// Recipients + HTML are derived entirely server-side from the booking row, so
// a resident JWT can never pick an arbitrary recipient or body.

const SLOT_LABELS: Record<string, string> = {
  morning: 'בוקר', evening: 'ערב', full_day: 'שבת מלאה', motzash: 'מוצ"ש',
}
const ils = (n: number) =>
  new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(n || 0)

function bookingHtml(resource: Record<string, unknown>, booking: Record<string, unknown>): string {
  const dateStr = new Date(String(booking.booking_date)).toLocaleDateString('he-IL', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })
  const slotLabel = SLOT_LABELS[String(booking.slot)] || String(booking.slot)
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 10px;color:#64748b;">${k}</td><td style="padding:6px 10px;font-weight:bold;">${v}</td></tr>`
  const esc = (s: unknown) => String(s ?? '').replace(/[<>&"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string))
  return `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
      <div style="background:linear-gradient(135deg,#7c3aed,#6d28d9);color:#fff;padding:18px;border-radius:12px 12px 0 0;">
        <h2 style="margin:0;">שיריון ${esc(resource.name)}</h2>
      </div>
      <div style="background:#f8fafc;padding:18px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <table style="width:100%;border-collapse:collapse;">
          ${row('תאריך', dateStr)}
          ${row('משבצת', esc(slotLabel))}
          ${row('שם המזמין', esc(booking.booker_name))}
          ${booking.booker_phone ? row('טלפון', esc(booking.booker_phone)) : ''}
          ${booking.booker_email ? row('מייל', esc(booking.booker_email)) : ''}
          ${Number(booking.price) > 0 ? row('מחיר', ils(Number(booking.price))) : ''}
        </table>
        <p style="margin-top:14px;color:#475569;">הבקשה התקבלה וממתינה לאישור נציג הוועד.</p>
      </div>
    </div>`
}

// ── Issue-status template (committee → reporting resident) ───────
// Recipient + content derived entirely server-side from the issue row.

const esc = (s: unknown) => String(s ?? '').replace(/[<>&"]/g, (c) =>
  ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string))

// Every step the resident is entitled to hear about, not only the last one.
// A report that goes quiet for a week feels ignored even when it is being
// worked on.
const ISSUE_STATUS_COPY: Record<string, { headline: string; lead: string; subject: (t: string) => string; push: string }> = {
  resolved: {
    headline: 'התקלה שדיווחת טופלה ✓',
    lead: 'נשמח אם תדרגו את הטיפול בפורטל הדיירים — הדירוג עוזר לנו לבחור ספקים טובים.',
    subject: (t) => `התקלה שדיווחת טופלה — ${t}`,
    push: 'התקלה שלך טופלה ✓',
  },
  closed: {
    headline: 'התקלה שדיווחת נסגרה',
    lead: 'לפרטים נוספים ניתן לפנות לוועד הבית.',
    subject: (t) => `עדכון על התקלה — ${t}`,
    push: 'עדכון על התקלה שלך',
  },
  acknowledged: {
    headline: 'הפנייה שלך התקבלה לטיפול',
    lead: 'הוועד קיבל את הפנייה והיא נכנסה לטיפול. נעדכן אותך בהתקדמות.',
    subject: (t) => `הפנייה שלך התקבלה לטיפול — ${t}`,
    push: 'הפנייה שלך התקבלה לטיפול',
  },
  scheduled: {
    headline: 'נקבע מועד לטיפול',
    lead: 'נקבע מועד לטיפול בפנייה שלך. אם המועד לא מתאים — נא לעדכן את הוועד.',
    subject: (t) => `נקבע מועד לטיפול — ${t}`,
    push: 'נקבע מועד לטיפול בפנייה שלך',
  },
}

// Every message about an issue carries its number: it is what the resident
// quotes when they call the committee, and what tells two "תאורה" reports apart.
const withTicket = (text: string, no: unknown) => (no ? `${text} (פנייה ${no})` : text)

function issueStatusHtml(issue: Record<string, unknown>, kind: string, buildingName: string): string {
  const copy = ISSUE_STATUS_COPY[kind] || ISSUE_STATUS_COPY.closed
  const headline = copy.headline
  return `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
      <div style="background:linear-gradient(135deg,#059669,#047857);color:#fff;padding:18px;border-radius:12px 12px 0 0;">
        <h2 style="margin:0;">${headline}</h2>
      </div>
      <div style="background:#f8fafc;padding:18px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <p style="margin:0 0 10px;"><b>${esc(issue.title)}</b></p>
        ${issue.ticket_no ? `<p style="margin:0 0 6px;color:#64748b;">מספר פנייה: <b style="color:#0f172a;">${esc(issue.ticket_no)}</b></p>` : ''}
        ${issue.close_reason && (kind === 'resolved' || kind === 'closed') ? `<p style="margin:0 0 6px;color:#64748b;">${kind === 'resolved' ? 'אופן הטיפול' : 'סיבת הסגירה'}: <b style="color:#0f172a;">${esc(issue.close_reason)}</b></p>` : ''}
        ${issue.category ? `<p style="margin:0 0 6px;color:#64748b;">קטגוריה: ${esc(issue.category)}</p>` : ''}
        ${issue.vendor_name ? `<p style="margin:0 0 6px;color:#64748b;">טופל ע"י: ${esc(issue.vendor_name)}</p>` : ''}
        ${buildingName ? `<p style="margin:0 0 6px;color:#64748b;">${esc(buildingName)}</p>` : ''}
        ${issue.scheduled_date && kind === 'scheduled' ? `<p style="margin:0 0 6px;color:#64748b;">מועד מתוכנן: <b style="color:#0f172a;">${esc(issue.scheduled_date)}</b></p>` : ''}
        <p style="margin-top:14px;color:#475569;">${esc(copy.lead)}</p>
      </div>
    </div>`
}

// Build the issue_status recipients: the reporting resident's email (from the
// unit's primary resident) + a push to the reporting user. Returns null if the
// issue doesn't exist.
async function buildIssueStatusNotification(
  svc: ReturnType<typeof serviceClient>,
  issueId: string,
  kind: string,
) {
  const { data: issue } = await svc
    .from('issues')
    .select('id, building_id, unit_id, title, category, vendor_name, reported_by, status, scheduled_date, ticket_no, close_reason')
    .eq('id', issueId)
    .maybeSingle()
  if (!issue) return null

  let buildingName = ''
  if (issue.building_id) {
    const { data: b } = await svc.from('buildings').select('name').eq('id', issue.building_id).maybeSingle()
    buildingName = b?.name || ''
  }

  // Email: the unit's primary resident (falls back to any resident with email).
  let email = ''
  let phone = ''
  if (issue.unit_id) {
    const { data: residents } = await svc
      .from('unit_residents')
      .select('email, phone, is_primary')
      .eq('unit_id', issue.unit_id)
      .eq('archived', false)
    const primary = residents?.find((r) => r.is_primary && r.email) || residents?.find((r) => r.email)
    email = primary?.email || ''
    // The closing WhatsApp goes to the primary resident's mobile (whatsapp/jobs.ts).
    const withPhone = residents?.find((r) => r.is_primary && r.phone) || residents?.find((r) => r.phone)
    phone = String(withPhone?.phone || '')
  }

  const copy = ISSUE_STATUS_COPY[kind] || ISSUE_STATUS_COPY.closed
  return {
    issue,
    buildingName,
    email,
    phone,
    subject: withTicket(copy.subject(String(issue.title || '')), issue.ticket_no),
    html: issueStatusHtml(issue, kind, buildingName),
    push: {
      title: copy.push,
      body: withTicket(String(issue.title || ''), issue.ticket_no),
      data: { type: 'issue_status', issueId: String(issue.id) },
    },
  }
}

// ── Issue-opened fan-out (reporter + responsible board member + handler) ──
//
// Three people need to hear that a fault was opened, and each is reachable by a
// different channel. Everything here is derived SERVER-side from the issue row
// and the building's routing rule, so a resident JWT can never choose a
// recipient or a body — it can only ask for the fan-out of its own report.
//
// `plan: true` returns the parties WITHOUT sending, so the caller can try
// WhatsApp first and then ask for email only for whoever WhatsApp did not
// reach (that is what `skip` is for — it can only reduce what is sent).

type Party = {
  id: string
  role: string
  name: string
  phone: string
  email: string
  audience: 'resident' | 'vendor'
  templateKey: string
  variables: string[]
  pushTo?: string | null
}

// How a person is addressed and named in a message: by family, never by first
// name (the building's rule: a flat number and a family name identify someone).
const fullName = (r: Record<string, unknown> | null | undefined) =>
  r?.last_name ? `משפחת ${String(r.last_name).trim()}` : ''

// priority is stored in English; an email to a contractor should not be.
const PRIORITY_HE: Record<string, string> = {
  low: 'נמוכה', normal: 'רגילה', medium: 'רגילה', high: 'גבוהה', urgent: 'דחופה', critical: 'דחופה',
}

function issueOpenedHtml(
  headline: string,
  lead: string,
  issue: Record<string, unknown>,
  buildingName: string,
  unitLabel: string,
  extra: { address?: string; contact?: string } = {},
): string {
  const row = (k: string, v: string) =>
    v ? `<p style="margin:0 0 6px;color:#64748b;">${k}: <b style="color:#0f172a;">${esc(v)}</b></p>` : ''
  return `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
      <div style="background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;padding:18px;border-radius:12px 12px 0 0;">
        <h2 style="margin:0;">${esc(headline)}</h2>
      </div>
      <div style="background:#f8fafc;padding:18px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <p style="margin:0 0 10px;"><b>${esc(issue.title)}</b></p>
        ${issue.description ? `<p style="margin:0 0 10px;color:#334155;">${esc(issue.description)}</p>` : ''}
        ${row('קטגוריה', String(issue.category || ''))}
        ${row('דירה', unitLabel)}
        ${row('בניין', buildingName)}
        ${row('כתובת', extra.address || '')}
        ${row('דחיפות', PRIORITY_HE[String(issue.priority || '')] || '')}
        ${row('מספר פנייה', String(issue.ticket_no || ''))}
        ${row('איש קשר בבניין', extra.contact || '')}
        ${issue.photo_url ? `<p style="margin:10px 0 0;"><a href="${esc(issue.photo_url)}" style="color:#2563eb;">צפייה בתמונה</a></p>` : ''}
        <p style="margin-top:14px;color:#475569;">${esc(lead)}</p>
      </div>
    </div>`
}

type Svc = ReturnType<typeof serviceClient>

/** A committee member acts only on their own building; ועד1 on any. */
async function mayActFor(svc: Svc, caller: Awaited<ReturnType<typeof identifyCaller>>, buildingId: string) {
  if (!isPrivileged(caller) || !buildingId) return false
  if (caller!.kind === 'service' || caller!.role === 'admin' || caller!.building_id === buildingId) return true
  const { data } = await svc.from('building_memberships').select('building_id').eq('user_id', caller!.uid).eq('building_id', buildingId).limit(1)
  return !!data?.length
}

/** The contractors this building works with: named in its routing, or already given an issue by the committee. */
async function buildingVendors(svc: Svc, buildingId: string) {
  const { data: rules } = await svc.from('issue_routing_rules').select('category, vendor_name')
    .eq('building_id', buildingId).eq('active', true).not('vendor_name', 'is', null)
  const { data: past } = await svc.from('issues').select('vendor_name')
    .eq('building_id', buildingId).eq('handler_kind', 'contractor').not('vendor_name', 'is', null).limit(500)
  const names = [...new Set([...(rules || []), ...(past || [])].map((r) => String(r.vendor_name || '').trim()).filter(Boolean))]
  if (!names.length) return { rules: rules || [], vendors: [] as Record<string, any>[] }
  const { data } = await svc.from('vendors')
    .select('id, name, category, contact_name, phone, email, contact_channel, is_blacklisted, is_internal').in('name', names)
  return { rules: rules || [], vendors: (data || []).filter((v) => !v.is_blacklisted && !v.is_internal) as Record<string, any>[] }
}

/** How a forwarded issue will actually reach the contractor. */
function vendorReach(v: Record<string, any>) {
  const channel = String(v.contact_channel || 'auto')
  const mobile = /^(\+?972|0)5\d{8}$/.test(String(v.phone || '').replace(/[\s-]/g, ''))
  if (mobile && channel !== 'email' && channel !== 'phone') return 'whatsapp'
  if (v.email && channel !== 'whatsapp' && channel !== 'phone') return 'email'
  return v.phone ? 'phone' : 'none'
}

/**
 * `forwardTo`: the committee is passing the issue to these contractors. Then
 * they are the only parties, whatever the issue's route or state.
 */
async function buildIssueOpenedParties(svc: Svc, issueId: string, forwardTo?: Record<string, any>[]) {
  const { data: issue } = await svc
    .from('issues')
    .select('id, building_id, unit_id, title, description, category, priority, vendor_id, vendor_name, assigned_to, reported_by, ticket_no, scheduled_date, photo_url, brief_token, route')
    .eq('id', issueId)
    .maybeSingle()
  if (!issue) return null

  let buildingName = ''
  let buildingAddress = ''
  if (issue.building_id) {
    const { data: b } = await svc.from('buildings')
      .select('name, street, house_number, city').eq('id', issue.building_id).maybeSingle()
    buildingName = b?.name || ''
    // A contractor needs somewhere to drive to. The building's display name
    // usually carries the street and number but never the city, and a service
    // call without a city is a phone call back to the committee.
    buildingAddress = [[b?.street, b?.house_number].filter(Boolean).join(' '), b?.city]
      .filter(Boolean).join(', ') || buildingName
  }

  let unitLabel = ''
  if (issue.unit_id) {
    const { data: u } = await svc.from('units').select('number').eq('id', issue.unit_id).maybeSingle()
    unitLabel = u?.number ? `דירה ${u.number}` : ''
  }

  let committeeFlat = ''   // number + family name; for the committee only, never for a contractor
  const parties: Party[] = []
  // A routed issue (migration 072): the WhatsApp server tells the committee and
  // the standing contractor itself, so this fan-out is the reporter's only.
  const serverRouted = !!issue.route
  const ticket = String(issue.ticket_no || '').trim() || '—'

  // Whoever opens the message has to see first that it is urgent, not read it
  // as one more dripping tap.
  const isEmergency = ['urgent', 'high'].includes(String(issue.priority || ''))
  const mark = (text: string) => (isEmergency ? `דחוף — ${text}` : text)

  // 1. The resident who reported it.
  if (issue.unit_id) {
    const { data: residents } = await svc
      .from('unit_residents')
      .select('first_name, last_name, email, phone, is_primary')
      .eq('unit_id', issue.unit_id)
      .eq('archived', false)
    const r = residents?.find((x) => x.is_primary) || residents?.[0]
    const family = String(r?.last_name || '').trim()
    committeeFlat = unitLabel.replace(/^דירה /, '') + (unitLabel && family ? ` — ${family}` : '')
    if (r) {
      parties.push({
        id: 'reporter', role: 'דייר מדווח',
        name: fullName(r) || 'דייר', phone: r.phone || '', email: r.email || '',
        audience: 'resident', templateKey: 'resident_issue_opened',
        variables: [fullName(r) || 'דייר', String(issue.title || ''), ticket, buildingName],
        pushTo: (issue.reported_by as string) || null,
      })
    }
  }

  // 2. The board member responsible for this category. The BEFORE INSERT
  //    trigger copies the routing rule onto the issue, so assigned_to is
  //    normally already filled; the rule is the fallback and the source of the
  //    extra notify_email.
  let rule: Record<string, unknown> | null = null
  if (issue.building_id && issue.category) {
    const { data } = await svc.from('issue_routing_rules')
      .select('assigned_to, notify_email')
      .eq('building_id', issue.building_id).eq('category', issue.category).eq('active', true)
      .maybeSingle()
    rule = data || null
  }
  const memberId = String(issue.assigned_to || rule?.assigned_to || '').trim()
  let memberName = ''
  let memberPhone = ''
  if (memberId) {
    const { data: m } = await svc.from('unit_residents')
      .select('first_name, last_name, email, phone, user_id')
      .eq('id', memberId).maybeSingle()
    if (m) {
      memberName = fullName(m) || 'חבר ועד'
      memberPhone = m.phone || ''
      if (!serverRouted) parties.push({
        id: 'committee', role: 'חבר ועד אחראי',
        name: memberName, phone: m.phone || '', email: m.email || '',
        audience: 'resident', templateKey: 'committee_issue_opened',
        variables: [memberName, buildingName, String(issue.category || 'כללי'),
          mark(String(issue.description || issue.title || '')), committeeFlat || '—'],
        pushTo: (m.user_id as string) || null,
      })
    }
  }
  // A standing address for the category (e.g. the management company) — email only.
  if (rule?.notify_email && !serverRouted) {
    parties.push({
      id: 'routing_email', role: 'כתובת עדכון לקטגוריה',
      name: String(rule.notify_email), phone: '', email: String(rule.notify_email),
      audience: 'resident', templateKey: '', variables: [],
    })
  }

  // Who the contractor calls to get in. Needed by the vendor template and by
  // any standing routing address, so it is built once, outside the branch.
  const contact = [memberName, memberPhone].filter(Boolean).join(' ') || buildingName || 'ועד הבית'

  if (forwardTo) {
    const { data: m } = memberId ? await svc.from('unit_residents').select('last_name').eq('id', memberId).maybeSingle() : { data: null }
    // A contractor gets the member's family name and phone, never a first name.
    const who = [m?.last_name ? `משפחת ${m.last_name}` : 'ועד הבית', memberPhone].filter(Boolean).join(' ')
    const what = [issue.title, issue.description].map((x) => String(x || '').trim()).filter(Boolean).join(' — ')
    const link = issue.brief_token ? ` | פרטים ותמונות: https://app.vaad1.co.il/brief/${issue.brief_token}` : ''
    const to: Party[] = forwardTo.map((v) => {
      const channel = String(v.contact_channel || 'auto')
      return {
        id: 'handler', role: 'גורם מטפל', channel, name: String(v.name || 'ספק'), phone: String(v.phone || ''),
        email: channel === 'whatsapp' || channel === 'phone' ? '' : String(v.email || ''),
        audience: 'vendor', templateKey: 'vendor_issue_dispatch',
        variables: [vendorGreeting(v), buildingAddress, mark(`${issue.ticket_no ? `#${issue.ticket_no} ` : ''}${what}${link}`), who],
      }
    })
    return { issue, buildingName, buildingAddress, unitLabel, committeeFlat, contact: who, parties: to }
  }

  // 3. Whoever is meant to fix it — but only once the committee has handed the
  //    issue on. With service plans in place a new issue waits for that
  //    decision (handler is null), and a contractor must not hear about a job
  //    nobody has approved. Before the plans migration the column does not
  //    exist and the old behaviour (tell the routed vendor at once) stays.
  let awaitingDecision = false
  let handledByVaad1 = false
  {
    const { data: h, error: hErr } = await svc.from('issues').select('handler, handler_kind').eq('id', issueId).maybeSingle()
    if (!hErr && h && h.handler == null) awaitingDecision = true
    if (!hErr && h?.handler === 'management' && h?.handler_kind === 'handyman') handledByVaad1 = true
  }
  let vendor: Record<string, unknown> | null = null
  if (awaitingDecision || issue.route === 'vendor') {
    // no contractor yet
  } else if (handledByVaad1) {
    // Handed to ועד1's own handling: dispatch to ועד1's handyman.
    const { data } = await svc.from('vendors').select('id, name, phone, email, contact_channel').eq('is_internal', true).limit(1).maybeSingle()
    vendor = data || null
  } else if (issue.vendor_id) {
    const { data } = await svc.from('vendors').select('id, name, phone, email, contact_channel').eq('id', issue.vendor_id).maybeSingle()
    vendor = data || null
  } else if (issue.vendor_name) {
    const { data } = await svc.from('vendors').select('id, name, phone, email, contact_channel').eq('name', issue.vendor_name).maybeSingle()
    vendor = data || null
  }
  if (vendor) {
    // How this vendor asked to be reached. 'phone' means do not message them
    // at all — say so, so the committee calls instead of assuming it was sent.
    const channel = String(vendor.contact_channel || 'auto')
    parties.push({
      id: 'handler', role: 'גורם מטפל', channel,
      name: String(vendor.name || 'ספק'),
      phone: String(vendor.phone || ''),
      email: channel === 'whatsapp' || channel === 'phone' ? '' : String(vendor.email || ''),
      audience: 'vendor', templateKey: 'vendor_issue_dispatch',
      variables: [String(vendor.name || 'ספק'), buildingName,
        mark(String(issue.description || issue.title || '') + (issue.brief_token ? ` | פרטים ותמונות: https://app.vaad1.co.il/brief/${issue.brief_token}` : '')), contact],
    })
  }

  // The same address can arrive twice — a category's standing routing address
  // is often the contractor that the category also dispatches to. Two
  // identical emails about one fault reads as a system with a stutter, and
  // the second one trains people to ignore the first.
  const seenEmail = new Set<string>()
  const deduped = parties.filter((p) => {
    const e = (p.email || '').trim().toLowerCase()
    if (!e) return true
    if (seenEmail.has(e)) return false
    seenEmail.add(e)
    return true
  })

  return { issue, buildingName, buildingAddress, unitLabel, committeeFlat, contact, parties: deduped }
}

const ISSUE_OPENED_COPY: Record<string, { headline: string; lead: string; subject: (t: string) => string }> = {
  reporter: {
    headline: 'הפנייה שלך התקבלה',
    lead: 'הפנייה נפתחה ונמצאת בטיפול הוועד. נעדכן אותך בהתקדמות.',
    subject: (t) => `הפנייה שלך התקבלה — ${t}`,
  },
  committee: {
    headline: 'פנייה חדשה לטיפולך',
    lead: 'הפנייה שויכה אליך לפי קטגוריית הטיפול. אפשר לטפל בה באפליקציית ועד1.',
    subject: (t) => `פנייה חדשה לטיפולך — ${t}`,
  },
  routing_email: {
    headline: 'קריאת שירות חדשה',
    lead: 'התקבלה קריאה חדשה בבניין בקטגוריה שבאחריותכם. נא ליצור קשר עם איש הקשר בבניין לתיאום הגעה.',
    subject: (t) => `קריאת שירות — ${t}`,
  },
  handler: {
    headline: 'קריאת שירות חדשה',
    lead: 'התקבלה קריאה חדשה בבניין. נא ליצור קשר עם איש הקשר בבניין לתיאום.',
    subject: (t) => `קריאת שירות — ${t}`,
  },
}

// ── Edge Function ────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json().catch(() => ({}))
    const supabase = serviceClient()

    const caller = await identifyCaller(req, supabase)
    if (!caller) return json({ error: 'unauthorized' }, 401)

    // A dormant building sends nothing, whoever asked and on whatever channel.
    {
      let bid: unknown = body.buildingId || null
      const byId = async (table: string, id: unknown) => {
        const { data } = await supabase.from(table).select('building_id').eq('id', String(id)).maybeSingle()
        return data?.building_id || null
      }
      if (body.issueId) bid = (await byId('issues', body.issueId)) || bid
      else if (body.announcementId) bid = (await byId('announcements', body.announcementId)) || bid
      else if (body.pollId) bid = (await byId('polls', body.pollId)) || bid
      else if (body.bookingId) bid = (await byId('bookings', body.bookingId)) || bid
      if (await buildingInactive(supabase, bid)) {
        return json({ success: true, skipped: true, reason: 'building_inactive' })
      }
    }

    // ── Template: issue_status — committee/admin closes the loop with the
    // reporting resident. Email + push, both derived server-side. ──
    if (body.template === 'issue_status' && body.issueId) {
      if (!isPrivileged(caller)) return json({ error: 'forbidden' }, 403)
      const n = await buildIssueStatusNotification(supabase, String(body.issueId), String(body.kind || 'resolved'))
      if (!n) return json({ error: 'issue_not_found' }, 404)

      const pushOut = await sendPushToUser(supabase, n.issue.reported_by as string | null, n.push)

      // A closing is also sent on WhatsApp a few minutes later (whatsapp/jobs.ts,
      // notifyClosed). Where that will reach the resident, the same news by email
      // is the second message about one thing, so the email steps aside. It stays
      // the fallback: no mobile, template not approved, or a channel that has not
      // delivered anything lately.
      let viaWhatsapp = false
      const kindNow = String(body.kind || 'resolved')
      if ((kindNow === 'resolved' || kindNow === 'closed')) {
        const digits = n.phone.replace(/\D/g, '')
        const mobile = /^(972|0)5\d{8}$/.test(digits)
        if (mobile) {
          const { data: tpl } = await supabase.from('message_templates').select('meta_status, active').eq('key', 'resident_issue_update').maybeSingle()
          const { count } = await supabase.from('notification_log').select('id', { count: 'exact', head: true })
            .eq('channel', 'whatsapp').eq('status', 'sent').gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString())
          viaWhatsapp = tpl?.meta_status === 'APPROVED' && tpl?.active !== false && (count || 0) > 0
        }
      }
      if (viaWhatsapp) {
        return json({ success: true, email: false, push: pushOut, via: 'whatsapp' })
      }

      let emailOk = false, emailErr = ''
      if (n.email && GMAIL_USER && GMAIL_APP_PASSWORD) {
        try {
          await sendGmail(n.email, n.subject, n.html)
          emailOk = true
        } catch (err) {
          emailErr = err instanceof Error ? err.message : String(err)
        }
      } else {
        emailErr = n.email ? 'no_gmail_credentials' : 'no_resident_email'
      }

      try {
        await supabase.from('notification_log').insert({
          building_id: n.issue.building_id,
          unit_id: n.issue.unit_id,
          channel: 'issue_status',
          recipient: n.email || '(push-only)',
          subject: n.subject,
          body: n.html,
          status: (emailOk || pushOut.sent > 0) ? 'sent' : 'failed',
          error_message: emailOk ? null : (emailErr || null),
        })
      } catch { /* */ }

      const delivered = emailOk || pushOut.sent > 0
      // No email on file + no registered device → nothing to deliver, but that
      // is not a send FAILURE the committee needs a toast about.
      const skipped = !delivered && !n.email && pushOut.failed === 0
      return json({
        success: delivered || skipped,
        skipped: skipped || undefined,
        email: emailOk,
        push: pushOut,
        error: delivered || skipped ? undefined : emailErr || 'push_failed',
      })
    }

    // ── vendor_forward_options — the building's contractors, the suggested one
    // and the exact message each would get. Sends nothing. ──
    if (body.template === 'vendor_forward_options' && body.issueId) {
      const { data: i } = await supabase.from('issues').select('building_id, title, description, category, priority').eq('id', String(body.issueId)).maybeSingle()
      if (!i) return json({ error: 'issue_not_found' }, 404)
      if (!(await mayActFor(supabase, caller, String(i.building_id || '')))) return json({ error: 'forbidden' }, 403)
      const { vendors, rules } = await buildingVendors(supabase, i.building_id)
      const built = await buildIssueOpenedParties(supabase, String(body.issueId), vendors)
      const { data: t } = await supabase.from('message_templates').select('body').eq('key', 'vendor_issue_dispatch').maybeSingle()
      return json({
        ok: true,
        suggestedId: suggestBuildingVendor(i, vendors, rules)?.id || null,
        vendors: vendors.map((v, n) => ({
          id: v.id, name: v.name, category: v.category, contact: v.contact_name || '', phone: v.phone || '', email: v.email || '', how: vendorReach(v),
          preview: String(t?.body || '').replace(/\{\{(\d+)\}\}/g, (_: string, k: string) => String(built?.parties[n]?.variables[Number(k) - 1] || '').replace(/\s+/g, ' ').trim()),
        })),
      })
    }

    // ── Template: issue_opened — tell the reporter, the responsible board
    // member and the handler that a fault was opened. A resident may trigger
    // it only for their OWN report; content and recipients are server-built. ──
    if (body.template === 'issue_opened' && body.issueId) {
      let forwardTo: Record<string, any>[] | undefined
      if (body.vendorId) {
        const { data: i } = await supabase.from('issues').select('building_id').eq('id', String(body.issueId)).maybeSingle()
        if (!i) return json({ error: 'issue_not_found' }, 404)
        if (!(await mayActFor(supabase, caller, String(i.building_id || '')))) return json({ error: 'forbidden' }, 403)
        forwardTo = (await buildingVendors(supabase, i.building_id)).vendors.filter((v) => v.id === String(body.vendorId))
        if (!forwardTo.length) return json({ error: 'not_a_building_vendor' }, 400)
      }
      const built = await buildIssueOpenedParties(supabase, String(body.issueId), forwardTo)
      if (!built) return json({ error: 'issue_not_found' }, 404)
      if (!isPrivileged(caller)) {
        const own = caller.kind === 'user' && built.issue.reported_by === caller.uid
        if (!own) return json({ error: 'forbidden' }, 403)
      }

      // The reporter of a routed issue hears from the WhatsApp server (jobs.ts,
      // tellOpened), which calls here only when email is the way to reach them.
      if (built.issue.route && caller.kind !== 'service') built.parties = built.parties.filter((p) => p.id !== 'reporter')
      const only = Array.isArray(body.only) ? body.only.map(String) : null
      if (only) built.parties = built.parties.filter((p) => only.includes(p.id))

      // Planning pass: say who should be told and how, send nothing.
      if (body.plan === true) {
        return json({
          ok: true,
          issue: {
            id: built.issue.id, title: built.issue.title, category: built.issue.category,
            ticket_no: built.issue.ticket_no, buildingName: built.buildingName, unitLabel: built.unitLabel,
            buildingId: built.issue.building_id, unitId: built.issue.unit_id,
          },
          parties: built.parties.map((p) => ({
            id: p.id, role: p.role, name: p.name, phone: p.phone, channel: p.channel,
            hasEmail: !!p.email, audience: p.audience,
            templateKey: p.templateKey, variables: p.variables,
          })),
        })
      }

      // Sending pass. `skip` holds the ids already reached on another channel.
      const skip = new Set((Array.isArray(body.skip) ? body.skip : []).map(String))
      const results: Array<Record<string, unknown>> = []
      for (const p of built.parties) {
        if (skip.has(p.id)) { results.push({ id: p.id, skipped: true }); continue }
        const copy = ISSUE_OPENED_COPY[p.id] || ISSUE_OPENED_COPY.routing_email
        const subject = withTicket(copy.subject(String(built.issue.title || '')), built.issue.ticket_no)
        // The address and a committee contact only matter to whoever has to
        // drive over; residents already know where they live.
        const external = p.id === 'routing_email' || p.id === 'handler'
        const html = issueOpenedHtml(
          copy.headline, copy.lead, built.issue, built.buildingName,
          p.id === 'committee' ? built.committeeFlat || built.unitLabel : built.unitLabel,
          external ? { address: built.buildingAddress, contact: built.contact } : {},
        )

        let emailOk = false, emailErr = ''
        if (p.email && GMAIL_USER && GMAIL_APP_PASSWORD) {
          try { await sendGmail(p.email, subject, html); emailOk = true } catch (err) {
            emailErr = err instanceof Error ? err.message : String(err)
          }
        } else {
          emailErr = p.email ? 'no_gmail_credentials' : 'no_email_on_file'
        }

        let pushed = 0
        if (p.pushTo) {
          const out = await sendPushToUser(supabase, p.pushTo, {
            title: copy.headline,
            body: String(built.issue.title || ''),
            data: { type: 'issue_opened', issueId: String(built.issue.id) },
          })
          pushed = out.sent
        }

        try {
          await supabase.from('notification_log').insert({
            building_id: built.issue.building_id, unit_id: built.issue.unit_id,
            channel: 'issue_opened', provider: emailOk ? 'gmail' : null, audience: p.audience,
            recipient: p.email || p.phone || '(ללא פרטי קשר)',
            subject: `${p.role}: ${subject}`, body: html,
            status: (emailOk || pushed > 0) ? 'sent' : 'failed',
            error_message: (emailOk || pushed > 0) ? null : (emailErr || null),
            sent_by: caller?.kind === 'user' ? caller.uid : null,
          })
        } catch { /* logging must never block the fan-out */ }

        results.push({
          id: p.id, role: p.role, name: p.name, phone: p.phone,
          email: emailOk, push: pushed, error: (emailOk || pushed > 0) ? undefined : (emailErr || undefined),
        })
      }
      return json({ success: true, results })
    }

    // ── Template: announcement_push — push broadcast to all residents of the
    // announcement's building (push-only; no emails). ──
    if (body.template === 'announcement_push' && body.announcementId) {
      if (!isPrivileged(caller)) return json({ error: 'forbidden' }, 403)
      const { data: ann } = await supabase
        .from('announcements')
        .select('id, building_id, title, content')
        .eq('id', body.announcementId)
        .maybeSingle()
      if (!ann) return json({ error: 'announcement_not_found' }, 404)

      const { data: profs } = await supabase
        .from('profiles')
        .select('id')
        .eq('building_id', ann.building_id)
      const out = await sendPushToUsers(supabase, (profs || []).map((p) => p.id), {
        title: 'הודעה חדשה מוועד הבית 📢',
        body: String(ann.title || '').slice(0, 200),
        data: { type: 'announcement', announcementId: String(ann.id) },
      })
      try {
        await supabase.from('notification_log').insert({
          building_id: ann.building_id, channel: 'push', provider: 'fcm', audience: 'resident',
          recipient: `${(profs || []).length} משתמשים בבניין`,
          subject: `פוש: ${String(ann.title || '').slice(0, 200)}`,
          body: String(ann.content || '').slice(0, 4000),
          status: out.sent > 0 ? 'sent' : (out.skipped ? 'skipped' : 'failed'),
          error_message: out.sent > 0 ? null : JSON.stringify(out).slice(0, 500),
          sent_by: caller?.kind === 'user' ? caller.uid : null,
        })
      } catch { /* */ }
      return json({ success: true, push: out })
    }

    // ── Template: poll_push — tell the building's app users a vote opened.
    // Push-only, committee-initiated; tapping opens the poll. ──
    if (body.template === 'poll_push' && body.pollId) {
      if (!isPrivileged(caller)) return json({ error: 'forbidden' }, 403)
      const { data: poll } = await supabase.from('polls')
        .select('id, building_id, title, closes_at').eq('id', body.pollId).maybeSingle()
      if (!poll) return json({ error: 'poll_not_found' }, 404)
      const { data: profs } = await supabase.from('profiles').select('id').eq('building_id', poll.building_id)
      const out = await sendPushToUsers(supabase, (profs || []).map((p) => p.id), {
        title: 'נפתחה הצבעה בבניין 🗳️',
        body: String(poll.title || '').slice(0, 200),
        data: { type: 'poll', pollId: String(poll.id), url: `https://app.vaad1.co.il/?poll=${poll.id}` },
      })
      try {
        await supabase.from('notification_log').insert({
          building_id: poll.building_id, channel: 'push', provider: 'fcm', audience: 'resident',
          recipient: `${(profs || []).length} משתמשים בבניין`,
          subject: `פוש: הצבעה — ${String(poll.title || '').slice(0, 180)}`, body: '',
          status: out.sent > 0 ? 'sent' : (out.skipped ? 'skipped' : 'failed'),
          error_message: out.sent > 0 ? null : JSON.stringify(out).slice(0, 500),
          sent_by: caller?.kind === 'user' ? caller.uid : null,
        })
      } catch { /* */ }
      return json({ success: true, push: out, recipients: (profs || []).length })
    }

    let to = '', subject = '', html = ''
    let buildingId = body.buildingId || null
    let unitId = body.unitId || null
    const caseId = body.caseId || null
    const channel = body.channel || 'email'
    let recipients: Array<{ to: string; subject: string }> = []

    if (isPrivileged(caller)) {
      // Free-form send for admin/committee/service callers.
      ;({ to, subject, html } = body)
      if (!to || !subject || !html) {
        return json({ error: 'Missing to, subject, or html' }, 400)
      }
      recipients = [{ to, subject }]
    } else if (body.template === 'booking' && body.bookingId) {
      // Resident path: everything derived server-side from the caller's own booking.
      const { data: booking, error: bErr } = await supabase
        .from('bookings')
        .select('id, building_id, unit_id, resource_id, booker_name, booker_phone, booker_email, booking_date, slot, price, status')
        .eq('id', body.bookingId)
        .maybeSingle()
      if (bErr || !booking) return json({ error: 'booking_not_found' }, 404)
      if (caller.kind !== 'user' || !caller.unit_id || booking.unit_id !== caller.unit_id) {
        return json({ error: 'forbidden' }, 403)
      }
      if (booking.status !== 'pending') return json({ error: 'booking_not_pending' }, 400)

      const { data: resource } = await supabase
        .from('booking_resources')
        .select('id, name, notify_email')
        .eq('id', booking.resource_id)
        .maybeSingle()
      if (!resource) return json({ error: 'resource_not_found' }, 404)

      html = bookingHtml(resource, booking)
      buildingId = booking.building_id
      unitId = booking.unit_id
      if (resource.notify_email) {
        recipients.push({ to: resource.notify_email, subject: `שיריון חדש ממתין לאישור — ${resource.name}` })
      }
      if (booking.booker_email) {
        recipients.push({ to: booking.booker_email, subject: `בקשת השיריון שלך התקבלה — ${resource.name}` })
      }
      if (recipients.length === 0) return json({ success: true, sent: 0 })
    } else {
      return json({ error: 'forbidden' }, 403)
    }

    // ── Gate: collection emails (caseId present) are sent ONLY if the building's
    // toggle is EXPLICITLY enabled. Fail CLOSED — missing buildingId, a lookup
    // error, or a null/disabled value all block. (Previously this failed open.)
    if (caseId) {
      let enabled = false
      if (buildingId) {
        const { data: building } = await supabase
          .from('buildings')
          .select('collection_notifications_enabled')
          .eq('id', buildingId)
          .single()
        enabled = building?.collection_notifications_enabled === true
      }

      if (!enabled) {
        // Log as blocked (not failed) so we have an audit trail
        try {
          await supabase.from('notification_log').insert({
            building_id: buildingId,
            unit_id: unitId || null,
            case_id: caseId,
            channel,
            recipient: recipients[0]?.to || '',
            subject: recipients[0]?.subject || '',
            body: html,
            status: 'blocked',
            error_message: 'collection_notifications_disabled',
          })
        } catch { /* */ }

        return json({ success: false, blocked: true, reason: 'collection_notifications_disabled' })
      }
    }
    // ────────────────────────────────────────────────────────────────────────

    const results: Array<{ to: string; success: boolean; error?: string }> = []
    for (const r of recipients) {
      const sendResult = { success: false, error: '', provider: '' }
      if (GMAIL_USER && GMAIL_APP_PASSWORD) {
        try {
          await sendGmail(r.to, r.subject, html)
          sendResult.success = true
          sendResult.provider = 'gmail'
        } catch (err) {
          sendResult.error = `gmail_error: ${err instanceof Error ? err.message : String(err)}`
          sendResult.provider = 'gmail_failed'
        }
      } else {
        sendResult.error = 'no_gmail_credentials'
        sendResult.provider = 'none'
      }

      try {
        await supabase.from('notification_log').insert({
          building_id: buildingId || null,
          unit_id: unitId || null,
          case_id: caseId || null,
          channel,
          provider: sendResult.provider || null,
          sent_by: caller?.kind === 'user' ? caller.uid : null,
          recipient: r.to,
          subject: r.subject,
          body: html,
          status: sendResult.success ? 'sent' : 'failed',
          error_message: sendResult.error || null,
        })
      } catch { /* */ }

      results.push({ to: r.to, success: sendResult.success, error: sendResult.error || undefined })
    }

    const allOk = results.every((r) => r.success)
    return json({
      success: allOk,
      sent: results.filter((r) => r.success).length,
      results,
      error: allOk ? undefined : results.find((r) => !r.success)?.error,
    })
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
