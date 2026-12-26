// The bank's own export ("תנועות בחשבון", XLS), read in the browser.
//
// The bank writes the opening balance, every movement and running balances.
// That makes the file self-checking: opening + credits − debits must equal the
// last balance. A file that does not add up was cut or edited, and is refused
// rather than half-imported.
import { normalizeDesc } from '@/lib/incomePatterns'

const HEADERS = { date: 'תאריך', description: 'תאור', credit: 'זכות', debit: 'חובה', balance: 'יתרה', reference: 'אסמכתא' }
const OPENING = 'יתרת פתיחה'

export class BankFileError extends Error {}

const text = (v) => (v == null ? '' : String(v).trim())
const cents = (v) => Math.round(v * 100)

function number(v) {
  if (typeof v === 'number') return v
  const s = text(v).replace(/[,₪\s]/g, '')
  return s && !isNaN(s) ? Number(s) : null
}

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/** Excel serial, or dd/mm/yyyy text → 'YYYY-MM-DD'. Never goes through a time zone. */
export function cellDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5)
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  const m = text(v).match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/)
  return m ? iso(m[3], +m[2], +m[1]) : null
}

/**
 * @param grid sheet as an array of rows, raw cell values
 * @returns {{accountTail, from, to, opening, closing, rows: Array}}
 */
export function parseBankGrid(grid) {
  const at = grid.findIndex((r) => {
    const cells = (r || []).map(text)
    return Object.values(HEADERS).every((h) => cells.includes(h))
  })
  if (at < 0) throw new BankFileError('זה לא קובץ תנועות של הבנק: לא נמצאה שורת הכותרות (תאריך, תאור, זכות, חובה, יתרה).')
  const heads = grid[at].map(text)
  const col = Object.fromEntries(Object.entries(HEADERS).map(([k, h]) => [k, heads.indexOf(h)]))

  const intro = grid.slice(0, at).flat().map(text).join(' ')
  const account = intro.match(/חשבון:\s*([\d-]+)/)?.[1]?.replace(/\D/g, '') || ''
  const period = intro.match(/מתאריך:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*עד:\s*(\d{1,2}\/\d{1,2}\/\d{4})/)
  if (account.length < 4 || !period) throw new BankFileError('בקובץ חסרים מספר החשבון או טווח התאריכים. יש להעלות את הקובץ כפי שירד מהבנק.')
  const from = cellDate(period[1])
  const to = cellDate(period[2])

  let opening = null
  let closing = null
  let sum = 0
  const rows = []
  for (const raw of grid.slice(at + 1)) {
    if (!raw || raw.every((c) => text(c) === '')) continue
    const description = text(raw[col.description])
    const balance = number(raw[col.balance])
    if (description === OPENING) { opening = balance; continue }
    const date = cellDate(raw[col.date])
    const credit = number(raw[col.credit]) || 0
    const debit = number(raw[col.debit]) || 0
    if (!date && !credit && !debit) continue            // a closing line or a remark
    if (!date || !description || (credit > 0) === (debit > 0) || credit < 0 || debit < 0) {
      throw new BankFileError(`שורה לא ברורה בקובץ: "${description || 'ללא תיאור'}". לא נקלט דבר.`)
    }
    sum += cents(credit) - cents(debit)
    if (balance != null) closing = { balance, sum }
    rows.push({ date, description, credit, debit, balance, reference: text(raw[col.reference]) || null })
  }
  if (!rows.length) throw new BankFileError('אין בקובץ תנועות.')
  if (opening == null || !closing || cents(opening) + closing.sum !== cents(closing.balance)) {
    throw new BankFileError('היתרות בקובץ לא מסתדרות עם התנועות. כנראה שהקובץ חלקי או נערך. לא נקלט דבר.')
  }
  return { accountTail: account.slice(-4), from, to, opening, closing: closing.balance, rows }
}

/** Read a File the user picked. The spreadsheet reader loads only when needed. */
export async function readBankFile(file) {
  if (file.size > 5 * 1024 * 1024) throw new BankFileError('הקובץ גדול מדי. קובץ תנועות של הבנק הוא עד כמה מאות קילובייט.')
  const XLSX = await import('@e965/xlsx')
  let grid
  try {
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false })
    grid = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: true, defval: '' })
  } catch {
    throw new BankFileError('לא הצלחתי לפתוח את הקובץ. יש להעלות את קובץ האקסל כפי שירד מהבנק.')
  }
  return parseBankGrid(grid)
}

/**
 * Whose credit is this, going by earlier ones with the very same description?
 * Only when every earlier match went to one apartment, at least twice, and for
 * an amount that apartment already paid. Anything less is left undecided.
 */
export function unitByHistory(history, tx) {
  const key = normalizeDesc(tx.description)
  if (!key) return null
  const same = history.filter((t) => t.match_status === 'matched' && t.unit_id && Number(t.credit) > 0 && normalizeDesc(t.description) === key)
  if (same.length < 2 || new Set(same.map((t) => t.unit_id)).size !== 1) return null
  return same.some((t) => cents(Number(t.credit)) === cents(Number(tx.credit))) ? same[0].unit_id : null
}
