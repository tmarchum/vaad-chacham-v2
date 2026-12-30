import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useConfirm } from '@/lib/confirm'
import { joinUrl } from '@/lib/joinLink'
import { toast, toastError } from '@/lib/toast'
import { Link2, Copy, RefreshCw, Loader2, Download, Printer } from 'lucide-react'

/**
 * The building's own join link, for the committee to hand out: the link, a QR
 * of it for the lobby notice, and a way to replace it if it got around.
 *
 * `inline`: shown on the page itself (building settings), loaded as soon as it
 * appears, so the link is simply there. Without it, the link opens in a dialog
 * from a button (residents page).
 */
export function BuildingJoinLink({ building, inline = false }) {
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState(null)
  const [qr, setQr] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = async (rotate = false) => {
    setBusy(true)
    const { data, error } = await supabase.rpc('building_join_code', { p_building: building.id, p_rotate: rotate })
    if (error || !data) {
      toastError('לא הצלחנו לטעון את קישור הבניין')
      setBusy(false)
      return false
    }
    setCode(data)
    try {
      const QRCode = (await import('qrcode')).default
      setQr(await QRCode.toDataURL(joinUrl(data), { width: 640, margin: 2 }))
    } catch {
      setQr(null) // the link itself still works without its picture
    }
    setBusy(false)
    return true
  }

  // Inline: the link is shown as soon as the settings page has the building.
  // A building without a link gets one here, on this first load.
  const buildingId = building?.id
  useEffect(() => {
    if (inline && buildingId) load()
    // load reads only buildingId, so re-running on the id alone is intended
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline, buildingId])

  const handleOpen = () => {
    setOpen(true)
    if (!code) load()
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl(code))
      toast('הקישור הועתק')
    } catch {
      toastError('ההעתקה לא הצליחה. סמנו את הקישור והעתיקו ידנית.')
    }
  }

  const handleFlyer = async (landscape) => {
    // Opened before anything is awaited: a later window.open is blocked as a popup
    const w = window.open('', '_blank')
    if (!w) {
      toastError('הדפדפן חסם את פתיחת הפלאייר. אשרו חלונות קופצים ונסו שוב.')
      return
    }
    try {
      const { residentFlyerHtml } = await import('@/lib/residentFlyer')
      w.document.open()
      w.document.write(residentFlyerHtml({ building, code, landscape }))
      w.document.close()
    } catch {
      w.close()
      toastError('לא הצלחנו להכין את הפלאייר. נסו שוב.')
    }
  }

  const handleRotate = async () => {
    const ok = await confirm({
      title: 'להחליף את קישור הבניין?',
      description: 'הקישור הנוכחי, וקוד ה-QR שהודפס ממנו, יפסיקו לעבוד. דיירים שכבר הצטרפו לא מושפעים.',
      confirmText: 'החלף קישור',
    })
    if (!ok) return
    if (await load(true)) toast('הקישור הוחלף')
  }

  if (!building) return null

  const panel = !code ? (
    <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[var(--primary)]" /></div>
  ) : (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input
          readOnly
          dir="ltr"
          value={joinUrl(code)}
          onFocus={(e) => e.target.select()}
          aria-label="קישור ההצטרפות"
          className="flex-1 min-w-0 h-[38px] rounded-[var(--radius)] border border-[var(--outline-variant)] bg-[var(--surface)] px-3 text-[13px]"
        />
        <Button onClick={handleCopy}><Copy className="h-4 w-4" />העתק</Button>
      </div>
      {qr && (
        <div className="flex flex-col items-center gap-2">
          <img src={qr} alt="קוד QR של קישור ההצטרפות" className="w-44 h-44 rounded-[var(--radius)] border border-[var(--outline-variant)]" />
          <a href={qr} download={`vaad1-join-${code}.png`} className="text-[13px] font-semibold text-[var(--primary)] flex items-center gap-1">
            <Download className="h-3.5 w-3.5" />הורדת הקוד להדפסה
          </a>
        </div>
      )}
      {/* Printing needs a browser window, which the installed app doesn't have */}
      {!Capacitor.isNativePlatform() && (
        <div className="pt-3 border-t border-[var(--outline-variant)] space-y-2">
          <p className="text-[13px] font-semibold text-[var(--text-primary)]">פלאייר לדיירים, מוכן להדפסה</p>
          <p className="text-[12px] text-[var(--text-muted)]">דף A4 עם שם הבניין, הקישור וקוד ה-QR שלו. אפשר גם לשמור כ-PDF.</p>
          <div className="flex gap-2 flex-wrap">
            <Button type="button" variant="outline" onClick={() => handleFlyer(false)}><Printer className="h-4 w-4" />פלאייר לאורך</Button>
            <Button type="button" variant="outline" onClick={() => handleFlyer(true)}><Printer className="h-4 w-4" />פלאייר לרוחב</Button>
          </div>
        </div>
      )}
      <div className="pt-3 border-t border-[var(--outline-variant)] flex items-center justify-between gap-3">
        <p className="text-[12px] text-[var(--text-muted)]">הקישור הגיע למי שלא צריך? אפשר להחליף אותו.</p>
        <Button variant="outline" onClick={handleRotate} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          החלף קישור
        </Button>
      </div>
    </div>
  )

  if (inline) return panel

  return (
    <>
      <Button variant="outline" onClick={handleOpen}>
        <Link2 className="h-4 w-4" />
        קישור הצטרפות
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>קישור ההצטרפות של {building.name}</DialogTitle>
          </DialogHeader>
          <p className="text-[13px] text-[var(--text-secondary)] mb-4">
            מי שפותח את הקישור מגיע ישר לבחירת הדירה בבניין הזה. דייר שבחר דירה ממתין לאישור הוועד, ורק אז רואה את הבניין.
          </p>
          {panel}
        </DialogContent>
      </Dialog>
    </>
  )
}
