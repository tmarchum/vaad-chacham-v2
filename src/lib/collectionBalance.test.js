import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { unitDebt, chargedMonths, monthRange, feedPeriod, openFeedMonth, withoutOpenMonth } from './collectionBalance'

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

describe('feedPeriod', () => {
  it('is the feed range, capped at today', () => {
    expect(feedPeriod('2026-01', '2026-03', new Date(2026, 1, 10))).toEqual(['2026-01', '2026-02'])
  })
})

describe('unitDebt', () => {
  it('money filed under an earlier year does not count, and does not stretch the period', () => {
    // 1,965 in January of which 1,395 settled the last quarter of the year before
    const ps = [pay('2025-10', 465), pay('2025-11', 465), pay('2025-12', 465), pay('2026-01', 570), pay('2026-04', 1710), pay('2026-07', 1120)]
    expect(unitDebt(570, ps, M).debt).toBe(2870)
  })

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

describe('a month that is still running', () => {
  it('is open until a file covers its last day', () => {
    expect(openFeedMonth('2026-12', '2026-12-10', false)).toBe('2026-12')
    expect(openFeedMonth('2026-12', '2026-12-31', false)).toBe(null)
    expect(openFeedMonth('2027-02', '2027-02-28', false)).toBe(null)
    expect(openFeedMonth('2026-11', undefined, true)).toBe(null)
    expect(openFeedMonth('2026-12', '2026-12-10', true)).toBe(null)
  })

  it('does not put anyone in debt, and does not hide an older debt', () => {
    const upToNov = M.map(m => pay(m, 515))
    expect(unitDebt(515, withoutOpenMonth(upToNov, '2026-12', 515), M).debt).toBe(0)
    const missingNov = [...upToNov.slice(0, 10), pay('2026-12', 515)]
    expect(unitDebt(515, withoutOpenMonth(missingNov, '2026-12', 515), M).debt).toBe(515)
    const paidBoth = [...upToNov.slice(0, 10), pay('2026-12', 1030)]
    expect(unitDebt(515, withoutOpenMonth(paidBoth, '2026-12', 515), M).debt).toBe(0)
  })
})
