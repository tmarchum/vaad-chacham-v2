import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { parseBankGrid, cellDate, unitByHistory } from './bankFile'

const HEAD = ['', 'יתרה', 'תאריך ערך', 'זכות', 'חובה', 'תאור', 'אסמכתא', 'סוג פעולה', 'תאריך']
const sheet = (rows, opening = 1000) => [
  [], ['תנועות בחשבון'], ['חשבון: 181-123456 תאריך:01/12/2026 09:34'], ['מתאריך: 01/11/2026 עד: 30/11/2026'],
  HEAD, ['', opening, ' ', ' ', ' ', 'יתרת פתיחה', ' ', ' ', ' '], ...rows,
]
const credit = ['', ' ', 46327, 515, ' ', 'זיכוי מבנק יהב ', 989004, 222, 46327]
const debit = ['', 1316.9, 46342, ' ', 198.1, 'בזק-הוראות קבע', 77, 162, 46342]

describe('parseBankGrid', () => {
  it('reads the account, the period, and every movement', () => {
    const f = parseBankGrid(sheet([credit, debit]))
    expect(f).toMatchObject({ accountTail: '3456', from: '2026-11-01', to: '2026-11-30', opening: 1000, closing: 1316.9 })
    expect(f.rows).toEqual([
      { date: '2026-11-01', description: 'זיכוי מבנק יהב', credit: 515, debit: 0, balance: null, reference: '989004' },
      { date: '2026-11-16', description: 'בזק-הוראות קבע', credit: 0, debit: 198.1, balance: 1316.9, reference: '77' },
    ])
  })

  it('refuses a file that does not add up', () => {
    expect(() => parseBankGrid(sheet([debit]))).toThrow('היתרות')
  })

  it('refuses a row it cannot read instead of skipping it', () => {
    expect(() => parseBankGrid(sheet([[...credit.slice(0, 8), 'xx'], debit]))).toThrow('שורה לא ברורה')
  })

  it('refuses a file that is not the bank export', () => {
    expect(() => parseBankGrid([['שם', 'סכום'], ['א', 5]])).toThrow('לא קובץ תנועות')
  })
})

describe('cellDate', () => {
  it('takes a serial or a written date', () => {
    expect(cellDate(46356)).toBe('2026-11-30')
    expect(cellDate('1/2/2027')).toBe('2027-02-01')
    expect(cellDate(' ')).toBe(null)
  })
})

describe('unitByHistory', () => {
  const past = (unit_id, description, c = 515) => ({ unit_id, description, credit: c, match_status: 'matched' })
  const tx = { description: 'זיכוי מיהב כהן 12345', credit: 515 }

  it('follows two identical earlier payments', () => {
    expect(unitByHistory([past('a', 'זיכוי מיהב כהן 999'), past('a', 'זיכוי מיהב כהן')], tx)).toBe('a')
  })

  it('stays undecided on one precedent, two apartments, a new amount, or no name', () => {
    expect(unitByHistory([past('a', 'זיכוי מיהב כהן')], tx)).toBe(null)
    expect(unitByHistory([past('a', 'זיכוי מיהב כהן'), past('b', 'זיכוי מיהב כהן')], tx)).toBe(null)
    expect(unitByHistory([past('a', 'זיכוי מיהב כהן', 400), past('a', 'זיכוי מיהב כהן', 400)], tx)).toBe(null)
    expect(unitByHistory([past('a', 'זיכוי'), past('a', 'זיכוי')], { description: 'זיכוי', credit: 515 })).toBe(null)
  })
})
