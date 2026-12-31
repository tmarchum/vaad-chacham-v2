import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { calcUnitFee, formatCurrency, sanitizePhone } from '@/lib/utils'
import { systemSendWhatsapp } from '@/lib/whatsapp'
import { toast, toastError } from '@/lib/toast'
import { LogIn, LogOut, History, UserPlus, X, Send } from 'lucide-react'

const today = () => new Date().toISOString().split('T')[0]
const fmt = (d) => (d ? new Date(d).toLocaleDateString('he-IL') : '—')

// Bank-account line for the welcome message, from the building's details.
function bankLine(b) {
  if (!b) return ''
  const parts = []
  if (b.bank_name) parts.push(b.bank_name)
  if (b.branch) parts.push(`סניף ${b.branch}`)
  if (b.account_number) parts.push(`חשבון ${b.account_number}`)
  if (b.holder) parts.push(`ע"ש ${b.holder}`)
  return parts.join(', ')
}

/**
 * Occupancy (family tenancy) management for one unit, at the UNIT level:
 * one move-in and one move-out per family. Leaving closes the occupancy and
 * archives its residents; a new family opens a fresh occupancy. The occupancy
 * dates are the single source of truth the debt engine reads.
 */
export function OccupancyManager({ unit, building, onChanged }) {
  const unitId = unit?.id
  const [occ, setOcc] = useState([])
  const [loading, setLoading] = useState(true)
  const [moveOut, setMoveOut] = useState(null)      // the occupancy being closed
  const [moveOutDate, setMoveOutDate] = useState(today())
  const [moveIn, setMoveIn] = useState(false)       // new-family dialog open
  const [busy, setBusy] = useState(false)
  // New-family form
  const [famName, setFamName] = useState('')
  const [inDate, setInDate] = useState(today())
  const [people, setPeople] = useState([{ first_name: '', phone: '' }])

  const load = useCallback(async () => {
    if (!unitId) return
    setLoading(true)
    const { data } = await supabase.from('occupancies')
      .select('id, family_last_name, move_in_date, move_out_date')
      .eq('unit_id', unitId).order('move_in_date', { ascending: true, nullsFirst: true })
    setOcc(data || [])
    setLoading(false)
  }, [unitId])
  useEffect(() => { load() }, [load])

  const current = occ.find((o) => !o.move_out_date) || null
  const past = occ.filter((o) => o.move_out_date).sort((a, b) => (b.move_out_date || '').localeCompare(a.move_out_date || ''))
  const lastMoveOut = occ.reduce((m, o) => (o.move_out_date && o.move_out_date > m ? o.move_out_date : m), '')
  const fee = building ? calcUnitFee(unit, building) : 0

  // ── Move-out: close the occupancy and archive its residents ────────────────
  const doMoveOut = async () => {
    if (!moveOut) return
    if (moveOut.move_in_date && moveOutDate < moveOut.move_in_date) {
      toastError('תאריך היציאה לא יכול להיות לפני הכניסה'); return
    }
    setBusy(true)
    try {
      const { error: e1 } = await supabase.from('occupancies')
        .update({ move_out_date: moveOutDate, updated_at: new Date().toISOString() }).eq('id', moveOut.id)
      if (e1) throw e1
      // Archive every resident of this occupancy together.
      const { error: e2 } = await supabase.from('unit_residents')
        .update({ archived: true, is_primary: false, move_out_date: moveOutDate, updated_at: new Date().toISOString() })
        .eq('occupancy_id', moveOut.id)
      if (e2) throw e2
      toast('המשפחה הועברה לארכיון — הדירה פנויה')
      setMoveOut(null); await load(); onChanged?.()
    } catch (err) { toastError(`העזיבה נכשלה: ${err.message}`) } finally { setBusy(false) }
  }

  // ── Move-in: open a new occupancy and add its residents ────────────────────
  const openMoveIn = () => {
    setFamName(''); setInDate(today()); setPeople([{ first_name: '', phone: '' }]); setMoveIn(true)
  }
  const doMoveIn = async () => {
    if (current) { toastError('יש משפחה פעילה בדירה — יש לרשום עזיבה קודם'); return }
    if (!famName.trim()) { toastError('יש להזין שם משפחה'); return }
    if (lastMoveOut && inDate <= lastMoveOut) {
      toastError(`תאריך הכניסה חייב להיות אחרי היציאה הקודמת (${fmt(lastMoveOut)})`); return
    }
    setBusy(true)
    try {
      const { data: occRow, error: e1 } = await supabase.from('occupancies')
        .insert({ building_id: building?.id, unit_id: unitId, family_last_name: famName.trim(), move_in_date: inDate })
        .select('id').single()
      if (e1) throw e1
      const rows = people
        .filter((p) => (p.first_name || '').trim() || (p.phone || '').trim())
        .map((p, i) => ({
          unit_id: unitId, occupancy_id: occRow.id,
          first_name: (p.first_name || '').trim() || null, last_name: famName.trim(),
          phone: sanitizePhone(p.phone) || null, is_primary: i === 0, move_in_date: inDate,
        }))
      if (rows.length) {
        const { error: e2 } = await supabase.from('unit_residents').insert(rows)
        if (e2) throw e2
      }
      toast('משפחה חדשה נרשמה בדירה')
      setMoveIn(false); await load(); onChanged?.()
    } catch (err) { toastError(`הכניסה נכשלה: ${err.message}`) } finally { setBusy(false) }
  }

  // ── Welcome message (approved Meta template) ───────────────────────────────
  const sendWelcome = async (o) => {
    const { data: res } = await supabase.from('unit_residents')
      .select('last_name, phone, is_primary').eq('occupancy_id', o.id).eq('archived', false)
    const prim = (res || []).find((r) => r.is_primary) || (res || [])[0]
    const phone = prim?.phone
    if (!phone) { toastError('אין מספר טלפון לדייר — לא ניתן לשלוח'); return }
    const who = o.family_last_name ? `משפחת ${o.family_last_name}` : 'דיירים יקרים'
    const link = building?.dues_payment_url || '—'
    setBusy(true)
    try {
      const res2 = await systemSendWhatsapp(phone, 'ברוכים הבאים', {
        audience: 'resident',
        template: { key: 'resident_welcome', variables: [who, String(Math.round(fee)), bankLine(building) || '—', link] },
        buildingId: building?.id, unitId, confirmManual: true,
      })
      if (res2.sent) toast('הודעת ברוכים הבאים נשלחה ✓')
      else toastError(res2.reason === 'template_not_approved' ? 'תבנית "ברוכים הבאים" עדיין לא אושרה ב-Meta' : 'השליחה נכשלה')
    } finally { setBusy(false) }
  }

  if (loading) return <p className="text-[12px] text-[var(--text-muted)] py-2">טוען תפוסה…</p>

  const field = 'h-[36px] w-full rounded-[var(--radius)] border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-[13px]'

  return (
    <div className="space-y-3">
      {/* Current family */}
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-secondary)] p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12px] text-[var(--text-muted)]">משפחה נוכחית</p>
            {current ? (
              <p className="text-[14px] font-semibold truncate">
                {current.family_last_name || '—'}
                <span className="text-[12px] font-normal text-[var(--text-secondary)]"> · כניסה {fmt(current.move_in_date)}</span>
              </p>
            ) : <p className="text-[14px] font-semibold text-[var(--text-secondary)]">הדירה פנויה</p>}
          </div>
          {current ? (
            <div className="flex gap-1.5 shrink-0">
              <Button size="sm" variant="outline" onClick={() => sendWelcome(current)} disabled={busy}>
                <Send className="h-3.5 w-3.5" /> ברוכים הבאים
              </Button>
              <Button size="sm" variant="outline" onClick={() => { setMoveOut(current); setMoveOutDate(today()) }} disabled={busy}>
                <LogOut className="h-3.5 w-3.5" /> עזיבת משפחה
              </Button>
            </div>
          ) : (
            <Button size="sm" onClick={openMoveIn} disabled={busy} className="shrink-0">
              <LogIn className="h-3.5 w-3.5" /> כניסת משפחה
            </Button>
          )}
        </div>
      </div>

      {/* History */}
      {past.length > 0 && (
        <div>
          <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)] mb-1.5">
            <History className="h-3.5 w-3.5" /> משפחות קודמות ({past.length})
          </p>
          <div className="space-y-1">
            {past.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-2 text-[12px] px-2.5 py-1.5 rounded-[var(--radius)] bg-[var(--surface-secondary)]">
                <span className="font-medium truncate">{o.family_last_name || '—'}</span>
                <span className="text-[var(--text-muted)] num-tabular shrink-0">{fmt(o.move_in_date)} – {fmt(o.move_out_date)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Move-out dialog */}
      <Dialog open={!!moveOut} onOpenChange={(o) => !o && setMoveOut(null)}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader><DialogTitle>עזיבת משפחה {moveOut?.family_last_name || ''}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-[13px] text-[var(--text-secondary)]">כל דיירי המשפחה יועברו לארכיון, והדירה תסומן כפנויה מהתאריך שתבחר.</p>
            <label className="text-[12px] font-semibold text-[var(--text-secondary)] space-y-1 block">
              <span>תאריך יציאה</span>
              <input type="date" className={field} value={moveOutDate} onChange={(e) => setMoveOutDate(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <Button onClick={doMoveOut} disabled={busy} className="flex-1">{busy ? 'שומר…' : 'אישור עזיבה'}</Button>
              <Button variant="outline" onClick={() => setMoveOut(null)} disabled={busy}>ביטול</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Move-in dialog */}
      <Dialog open={moveIn} onOpenChange={(o) => !o && setMoveIn(false)}>
        <DialogContent className="w-full max-w-md">
          <DialogHeader><DialogTitle>כניסת משפחה חדשה — דירה {unit?.number || unit?.unit_number}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <label className="text-[12px] font-semibold text-[var(--text-secondary)] space-y-1 block">
              <span>שם משפחה</span>
              <Input value={famName} onChange={(e) => setFamName(e.target.value)} className={field} placeholder="כהן" />
            </label>
            <label className="text-[12px] font-semibold text-[var(--text-secondary)] space-y-1 block">
              <span>תאריך כניסה</span>
              <input type="date" className={field} value={inDate} onChange={(e) => setInDate(e.target.value)} />
            </label>
            <div className="space-y-1.5">
              <span className="text-[12px] font-semibold text-[var(--text-secondary)]">דיירים (הראשון = איש קשר ראשי)</span>
              {people.map((p, i) => (
                <div key={i} className="flex gap-1.5">
                  <Input value={p.first_name} onChange={(e) => setPeople((ps) => ps.map((x, j) => j === i ? { ...x, first_name: e.target.value } : x))} className={field} placeholder="שם פרטי" />
                  <Input value={p.phone} onChange={(e) => setPeople((ps) => ps.map((x, j) => j === i ? { ...x, phone: e.target.value } : x))} className={field} placeholder="טלפון" dir="ltr" />
                  {people.length > 1 && <button onClick={() => setPeople((ps) => ps.filter((_, j) => j !== i))} className="px-1 text-[var(--text-muted)]"><X className="h-4 w-4" /></button>}
                </div>
              ))}
              <button onClick={() => setPeople((ps) => [...ps, { first_name: '', phone: '' }])} className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)]">
                <UserPlus className="h-3.5 w-3.5" /> הוסף דייר
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">דמי ועד לדירה: {formatCurrency(fee)} לחודש. אחרי הרישום אפשר לשלוח "ברוכים הבאים" עם פרטי התשלום.</p>
            <div className="flex gap-2">
              <Button onClick={doMoveIn} disabled={busy} className="flex-1">{busy ? 'שומר…' : 'רישום משפחה'}</Button>
              <Button variant="outline" onClick={() => setMoveIn(false)} disabled={busy}>ביטול</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default OccupancyManager
