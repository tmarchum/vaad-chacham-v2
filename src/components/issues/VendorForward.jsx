import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast, toastError } from '@/lib/toast'
import { loadBuildingVendors, notifyIssueForward } from '@/lib/notify'
import { Loader2, Send, Phone } from 'lucide-react'

const HOW = { whatsapp: 'וואטסאפ', email: 'מייל', phone: 'טלפון' }

/**
 * The committee passes an issue to one of the building's own contractors
 * (cleaning, lift, gates). It stays the committee's: no ועד1 hours, no charge.
 * The member sees the exact message and who gets it before anything goes out.
 * `onForwarded(vendor)` saves the issue; it runs only after the message left.
 */
export function VendorForwardButton({ issue, onForwarded }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState(null)
  const [vendorId, setVendorId] = useState('')
  const [busy, setBusy] = useState(false)
  const current = issue.stage === 'sent_to_vendor' ? issue.vendor_name : ''

  const start = async () => {
    setData(null); setVendorId(''); setOpen(true)
    const res = await loadBuildingVendors(issue.id)
    if (!res?.ok) { setOpen(false); toastError('לא הצלחנו לטעון את ספקי הבניין'); return }
    setData(res)
    setVendorId(res.suggestedId || (res.vendors.length === 1 ? res.vendors[0].id : ''))
  }

  const vendor = data?.vendors.find((v) => v.id === vendorId) || null
  const byPhone = vendor?.how === 'phone'

  const finish = async (text) => {
    const saved = await onForwarded(vendor)
    if (!saved) { toastError(byPhone ? 'השמירה נכשלה, נסו שוב' : `ההודעה נשלחה ל${vendor.name}, אבל הפנייה לא עודכנה. אל תשלחו שוב`); return }
    toast(text)
  }
  const send = async () => {
    if (!vendor || busy) return
    setBusy(true)
    try {
      if (byPhone) { await finish(`הפנייה אצל ${vendor.name}`); setOpen(false); return }
      const res = await notifyIssueForward(issue.id, vendor.id)
      const hit = res.reached[0]
      if (!hit) { toastError(`ההודעה ל${vendor.name} לא יצאה, והפנייה לא הועברה${vendor.phone ? `. טלפון: ${vendor.phone}` : ''}`); return }
      await finish(`הועבר ל${vendor.name} ב${HOW[hit.channel] || 'הודעה'}`)
      setOpen(false)
    } finally { setBusy(false) }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={start}>
        <Send className="h-3.5 w-3.5" /> {current ? 'שלח שוב / לספק אחר' : 'העבר לספק של הבניין'}
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v) }}>
        <DialogContent className="w-full max-w-md">
          <DialogHeader><DialogTitle>העברה לספק של הבניין</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="font-semibold">{issue.title}</p>
            {current && <p className="text-[13px] text-[var(--text-secondary)]">הפנייה כבר אצל {current}.</p>}
            {!data ? <p className="text-[var(--text-muted)]">טוען…</p> : data.vendors.length === 0 ? (
              <p>לא הוגדרו ספקים קבועים לבניין. אפשר להוסיף ב<Link to="/issue-routing" className="underline">ניתוב פניות</Link>.</p>
            ) : (
              <div className="space-y-2" role="radiogroup" aria-label="ספק">
                {data.vendors.map((v) => (
                  <label key={v.id} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${v.id === vendorId ? 'border-[var(--primary)]' : 'border-[var(--border)]'}`}>
                    <input type="radio" name="forward-vendor" className="mt-1 accent-[var(--primary)]" checked={v.id === vendorId} onChange={() => setVendorId(v.id)} />
                    <span>
                      <span className="font-semibold">{v.name}</span>
                      {v.id === data.suggestedId && <span className="mr-1.5 text-[11px] font-bold text-[var(--primary)]">מומלץ</span>}
                      <span className="block text-[12px] text-[var(--text-secondary)]">{[v.category, v.contact, HOW[v.how] || 'חסרים פרטי קשר'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            {vendor && (byPhone ? (
              <p>לספק הזה אין וואטסאפ או מייל במערכת. התקשרו אליו: <a href={`tel:${vendor.phone}`} className="font-semibold underline" dir="ltr">{vendor.phone}</a>, ואז סמנו כאן.</p>
            ) : vendor.how !== 'none' && (
              <div>
                <p className="text-[12px] text-[var(--text-secondary)] mb-1">{vendor.how === 'email' ? `מייל אל ${vendor.email}, עם הפרטים האלה:` : `וואטסאפ אל ${vendor.phone}:`}</p>
                <p className="whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-2.5 text-[13px]">{vendor.preview}</p>
              </div>
            ))}
            <p className="text-[12px] text-[var(--text-secondary)]">הפנייה נשארת באחריות הוועד, בלי חיוב מוועד1. אתם סוגרים אותה כשהטיפול הסתיים.</p>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>ביטול</Button>
              <Button size="sm" onClick={send} disabled={busy || !vendor || vendor.how === 'none'}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : byPhone ? <Phone className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />} {byPhone ? 'דיברתי איתו' : 'שלח'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
