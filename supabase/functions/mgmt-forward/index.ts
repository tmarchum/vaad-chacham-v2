// mgmt-forward — passes one issue from ועד1 to the management company's own
// system (DARIMPO), in the name of the committee member whose login is saved.
//
// Temporary bridge for a building whose management company still takes its work
// in there. Nothing passes by itself: every forward is one press by a committee
// member on one issue. No message goes to anyone from here.
//
//   { action: 'status',  buildingId }                       → switch, whether a login is saved, the areas and kinds to choose from
//   { action: 'save',    buildingId, email?, password?, enabled? } → save the login / flip the switch
//   { action: 'test',    buildingId }                       → log in there and read what the account can open
//   { action: 'forward', issueId, areaId?, type? }          → open the issue there, mark it here
//   { action: 'sync',    buildingId? | issueId? }         → read back where they stand on what was passed (also run twice a day)
//
// DARIMPO publishes no API. This speaks the same form posts its own web screen
// sends (loginUser, addServiceCall), so a change on their side can break it;
// every failure comes back as a plain message and the issue stays unmarked.

import { corsHeaders, json, serviceClient, identifyCaller } from '../_shared/mod.ts'

const HOST = 'https://manager.darimpo.com/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

// deno-lint-ignore no-explicit-any
type Any = any

// Every call goes to a versioned folder (manager.darimpo.com/4-395/…) and the
// number moves with each of their releases. It is written only inside their
// compiled script, so it is read from there once and kept with the building's
// settings; a 404 later means they released, and it is read again.
async function findVersion(): Promise<string> {
  const get = (path: string) => fetch(HOST + path, { headers: { 'User-Agent': UA } }).then((r) => r.text())
  const boot = await get('darimpo/darimpo.nocache.js')
  const names = [...new Set(boot.match(/[0-9A-F]{32}/g) || [])]
  for (const name of names.slice(0, 6)) {
    const js = await get(`darimpo/${name}.cache.js`)
    const m = js.match(/'(\d+-\d+)'\);[^;]{0,80}manager\.darimpo/)
    if (m) return m[1]
  }
  return ''
}

async function call(base: string, endpoint: string, params: Record<string, string>): Promise<{ status: number; data: Any; raw: string }> {
  const r = await fetch(base + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Origin: 'https://manager.darimpo.com', Referer: HOST },
    body: new URLSearchParams(params).toString(),
  })
  const raw = await r.text()
  let data: Any = null
  try { data = JSON.parse(raw) } catch { /* not JSON */ }
  return { status: r.status, data, raw }
}

