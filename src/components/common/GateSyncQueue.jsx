import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { toast, toastError } from '@/lib/toast'
import { Loader2, Check } from 'lucide-react'

/**
 * Gate phone changes that still need to be entered in OpenGate by hand. Every
 * change in a unit's gate phones lands here (a database trigger does it), and
 * the committee marks each one done once it is entered in the OpenGate app.
 */
export function GateSyncQueue({ buildingId }) {
  const { user } = useAuth()
  const [items, setItems] = useState(null)
  const [busyId, setBusyId] = useState(null)

  // Loads the open items when the section appears, and again if the building changes.
  useEffect(() => {
    if (!buildingId) return
    let alive = true
    supabase
      .from('gate_sync_queue')
      .select('id, unit_number, before_phones, after_phones, changed_at')
      .eq('building_id', buildingId)
      .is('done_at', null)
      .order('changed_at', { ascending: true })
      .then(({ data, error }) => {
        if (!alive) return
        if (error) {
          toastError('לא הצלחנו לטעון את רשימת העדכונים ל-OpenGate')
          setItems([])
          return
        }
        setItems(data || [])
      })
    return () => { alive = false }
  }, [buildingId])

  const markDone = async (id) => {
    setBusyId(id)
    const { error } = await supabase
      .from('gate_sync_queue')
      .update({ done_at: new Date().toISOString(), done_by: user?.id ?? null })
      .eq('id', id)
    setBusyId(null)
    if (error) return toastError('הסימון לא נשמר. נסו שוב.')
    setItems((list) => (list || []).filter((x) => x.id !== id))
    toast('סומן כמעודכן ב-OpenGate')
  }

  if (items === null) {
    return <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-[var(--primary)]" /></div>
  }
  if (items.length === 0) {
    return <p className="text-[13px] text-[var(--text-muted)]">אין עדכונים ממתינים. כל שינוי במספרי השער של דירה יופיע כאן.</p>
  }

  const list = (phones) => (phones?.length ? phones.join(', ') : 'ללא')

  return (
    <div className="space-y-2">
      {items.map((it) => (
        <div key={it.id} className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--outline-variant)] p-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--text-primary)]">דירה {it.unit_number}</p>
            <p dir="ltr" className="text-[12px] text-[var(--text-secondary)] text-right truncate">
              {list(it.before_phones)} ← {list(it.after_phones)}
            </p>
          </div>
          <Button variant="outline" onClick={() => markDone(it.id)} disabled={busyId === it.id}>
            {busyId === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            עודכן
          </Button>
        </div>
      ))}
    </div>
  )
}
