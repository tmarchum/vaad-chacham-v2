import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast, toastError } from '@/lib/toast'
import { mgmtClosed } from '@/lib/issueStatus'
import { Loader2, Send, Check, RefreshCw } from 'lucide-react'

// Temporary bridge to the management company's own system (DARIMPO). The
// committee member's login is saved on the server; the browser only ever sends
// it there and never reads it back.

async function call(payload) {
  const { data, error } = await supabase.functions.invoke('mgmt-forward', { body: payload })
  if (error) {
    // A non-2xx reply still carries our own message in the body.
    let msg = ''
    try { msg = (await error.context?.json())?.error || '' } catch { /* no body */ }
    return { error: msg || 'תקלה בחיבור לחברת הניהול' }
  }
  return data || {}
}

// Which of their systems an issue of ours most likely belongs to, by the words
// in its category and title. A first guess only; the member can change it.
const SYSTEM_WORDS = [
  ['תאורת חירום', ['תאורת חירום']],
  ['תאורה', ['תאורה', 'נורה', 'מנורה', 'אור ']],
  ['חשמל', ['חשמל', 'קצר', 'שקע']],
  ['מעלית', ['מעלית']],
  ['אינסטלציה', ['אינסטלציה', 'נזילה', 'סתימה', 'ביוב', 'צנרת', 'מים']],
  ['חדר ,פיר אשפה', ['אשפה', 'זבל', 'פח']],
  ['שערים חשמליים', ['שער']],
  ['דלתות', ['דלת', 'מחזיר שמן', 'מנעול']],
  ['חלונות', ['חלון']],
  ['חניה', ['חניה', 'חניון']],
  ['גינה', ['גינה', 'גינון', 'השקיה', 'עלים']],
  ['נקיון', ['ניקיון', 'נקיון', 'לכלוך', 'ריח']],
  ['אינטרקום', ['אינטרקום']],
  ['כיבוי אש', ['כיבוי', 'ספרינקלר', 'גלאי']],
  ['הדברה', ['הדברה', 'ג\'וק', 'מזיק', 'עכבר']],
  ['תיבות דואר', ['דואר']],
  ['גנרטור חרום', ['גנרטור']],
  ['מאגרי מים', ['מאגר']],
]
function guessSystem(issue, types) {
  // The title says what broke; the category is a wide drawer ("gates, doors and
  // parking"), so it is only asked when the title says nothing.
  for (const text of [issue.title || '', issue.category || '']) {
    for (const [name, words] of SYSTEM_WORDS) {
      if (!words.some((w) => text.includes(w))) continue
      const hit = types.find((t) => t.name.replace(/\s+/g, ' ').trim() === name)
      if (hit) return hit.id
    }
  }
  return types.find((t) => t.type === 0)?.id || ''
}

/** Building settings: the login, a connection test and the switch that shows the button. */
export function MgmtForwardSettings({ buildingId }) {
  const [st, setSt] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState('')

  const [tick, setTick] = useState(0)
  const load = () => setTick((t) => t + 1)

  // Loads the saved state when the section appears, after each change here, and if the building changes.
  useEffect(() => {
    if (!buildingId) return
    let alive = true
    call({ action: 'status', buildingId }).then((s) => {
      if (!alive) return
      if (s.error) { setSt({ failed: true }); return }
      setSt(s)
      setEmail(s.email || '')
    })
    return () => { alive = false }
  }, [buildingId, tick])

  if (!st) return <p className="text-[12px] text-[var(--text-muted)]">טוען…</p>
  if (st.failed) return <p className="text-[12px] text-[var(--text-muted)]">לא הצלחנו לטעון את ההגדרה.</p>

  const saveAndTest = async () => {
    if (!email.trim() || (!password && !st.hasLogin)) { toastError('מלאו מייל וסיסמה'); return }
    setBusy('test')
    const saved = await call({ action: 'save', buildingId, email: email.trim(), ...(password ? { password } : {}) })
    if (saved.error) { setBusy(''); toastError(saved.error); return }
    setPassword('')
    const t = await call({ action: 'test', buildingId })
    setBusy('')
    if (t.error || !t.ok) toastError(t.error || 'בדיקת החיבור נכשלה')
    else toast('החיבור לחברת הניהול תקין')
    load()
  }

  const flip = async () => {
    setBusy('flip')
    const r = await call({ action: 'save', buildingId, enabled: !st.enabled })
    setBusy('')
    if (r.error) { toastError(r.error); return }
    toast(st.enabled ? 'הכפתור הוסתר' : 'הכפתור מוצג בפניות')
    load()
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input type="email" dir="ltr" autoComplete="off" placeholder="מייל ב-DARIMPO" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input type="password" dir="ltr" autoComplete="new-password"
          placeholder={st.hasLogin ? 'סיסמה שמורה. הקלידו רק כדי להחליף' : 'סיסמה ב-DARIMPO'}
          value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={saveAndTest} disabled={!!busy}>
          {busy === 'test' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} שמירה ובדיקת חיבור
        </Button>
        <Button variant={st.enabled ? 'outline' : 'default'} size="sm" onClick={flip} disabled={!!busy || (!st.enabled && !st.ready)}>
          {busy === 'flip' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {st.enabled ? 'הסתר את הכפתור' : 'הצג את הכפתור בפניות'}
        </Button>
        <span className="text-[12px] text-[var(--text-muted)]">
          {st.enabled ? 'הכפתור מוצג לחברי הוועד' : st.ready ? 'החיבור תקין, הכפתור מוסתר' : st.hasLogin ? 'נדרשת בדיקת חיבור' : 'לא נשמרו פרטי התחברות'}
        </span>
      </div>
    </div>
  )
}

/** On one issue: pass it to the management company, once, after a short confirmation. */
// Where the management company stands on a fault that was passed to it. Read
// back twice a day, and on demand here. It never closes the issue: they also
// close what they refuse to do, so the committee checks and decides.
// Their three states, as their screen orders them; 2 or a handling date = closed there.
const THEIR_STATE = { 0: 'פתוחה', 1: 'בטיפול', 2: 'סגורה' }
const day = (iso) => new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })

