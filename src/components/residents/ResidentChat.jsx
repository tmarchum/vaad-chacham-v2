import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { SectionCard } from '@/components/common/SectionCard'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { toast, toastError } from '@/lib/toast'
import { MessagesSquare, Send } from 'lucide-react'

const DAY = 86400000
const field = 'flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20'

const fmtTime = (d) => {
  const t = new Date(d)
  const sameDay = t.toDateString() === new Date().toDateString()
  return sameDay
    ? t.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
    : t.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })
}

// ── A resident's WhatsApp conversation: full thread + free-text reply (only
//    within Meta's 24h service window, same rule as the vendor chat). ──
export function ResidentChat({ resident, onClose }) {
  const [messages, setMessages] = useState([])
  const [live, setLive] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef(null)

  const unitId = resident?.unitId

  const load = useCallback(async () => {
    if (!unitId) return
    const { data } = await supabase.from('notification_log')
      .select('id, created_at, channel, status, delivery_status, subject, body, error_message')
      .eq('unit_id', unitId).in('channel', ['whatsapp', 'whatsapp_in'])
      .order('created_at', { ascending: true }).limit(500)
    setMessages(data || [])
  }, [unitId])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!unitId) return
    const ch = supabase.channel(`resident-chat-${unitId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_log', filter: `unit_id=eq.${unitId}` }, () => load())
      .subscribe((st) => setLive(st === 'SUBSCRIBED'))
    return () => { supabase.removeChannel(ch); setLive(false) }
  }, [unitId, load])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [messages.length])

  const lastIn = [...messages].reverse().find((m) => m.channel === 'whatsapp_in')
  const canReply = lastIn && Date.now() - new Date(lastIn.created_at).getTime() < DAY

  const send = async () => {
    if (!text.trim() || !resident?.phone) return
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('whatsapp', {
      body: { action: 'send-text', audience: 'resident', to: resident.phone, text: text.trim() },
    })
    setBusy(false)
    if (error || !data?.ok) return toastError('השליחה נכשלה' + (data?.error ? `: ${data.error}` : ''))
    setText('')
    toast('נשלח')
    load()
  }

  return (
    <Dialog open={!!resident} onOpenChange={(o) => !o && onClose?.()}>
      <DialogContent className="max-w-xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>שיחה עם {resident?.name || `דירה ${resident?.number || ''}`}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <span className={cn('h-2 w-2 rounded-full', live ? 'bg-[var(--success)] animate-pulse' : 'bg-[var(--text-muted)]')} />
            {live ? 'מתעדכן בזמן אמת' : 'מתחבר...'} · {messages.length} הודעות · דירה {resident?.number || ''}
          </p>
          {messages.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)] py-6 text-center">עדיין אין הודעות עם הדייר הזה.</p>
          ) : (
            <div className="space-y-2 max-h-[46vh] overflow-y-auto rounded-[var(--radius)] bg-[var(--surface-secondary)] p-3">
              {messages.map((m) => {
                const mine = m.channel === 'whatsapp'
                return (
                  <div key={m.id} className={cn('flex', mine ? 'justify-start' : 'justify-end')}>
                    <div className={cn(
                      'max-w-[80%] rounded-[var(--radius-lg)] px-3 py-2 text-[13px] whitespace-pre-wrap shadow-[var(--shadow)]',
                      mine ? 'bg-[var(--surface)]' : 'bg-[var(--primary-light,#e0ecff)]',
                    )}>
                      <p>{m.body || m.subject}</p>
                      <p className="mt-1 text-[10px] text-[var(--text-muted)] flex gap-1.5">
                        <span>{mine ? 'ועד1' : (resident?.name || 'הדייר')}</span>·<span>{fmtTime(m.created_at)}</span>
                        {mine && m.status === 'failed' && <span className="text-[var(--danger)]">· לא נשלח</span>}
                        {mine && m.delivery_status === 'read' && <span>· נקרא</span>}
                        {mine && m.delivery_status === 'delivered' && <span>· נמסר</span>}
                      </p>
                    </div>
                  </div>
                )
              })}
              <div ref={endRef} />
            </div>
          )}

          {canReply ? (
            <div className="flex gap-2">
              <input className={field} value={text} placeholder="תשובה לדייר..." onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !busy && send()} />
              <Button onClick={send} disabled={busy || !text.trim()}><Send className="h-4 w-4" />{busy ? 'שולח...' : 'שליחה'}</Button>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--text-muted)]">
              וואטסאפ מאפשר לענות בטקסט חופשי רק עד 24 שעות מההודעה האחרונה של הדייר. מחוץ לחלון הזה אפשר לשלוח תבנית מאושרת (תזכורת/הודעה) ממסך הגבייה או "וואטסאפ והודעות".
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── List of residents with a WhatsApp conversation, newest first. A row is
//    flagged when the resident wrote last (waiting for our reply). ──
export function ResidentInbox({ dir, onOpen }) {
  const [rows, setRows] = useState([])
  const [live, setLive] = useState(false)
  const [filter, setFilter] = useState('all')

  const load = useCallback(async () => {
    const { data } = await supabase.from('notification_log')
      .select('unit_id, created_at, channel, body, subject')
      .eq('audience', 'resident').not('unit_id', 'is', null).in('channel', ['whatsapp', 'whatsapp_in'])
      .order('created_at', { ascending: false }).limit(2000)
    setRows(data || [])
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const ch = supabase.channel('resident-inbox')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_log' }, (p) => {
        if (p.new?.unit_id || p.old?.unit_id) load()
      })
      .subscribe((st) => setLive(st === 'SUBSCRIBED'))
    return () => { supabase.removeChannel(ch) }
  }, [load])

  const byUnit = useMemo(() => Object.fromEntries((dir?.units || []).map((u) => [u.id, u])), [dir])
  const threads = useMemo(() => {
    const map = new Map()
    for (const r of rows) { // newest-first
      const t = map.get(r.unit_id) || { unitId: r.unit_id, last: r, count: 0, inbound: 0 }
      t.count++
      if (r.channel === 'whatsapp_in') t.inbound++
      map.set(r.unit_id, t)
    }
    return [...map.values()].map((t) => ({ ...t, waiting: t.last.channel === 'whatsapp_in' }))
  }, [rows])
  const shown = threads.filter((t) => (filter === 'waiting' ? t.waiting : filter === 'replied' ? t.inbound > 0 : true))
  const waitingCount = threads.filter((t) => t.waiting).length

  return (
    <SectionCard icon={MessagesSquare} title="שיחות עם דיירים"
      subtitle="כל הודעה שיצאה לדייר וכל תשובה שלו, מתעדכן בזמן אמת"
      actions={<span className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
        <span className={cn('h-2 w-2 rounded-full', live ? 'bg-[var(--success)] animate-pulse' : 'bg-[var(--text-muted)]')} />
        {live ? 'חי' : 'מתחבר...'}
      </span>}>
      <div className="p-4 space-y-3">
        <div className="flex gap-1.5 text-[12px]">
          {[['all', `הכל (${threads.length})`], ['waiting', `ממתינים לתשובה שלנו (${waitingCount})`], ['replied', 'דיירים שענו']].map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={cn('px-2.5 py-1 rounded-[var(--radius)] border', filter === k ? 'border-[var(--primary)] text-[var(--primary)] font-semibold' : 'border-[var(--border)] text-[var(--text-secondary)]')}>
              {label}
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)] py-6 text-center">אין שיחות להצגה.</p>
        ) : (
          <div className="divide-y divide-[var(--border-light)] rounded-[var(--radius)] border border-[var(--border)]">
            {shown.map((t) => {
              const u = byUnit[t.unitId]
              return (
                <button key={t.unitId} onClick={() => u && onOpen({ unitId: t.unitId, name: u.name, phone: u.phone, number: u.number ?? u.label })} disabled={!u || !u.phone}
                  className="w-full text-right flex items-start gap-3 p-2.5 hover:bg-[var(--surface-secondary)] transition-colors">
                  <span className={cn('mt-1.5 h-2 w-2 rounded-full shrink-0', t.waiting ? 'bg-[var(--warning)]' : 'bg-transparent')} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold truncate">{u?.name || 'דייר'}
                      <span className="font-normal text-[var(--text-muted)]"> · דירה {u?.number ?? ''}</span></p>
                    <p className="text-[12px] text-[var(--text-secondary)] truncate">
                      {t.last.channel === 'whatsapp_in' ? '↩ ' : 'ועד1: '}{t.last.body || t.last.subject}
                    </p>
                  </div>
                  <div className="shrink-0 text-left text-[11px] text-[var(--text-muted)] space-y-0.5">
                    <p>{fmtTime(t.last.created_at)}</p>
                    <p className="num-tabular">{t.count} הודעות</p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </SectionCard>
  )
}
