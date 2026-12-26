import { useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatCurrency, formatDate } from '@/lib/utils'
import { readBankFile, BankFileError } from '@/lib/bankFile'
import { toast } from '@/lib/toast'
import { Upload, FileSpreadsheet, CheckCircle2, AlertCircle } from 'lucide-react'

const SERVER_ERRORS = {
  account_mismatch: 'הקובץ שייך לחשבון בנק אחר, לא לחשבון של הבניין. לא נקלט דבר.',
  forbidden: 'אין לך הרשאה לקלוט תנועות בבניין הזה.',
  bad_rows: 'יש בקובץ שורות לא תקינות. לא נקלט דבר.',
  bad_file: 'הקובץ לא תקין. לא נקלט דבר.',
}
const explain = (e) => {
  if (e instanceof BankFileError) return e.message
  const known = Object.keys(SERVER_ERRORS).find((k) => (e?.message || '').includes(k))
  return known ? SERVER_ERRORS[known] : `הקליטה נכשלה: ${e?.message || 'שגיאה לא ידועה'}`
}

async function callImport(building, file, dryRun) {
  const { data, error } = await supabase.rpc('import_bank_file', {
    p_building: building.id, p_file_name: file.name, p_account_tail: file.accountTail,
    p_from: file.from, p_to: file.to, p_rows: file.rows, p_dry_run: dryRun,
  })
  if (error) throw error
  return data
}

/**
 * "העלאת קובץ בנק": pick the bank's file, see what is new, import.
 * onImported(rows) gets the rows that were added, to match them to apartments.
 */
export function BankUpload({ building, onImported }) {
  const input = useRef(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [file, setFile] = useState(null)
  const [check, setCheck] = useState(null)

  const reset = () => { setFile(null); setCheck(null); setError(''); setBusy('') }

  const pick = async (e) => {
    const picked = e.target.files?.[0]
    e.target.value = ''                       // the same file can be picked again
    if (!picked) return
    reset()
    setBusy('read')
    try {
      const parsed = { ...(await readBankFile(picked)), name: picked.name }
      const res = await callImport(building, parsed, true)
      setFile(parsed)
      setCheck(res)
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy('')
    }
  }

  const save = async () => {
    setBusy('save')
    let res
    try {
      res = await callImport(building, file, false)
    } catch (err) {
      setError(explain(err))
      setBusy('')
      return
    }
    // The rows are in. A hiccup while matching must not read as a failed import.
    try {
      await onImported(res.rows || [])
    } catch (err) {
      console.error('matching after bank upload', err)
      toast('התנועות נקלטו, אבל השיוך לדירות לא הושלם. אפשר ללחוץ על "שיוך חכם".', 'warning')
    }
    setOpen(false)
    reset()
  }

  const fresh = check ? check.new.map((n) => file.rows[n - 1]) : []
  const credits = fresh.filter((r) => r.credit > 0)
  const debits = fresh.filter((r) => r.debit > 0)
  const total = (rows, k) => rows.reduce((s, r) => s + r[k], 0)
  const gapDays = check?.last_in_feed ? Math.round((new Date(file.from) - new Date(check.last_in_feed)) / 864e5) - 1 : 0

  return (
    <>
      <Button variant="outline" disabled={!building} onClick={() => { reset(); setOpen(true) }}>
        <Upload className="h-4 w-4" />
        העלאת קובץ בנק
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v) }}>
        <DialogContent className="w-full max-w-lg">
          <DialogHeader><DialogTitle>העלאת קובץ תנועות מהבנק</DialogTitle></DialogHeader>
          <div className="space-y-4 text-[13px]">
            <p className="text-[var(--text-secondary)]">
              מורידים מאתר הבנק את קובץ התנועות (XLS) ובוחרים אותו כאן. אפשר להעלות גם באמצע חודש: תנועות שכבר נקלטו לא ייכנסו פעמיים.
            </p>
            <input ref={input} type="file" accept=".xls,.xlsx" className="hidden" onChange={pick} aria-label="קובץ תנועות מהבנק" />
            <Button variant="outline" className="w-full" disabled={!!busy} onClick={() => input.current?.click()}>
              <FileSpreadsheet className="h-4 w-4" />
              {busy === 'read' ? 'קורא את הקובץ…' : file ? 'בחירת קובץ אחר' : 'בחירת קובץ'}
            </Button>

            {error && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-[var(--radius)] bg-[var(--danger-light)] text-[var(--danger)]">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" /><span>{error}</span>
              </div>
            )}

            {file && check && (
              <div className="space-y-3">
                <div className="p-3 rounded-[var(--radius)] border border-[var(--border)] space-y-1.5">
                  <div className="font-semibold">{file.name}</div>
                  <div>תקופה: {formatDate(file.from)} עד {formatDate(file.to)}</div>
                  <div>יתרת סגירה: <span className="num-tabular">{formatCurrency(file.closing)}</span></div>
                  <div className="flex items-center gap-1.5 text-[var(--success)]"><CheckCircle2 className="h-4 w-4" />היתרות בקובץ מסתדרות עם התנועות</div>
                </div>
                {gapDays > 4 && (
                  <div className="p-3 rounded-[var(--radius)] bg-[var(--warning-light)] text-[var(--warning)]">
                    התנועה האחרונה במערכת היא מ-{formatDate(check.last_in_feed)}. אם היו תנועות בימים שלפני תחילת הקובץ, כדאי להעלות גם אותן.
                  </div>
                )}
                {fresh.length === 0 ? (
                  <p className="font-semibold">כל {check.total} התנועות בקובץ כבר נמצאות במערכת. אין מה לקלוט.</p>
                ) : (
                  <>
                    <p>
                      <b>{fresh.length} תנועות חדשות</b>{check.total > fresh.length ? ` (עוד ${check.total - fresh.length} כבר במערכת)` : ''}:{' '}
                      {credits.length} זיכויים ב-{formatCurrency(total(credits, 'credit'))}, {debits.length} חיובים ב-{formatCurrency(total(debits, 'debit'))}.
                    </p>
                    <ul className="max-h-52 overflow-y-auto divide-y divide-[var(--border)] border border-[var(--border)] rounded-[var(--radius)]">
                      {fresh.map((r, i) => (
                        <li key={i} className="flex items-center gap-2 px-3 py-1.5 text-[12px]">
                          <span className="num-tabular shrink-0 text-[var(--text-muted)]">{formatDate(r.date)}</span>
                          <span className="flex-1 truncate" title={r.description}>{r.description}</span>
                          <span className={`num-tabular shrink-0 font-semibold ${r.credit > 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                            {formatCurrency(r.credit || r.debit)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[12px] text-[var(--text-muted)]">הזיכויים ישויכו לדירות והחיובים יירשמו כהוצאות. לא נשלחת הודעה לאף דייר.</p>
                  </>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={!!busy} onClick={() => setOpen(false)}>סגירה</Button>
              {fresh.length > 0 && (
                <Button disabled={!!busy} onClick={save}>{busy === 'save' ? 'קולט…' : `קליטת ${fresh.length} תנועות`}</Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
