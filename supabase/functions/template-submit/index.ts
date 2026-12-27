// template-submit — hands ONE WhatsApp template to Meta for review.
//
// Called by the database function submit_whatsapp_template(key), so a re-worded
// template can be submitted without an admin pressing the button in the app.
// It has its own secret (messaging_secrets, provider 'template-submit') and can
// do nothing else: it messages nobody, and takes the wording from the table,
// never from the request.

import { json, serviceClient, timingSafeEqual } from '../_shared/mod.ts'
import { templateComponents, templateProblems } from '../_shared/waTemplates.js'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  try {
    const svc = serviceClient()
    const provided = (req.headers.get('x-template-secret') || '').trim()
    const { data: own } = await svc.from('messaging_secrets').select('api_token').eq('provider', 'template-submit').maybeSingle()
    if (!provided || !own?.api_token || !timingSafeEqual(provided, own.api_token)) return json({ error: 'unauthorized' }, 401)

    const body = await req.json().catch(() => ({}))
    const key = String(body?.key || '')
    const { data: t } = await svc.from('message_templates').select('*').eq('key', key).eq('active', true).maybeSingle()
    if (!t) return json({ ok: false, error: 'template_not_found' }, 404)
    // An approved or in-review template is left alone.
    if (!['draft', 'REJECTED'].includes(t.meta_status)) return json({ ok: false, error: 'not_waiting', status: t.meta_status }, 409)
    const problems = templateProblems(t)
    if (problems.length) return json({ ok: false, error: problems.join(' • ') }, 422)

    const { data: integ } = await svc.from('messaging_integrations').select('waba_id, graph_version').eq('provider', 'whatsapp_cloud').maybeSingle()
    const { data: sec } = await svc.from('messaging_secrets').select('api_token').eq('provider', 'whatsapp_cloud').maybeSingle()
    if (!integ?.waba_id || !sec?.api_token) return json({ ok: false, error: 'not_configured' }, 503)

    // Meta knows a name once: a template it already has is edited, not created.
    const components = templateComponents(t)
    const path = t.meta_id ? String(t.meta_id) : `${integ.waba_id}/message_templates`
    const payload = t.meta_id
      ? { category: t.category, components }
      : { name: t.meta_name, language: t.language || 'he', category: t.category, components }
    const r = await fetch(`https://graph.facebook.com/${(integ.graph_version || 'v21.0').trim()}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sec.api_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) {
      const e = d?.error || {}
      return json({ ok: false, error: [e.code, e.error_subcode, e.error_user_msg || e.message].filter(Boolean).join(' — ') || 'graph_error' }, 502)
    }
    const status = String(d.status || 'PENDING')
    const { error: saveError } = await svc.from('message_templates').update({
      meta_status: status,
      ...(d.id ? { meta_id: String(d.id) } : {}),
      ...(d.category ? { category: String(d.category) } : {}),
      rejection_reason: null, updated_at: new Date().toISOString(),
    }).eq('key', key)
    return json({ ok: true, key, status, category: d.category || t.category, saved: !saveError })
  } catch (e) {
    console.error('template-submit', e)
    return json({ ok: false, error: 'internal_error' }, 500)
  }
})