function MgmtState({ issue, sentRef }) {
  const [fresh, setFresh] = useState(null)
  const [busy, setBusy] = useState(false)
  const ref = sentRef ?? issue.mgmt_ref ?? issue.mgmtRef
  const cur = fresh || {
    mgmt_status: issue.mgmt_status ?? issue.mgmtStatus,
    mgmt_resolved_at: issue.mgmt_resolved_at ?? issue.mgmtResolvedAt,
    mgmt_done_note: issue.mgmt_done_note ?? issue.mgmtDoneNote,
    mgmt_synced_at: issue.mgmt_synced_at ?? issue.mgmtSyncedAt,
  }
  const done = mgmtClosed(cur)
  const known = cur.mgmt_status !== null && cur.mgmt_status !== undefined

  const refresh = async () => {
    setBusy(true)
    const r = await call({ action: 'sync', issueId: issue.id })
    setBusy(false)
    if (r.error) { toastError(r.error); return }
    if (r.issue) setFresh(r.issue)
    toast('המצב אצל חברת הניהול עודכן')
  }

  return (
    <div className="basis-full rounded-md border border-[var(--border)] px-3 py-2 text-[13px] space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
          <Check className="h-3.5 w-3.5" /> הועברה לחברת הניהול{ref ? ` · ${ref}` : ''}
        </span>
        <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} רענן מחברת הניהול
        </Button>
      </div>
      {done ? (
        <p className="font-bold text-[var(--text-primary)]">
          חברת הניהול סגרה את הפנייה אצלה{cur.mgmt_resolved_at ? ` ב-${day(cur.mgmt_resolved_at)}` : ''}. אצלנו היא פתוחה עד שהוועד יסגור.
        </p>
      ) : known ? (
        <p>אצל חברת הניהול: {THEIR_STATE[cur.mgmt_status] || `מצב ${cur.mgmt_status}`}</p>
      ) : (
        <p className="text-[var(--text-muted)]">המצב אצל חברת הניהול עוד לא נקרא.</p>
      )}
      {cur.mgmt_done_note && <p className="text-[var(--text-secondary)]">הם כתבו: {cur.mgmt_done_note}</p>}
      {cur.mgmt_synced_at && <p className="text-[11px] text-[var(--text-muted)]">נבדק לאחרונה {new Date(cur.mgmt_synced_at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>}
    </div>
  )
}

export function MgmtForwardButton({ issue, buildingId }) {
  const [open, setOpen] = useState(false)
  const [st, setSt] = useState(null)
  const [areaId, setAreaId] = useState('')
  const [type, setType] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentRef, setSentRef] = useState(undefined)

  const forwardedAt = issue.mgmt_forwarded_at ?? issue.mgmtForwardedAt
  if (forwardedAt || sentRef !== undefined) {
    return <MgmtState issue={issue} sentRef={sentRef} />
  }

  const start = async () => {
    setOpen(true)
    const s = await call({ action: 'status', buildingId })
    if (s.error || !s.ready) { setOpen(false); toastError(s.error || 'נדרשת בדיקת חיבור בהגדרות הבניין'); return }
    setSt(s)
    setAreaId(s.areas?.[0]?.id || '')
    setType(guessSystem(issue, s.types || []))
  }

  const send = async () => {
    setBusy(true)
    const r = await call({ action: 'forward', issueId: issue.id, areaId, type })
    setBusy(false)
    if (r.error) { toastError(r.error); return }
    setSentRef(r.ref || '')
    setOpen(false)
    toast('הפנייה הועברה לחברת הניהול')
  }

  const selectCls = 'w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-sm'
  return (
    <>
      <Button variant="outline" size="sm" onClick={start}>
        <Send className="h-3.5 w-3.5" /> העבר לחברת הניהול
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>העברה לחברת הניהול</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <p>הפנייה <b>{issue.title}</b> תיפתח במערכת של חברת הניהול בשמך, עם התיאור, מספר הדירה ושם המשפחה של המדווח.</p>
            {!st ? <p className="text-[var(--text-muted)]">טוען…</p> : (
              <>
                {st.areas?.length > 0 && (
                  <label className="block space-y-1">
                    <span className="text-[13px] text-[var(--text-secondary)]">איפה בבניין</span>
                    <select className={selectCls} value={areaId} onChange={(e) => setAreaId(e.target.value)}>
                      {st.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                )}
                {st.types?.length > 0 && (
                  <label className="block space-y-1">
                    <span className="text-[13px] text-[var(--text-secondary)]">מערכת</span>
                    <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)}>
                      {st.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>ביטול</Button>
              <Button size="sm" onClick={send} disabled={busy || !st}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} העבר
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
