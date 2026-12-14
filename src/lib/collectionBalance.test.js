import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { unitDebt, chargedMonths, monthRange } from './collectionBalance'

const M = monthRange('2026-01', '2026-11')
const pay = (month, amount, status = 'paid') => ({ month, amount, status })

describe('monthRange', () => {
  it('crosses a year boundary', () => {
    expect(monthRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  })
})

describe('chargedMonths', () => {
  it('runs from the first paid month to the last, never past today', () => {
    const ps = [pay('2026-03', 500), pay('2026-01', 500), pay('2027-05', 500)]
    expect(chargedMonths(ps, new Date(2026, 5, 15))).toEqual(['2026-01', '2026-02', '2026-03'])
  })
})

describe('unitDebt', () => {
  it('a unit that pays every month owes nothing', () => {
    expect(unitDebt(515, M.map(m => pay(m, 515)), M).debt).toBe(0)
  })

  it('lump payments cover the months they were not filed under', () => {
    // 8 months paid in three transfers → only the last three months are owed
    const d = unitDebt(515, [pay('2026-01', 1030), pay('2026-05', 1030), pay('2026-08', 2060)], M)
    expect(d.debt).toBe(1545)
    expect(d.unpaid_months.map(x => x.month)).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(d.full_months).toBe(3)
  })

  it('a unit that paid ahead is not in debt', () => {
    expect(unitDebt(515, [pay('2026-01', 440), pay('2026-04', 2060), pay('2026-05', 4120)], M).debt).toBe(0)
  })

  it('a short month shows as a difference on the last month', () => {
    const d = unitDebt(515, [...M.slice(0, 10).map(m => pay(m, 515)), pay('2026-11', 415)], M)
    expect(d.debt).toBe(100)
    expect(d.unpaid_months).toEqual([{ month: '2026-11', type: 'diff', paid: 415, expected: 515, diff: 100 }])
  })

  it('rounding of a half-shekel fee is not a debt', () => {
    expect(unitDebt(257.5, M.map(m => pay(m, 256)), M).debt).toBe(0)
  })

  it('charge placeholders are not money', () => {
    expect(unitDebt(515, [pay('2026-01', 515, 'unpaid')], ['2026-01']).debt).toBe(515)
  })
})