// Walk a response for the first value under any of the given keys.
function find(obj: Any, keys: string[], depth = 0): Any {
  if (!obj || typeof obj !== 'object' || depth > 6) return undefined
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k]
  for (const v of Object.values(obj)) {
    const hit = find(v, keys, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

// The shape of a response with the values cut short and anything secret
// blanked — enough to see which fields exist, kept for fixing the mapping.
function skeleton(v: Any, depth = 0, key = ''): Any {
  if (/token|password|secret|session|secure|silent|login|name|user/i.test(key)) return '«redacted»'
  if (v === null || v === undefined) return null
  if (Array.isArray(v)) return depth > 4 ? `[${v.length}]` : v.slice(0, 12).map((x) => skeleton(x, depth + 1))
  if (typeof v === 'object') {
    if (depth > 5) return '{…}'
    const out: Record<string, Any> = {}
    for (const [k, x] of Object.entries(v).slice(0, 60)) out[k] = skeleton(x, depth + 1, k)
    return out
  }
  if (typeof v === 'string') return /phone|mail|identity|address/i.test(key) ? '«hidden»' : v.slice(0, 40)
  return v
}

// Their screen first asks for an anonymous session (setDefinition) and sends
// its id with every later call, the login included. Without it loginUser
// answers 200 with an empty body.
async function login(base: string, device: string, email: string, password: string) {
  // The same fields their web screen sends; it sends no applicationVersion, and
  // sending one is refused as an out-of-date app.
  const def = await call(base, 'setDefinition', { language: 'iw', modelPhone: 'Win32', patformPhone: 'web', systemVersionPhone: 'Chrome 126', uuid: device })
  const anon = find(def.data, ['sessionId', 'sessionToken'])
  if (!anon) return { ok: false, token: '', res: def, step: 'setDefinition' }
  const res = await call(base, 'loginUser', { email, password, entrance: 'DARIMPO', sessionToken: String(anon) })
  const ok = res.data?.isSuccess === true || res.data?.isSuccess === 1 || res.data?.isSuccess === '1'
  const token = find(res.data, ['sessionToken', 'sessionId']) ?? anon
  return { ok, token: String(token), res, step: 'loginUser' }
}

// What the account can open a fault on: the building, its floors and
// apartments (their "אזור"), and its systems (their "מערכת").
function readAccount(data: Any) {
  const info = data?.infoData || {}
  const b = info.building || {}
  const map = b.areaMap || {}
  const named = (list: Any, label: string) => (Array.isArray(list) ? list : [])
    .map((a: Any) => ({ id: String(a.id), name: `${label} ${a.name}` }))
  return {
    buildingId: b.id ? String(b.id) : '',
    managementOrganizationId: String(b.managementOrganizationId || info.managementOrganization?.id || ''),
    userId: info.user?.id ? String(info.user.id) : '',
    areas: [...named(map['1'], 'קומה'), ...named(map['0'], 'דירה')],
    types: (Array.isArray(b.buildingFacilities) ? b.buildingFacilities : [])
      .map((f: Any) => ({ id: String(f.id), name: String(f.name || '').trim(), type: Number(f.type) || 0 })),
  }
}

// Log in with a building's saved login. One steady device id per building, as
// a browser keeps one in its storage.
async function connect(svc: Any, buildingId: string, bridge: Any, cfg: Any) {
  const { data: password } = await svc.rpc('mgmt_bridge_get_secret', { p_building: buildingId })
  if (!password) return null
  const device = String(cfg.device || '') || crypto.randomUUID()
  let version = String(cfg.version || '') || await findVersion()
  let base = version ? `${HOST}${version}/` : HOST
  let session = await login(base, device, bridge.email, String(password))
  if (session.res.status === 404) {
    const fresh = await findVersion()
    if (fresh && fresh !== version) {
      version = fresh
      base = `${HOST}${version}/`
      session = await login(base, device, bridge.email, String(password))
    }
  }
  if ((version && version !== cfg.version) || device !== cfg.device) {
    cfg.version = version
    cfg.device = device
    await svc.from('mgmt_bridge').update({ config: cfg }).eq('building_id', buildingId)
  }
  return { base, session }
}

const OPEN_HERE = ['completed', 'awaiting_payment', 'closed', 'resolved', 'rejected', 'declined']

// Read back the state of the faults this building passed on. Only our own
// record of them changes: their status, when they say it was handled and what
// they wrote. The issue's own status is left for the committee.
async function syncBuilding(svc: Any, buildingId: string, issueId = '') {
  const { data: bridge } = await svc.from('mgmt_bridge').select('*').eq('building_id', buildingId).maybeSingle()
  const cfg = (bridge?.config || {}) as Any
  if (!bridge?.email || !bridge?.secret_id || !cfg.ready) return { checked: 0, failed: 0, skipped: true }
  let q = svc.from('issues').select('id, mgmt_ref').eq('building_id', buildingId).not('mgmt_ref', 'is', null)
  q = issueId ? q.eq('id', issueId) : q.not('status', 'in', `(${OPEN_HERE.join(',')})`)
  const { data: rows } = await q.limit(40)
  if (!rows?.length) return { checked: 0, failed: 0 }

  const conn = await connect(svc, buildingId, bridge, cfg)
  // deno-lint-ignore no-explicit-any
  const note: any = { at: new Date().toISOString(), checked: 0, failed: 0 }
  if (!conn?.session.ok) {
    note.login = false
  } else {
    for (const row of rows) {
      const res = await call(conn.base, 'pullServiceCallDetails', { sessionToken: conn.session.token, id: String(row.mgmt_ref) })
      const sc = res.data?.isSuccess === true ? find(res.data.infoData, ['serviceCall']) : null
      if (!sc || typeof sc !== 'object' || sc.status === undefined) {
        note.failed++
        if (!note.reply) note.reply = skeleton(res.data ?? res.raw.slice(0, 300))
        continue
      }
      const resolved = Number(sc.resolvedDate) > 0 ? new Date(Number(sc.resolvedDate)).toISOString() : null
      await svc.from('issues').update({
        mgmt_status: Number(sc.status),
        mgmt_resolved_at: resolved,
        mgmt_done_note: String(sc.descriptionDone || '').trim().slice(0, 1000) || null,
        mgmt_synced_at: note.at,
      }).eq('id', row.id)
      note.checked++
    }
  }
  await svc.from('mgmt_bridge').update({ config: { ...cfg, last_sync: note } }).eq('building_id', buildingId)
  return note
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const svc = serviceClient()
    const body = await req.json().catch(() => ({}))
    const action = String(body.action || '')

    // The twice-daily run: every building with a working login.
    const tick = req.headers.get('x-sync-secret') || ''
    if (tick) {
      const { data: good } = await svc.rpc('mgmt_sync_secret_ok', { p: tick })
      if (good !== true || action !== 'sync') return json({ error: 'forbidden' }, 401)
      const { data: all } = await svc.from('mgmt_bridge').select('building_id')
      const out = []
      for (const b of all || []) out.push(await syncBuilding(svc, b.building_id))
      return json({ ok: true, buildings: out.length })
    }

    const caller = await identifyCaller(req, svc)
    if (!caller || caller.kind !== 'user' || !['admin', 'committee'].includes(caller.role)) return json({ error: 'forbidden' }, 401)

    let buildingId = String(body.buildingId || '')
    // deno-lint-ignore no-explicit-any
    let issue: any = null
    if (action === 'forward' || (action === 'sync' && body.issueId)) {
      const { data } = await svc.from('issues')
        .select('id, ticket_no, title, description, category, priority, photo_url, unit_id, building_id, status, handler, handled_at, is_emergency, mgmt_forwarded_at')
        .eq('id', String(body.issueId || '')).maybeSingle()
      if (!data) return json({ error: 'הפנייה לא נמצאה' }, 404)
      issue = data
      buildingId = data.building_id
    }
    if (!buildingId) return json({ error: 'חסר בניין' }, 400)
    if (caller.role !== 'admin' && caller.building_id !== buildingId) return json({ error: 'forbidden' }, 403)

    const { data: bridge } = await svc.from('mgmt_bridge').select('*').eq('building_id', buildingId).maybeSingle()
    const { data: bld } = await svc.from('buildings').select('mgmt_forward_enabled').eq('id', buildingId).maybeSingle()
    const cfg = (bridge?.config || {}) as Any
    const view = () => ({
      enabled: !!bld?.mgmt_forward_enabled,
      hasLogin: !!(bridge?.email && bridge?.secret_id),
      email: bridge?.email || '',
      ready: !!cfg.ready,
      areas: cfg.areas || [],
      types: cfg.types || [],
      testedAt: bridge?.last_test?.at || null,
      testOk: bridge?.last_test?.ok ?? null,
    })

    if (action === 'status') return json(view())

    if (action === 'sync') {
      const r: Any = await syncBuilding(svc, buildingId, issue?.id || '')
      if (r.skipped || r.login === false) return json({ error: 'לא הצלחנו להתחבר למערכת של חברת הניהול' }, 502)
      if (issue && !r.checked) return json({ error: 'לא הצלחנו לקרוא את מצב התקלה אצל חברת הניהול' }, 502)
      const { data: now } = issue
        ? await svc.from('issues').select('mgmt_status, mgmt_resolved_at, mgmt_done_note, mgmt_synced_at').eq('id', issue.id).maybeSingle()
        : { data: null }
      return json({ ok: true, checked: r.checked, failed: r.failed, issue: now })
    }

    if (action === 'save') {
      const email = body.email !== undefined ? String(body.email).trim() : undefined
      const password = body.password ? String(body.password) : ''
      if (password) {
        const { error } = await svc.rpc('mgmt_bridge_set_secret', { p_building: buildingId, p_secret: password })
        if (error) return json({ error: 'שמירת הסיסמה נכשלה' }, 500)
      }
      if (email !== undefined || password) {
        const patch: Any = { building_id: buildingId, updated_by: caller.uid, updated_at: new Date().toISOString() }
        if (email !== undefined) patch.email = email
        // A new login means the old test no longer says anything.
        patch.config = { ...cfg, ready: false }
        const { error } = await svc.from('mgmt_bridge').upsert(patch, { onConflict: 'building_id' })
        if (error) return json({ error: 'השמירה נכשלה' }, 500)
      }
      if (body.enabled !== undefined) {
        const on = !!body.enabled
        if (on && !cfg.ready && !password && email === undefined) return json({ error: 'קודם שומרים פרטי התחברות ומריצים בדיקת חיבור' }, 400)
        const { error } = await svc.from('buildings').update({ mgmt_forward_enabled: on }).eq('id', buildingId)
        if (error) return json({ error: 'השמירה נכשלה' }, 500)
      }
      return json({ ok: true })
    }

    // Both remaining actions talk to DARIMPO with the saved login.
    if (!bridge?.email || !bridge?.secret_id) return json({ error: 'לא נשמרו פרטי התחברות לחברת הניהול' }, 400)
    const conn = await connect(svc, buildingId, bridge, cfg)
    if (!conn) return json({ error: 'לא נשמרה סיסמה' }, 400)
    const { base, session } = conn

    if (action === 'test') {
      // deno-lint-ignore no-explicit-any
      const diag: any = { at: new Date().toISOString(), ok: session.ok, step: session.step, status: session.res.status }
      let next = { ...cfg, ready: false }
      if (session.ok) {
        const acct = readAccount(session.res.data)
        next = { ...cfg, ...acct, ready: !!acct.buildingId }
        if (!acct.buildingId) diag.shape = skeleton(session.res.data)
      } else {
        // Kept only when it failed, with names and anything secret blanked.
        diag.reply = skeleton(session.res.data ?? session.res.raw.slice(0, 300))
      }
      await svc.from('mgmt_bridge').update({ last_test: diag, config: next, updated_at: new Date().toISOString() }).eq('building_id', buildingId)
      if (session.ok && next.ready) return json({ ok: true, areas: next.areas, types: next.types })
      const refused = session.step === 'loginUser' && session.res.data?.isSuccess === false
      return json({ ok: false, error: refused ? 'חברת הניהול דחתה את ההתחברות. בדקו את המייל והסיסמה.' : 'לא הצלחנו להתחבר למערכת של חברת הניהול. הפרטים נשמרו, ננסה לתקן.' })
    }

    if (action === 'forward') {
      if (!bld?.mgmt_forward_enabled) return json({ error: 'ההעברה לחברת הניהול כבויה בבניין הזה' }, 400)
      if (issue.mgmt_forwarded_at) return json({ error: 'הפנייה כבר הועברה לחברת הניהול' }, 409)
      if (!session.ok) return json({ error: 'ההתחברות לחברת הניהול נכשלה. בדקו את פרטי ההתחברות בהגדרות.' }, 502)

      let unitNo = '', surname = ''
      if (issue.unit_id) {
        const { data: u } = await svc.from('units').select('number').eq('id', issue.unit_id).maybeSingle()
        unitNo = u?.number ? String(u.number) : ''
        const { data: rs } = await svc.from('unit_residents').select('last_name, is_primary').eq('unit_id', issue.unit_id).eq('archived', false)
        surname = ((rs || []).find((r: Any) => r.is_primary) || (rs || [])[0])?.last_name || ''
      }
      const description = [
        // Their lists show only the start of the text, so our number leads.
        `פנייה ${issue.ticket_no} בוועד1: ${issue.title}`,
        issue.description && issue.description !== issue.title ? issue.description : '',
        unitNo ? `דווח על ידי דירה ${unitNo}${surname ? ` (${surname})` : ''}.` : '',
        issue.photo_url ? `תמונה: ${issue.photo_url}` : '',
      ].filter(Boolean).join('\n')

      // A fault report there is a "service call": the building, where in it
      // (floor or apartment), which system, and the text. Reported by the
      // account's own user, now.
      const area = (cfg.areas || []).find((x: Any) => x.id === String(body.areaId || '')) || (cfg.areas || [])[0]
      const facility = (cfg.types || []).find((x: Any) => x.id === String(body.type || ''))
        || (cfg.types || []).find((x: Any) => x.type === 0)
      if (!cfg.buildingId || !area) return json({ error: 'נדרשת בדיקת חיבור מחדש בהגדרות הבניין' }, 400)
      const params: Record<string, string> = {
        sessionToken: session.token,
        buildingId: String(cfg.buildingId),
        description,
        areaId: area.id,
        reportedDate: String(Date.now()),
        status: '0',
        isPublic: '0',
        isEmergency: issue.priority === 'urgent' || issue.is_emergency ? '1' : '0',
      }
      if (cfg.userId) params.reporterId = String(cfg.userId)
      if (facility) {
        params.buildingFacilityId = facility.id
        params.buildingFacilityType = String(facility.type)
      }

      const res = await call(base, 'addServiceCall', params)
      const ok = res.data?.isSuccess === true
      await svc.from('mgmt_bridge').update({
        last_test: { at: new Date().toISOString(), ok, forward: true, sent: Object.keys(params), status: res.status, reply: skeleton(res.data ?? res.raw.slice(0, 300)) },
      }).eq('building_id', buildingId)
      if (!ok) return json({ error: 'חברת הניהול לא קיבלה את הפנייה. היא לא סומנה כהועברה.' }, 502)

      const ref = find(res.data?.infoData, ['serviceCallId', 'id'])
      // From here the issue is in somebody's hands: it reads "in the management
      // company's care" on every screen and stops counting as waiting for the
      // committee. An issue that already moved on keeps its own status.
      const fresh = ['reported', 'pending_committee', 'acknowledged', 'new', 'open'].includes(issue.status)
      const { error } = await svc.from('issues').update({
        mgmt_forwarded_at: new Date().toISOString(), mgmt_forwarded_by: caller.uid, mgmt_ref: ref !== undefined ? String(ref) : null,
        ...(fresh ? { status: 'in_progress' } : {}),
        ...(issue.handler ? {} : { handler: 'committee' }),
        ...(issue.handled_at ? {} : { handled_at: new Date().toISOString() }),
      }).eq('id', issue.id).is('mgmt_forwarded_at', null)
      if (error) return json({ error: 'הפנייה נפתחה אצל חברת הניהול, אבל הסימון אצלנו נכשל' }, 500)
      return json({ ok: true, ref: ref !== undefined ? String(ref) : null })
    }

    return json({ error: 'unknown action' }, 400)
  } catch (e) {
    console.error('mgmt-forward', (e as Error)?.message)
    return json({ error: 'תקלה בהעברה לחברת הניהול' }, 500)
  }
})
