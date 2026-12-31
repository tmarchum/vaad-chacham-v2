import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { unitDebt, chargedMonths, monthRange, feedPeriod, openFeedMonth, withoutOpenMonth, occupiedFraction, unitOccupancyDebts } from './collectionBalance'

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

describe('occupiedFraction (both ends inclusive)', () => {
  it('a whole month with no dates is fully covered', () => {
    expect(occupiedFraction('2026-06', null, null)).toBe(1)
  })
  it('a mid-month move-in counts the move-in day', () => {
    // June has 30 days; 10th..30th inclusive = 21 days
    expect(occupiedFraction('2026-06', '2026-06-10', null)).toBeCloseTo(21 / 30, 9)
  })
  it('a mid-month move-out counts the move-out day', () => {
    // 1st..20th inclusive = 20 days
    expect(occupiedFraction('2026-06', null, '2026-06-20')).toBeCloseTo(20 / 30, 9)
  })
  it('months outside the window are zero', () => {
    expect(occupiedFraction('2026-05', '2026-06-01', null)).toBe(0)
    expect(occupiedFraction('2026-07', null, '2026-06-30')).toBe(0)
  })
})

describe('unitOccupancyDebts', () => {
  const P = monthRange('2026-01', '2026-12')

  it('a family that moved in mid-period is charged only from its move-in month', () => {
    const occ = [{ id: 'o1', move_in_date: '2026-07-01', move_out_date: null }]
    const { perOcc, gap } = unitOccupancyDebts(500, occ, [], P)
    expect(perOcc[0].debt).toBe(3000)   // Jul..Dec = 6 × 500
    expect(gap.net).toBe(0)
  })

  it('prorates the handover month across both families, both ends counted', () => {
    const occ = [
      { id: 'A', move_in_date: null, move_out_date: '2026-06-15' },
      { id: 'B', move_in_date: '2026-06-16', move_out_date: null },
    ]
    const { perOcc, gap } = unitOccupancyDebts(600, occ, [], P)
    const A = perOcc.find(o => o.occupancy_id === 'A')
    const B = perOcc.find(o => o.occupancy_id === 'B')
    expect(A.debt).toBe(3300)   // Jan..May (5×600) + June 15/30×600=300
    expect(B.debt).toBe(3900)   // June 15/30×600=300 + Jul..Dec (6×600)
    expect(gap.net).toBe(0)    // the handover month sums to a full month
  })

  it('a vacant month is gap dues, assignable to the incomer', () => {
    const occ = [
      { id: 'A', move_in_date: null, move_out_date: '2026-06-30' },
      { id: 'B', move_in_date: '2026-08-01', move_out_date: null, gap_debt_owner: 'incomer' },
    ]
    const { perOcc, gap } = unitOccupancyDebts(600, occ, [], P)
    expect(perOcc.find(o => o.occupancy_id === 'A').debt).toBe(3600) // Jan..Jun
    expect(perOcc.find(o => o.occupancy_id === 'B').debt).toBe(3000) // Aug..Dec
    expect(gap.net).toBe(600)         // July empty
    expect(gap.assignedTo).toBe('B')
  })

  it('a payment in the vacant month reduces the gap', () => {
    const occ = [
      { id: 'A', move_in_date: null, move_out_date: '2026-06-30' },
      { id: 'B', move_in_date: '2026-08-01', move_out_date: null },
    ]
    const pays = [{ month: '2026-07', amount: 600, status: 'paid' }]
    const { gap } = unitOccupancyDebts(600, occ, pays, P)
    expect(gap.net).toBe(0)
  })

  it('a vacancy overpayment is a negative gap net, assignable to the leaver', () => {
    // Like unit 58: leaver underpaid their own months, but a standing order kept
    // running into the vacancy, overpaying it. Assigning the vacancy to the
    // leaver nets them to zero.
    const occ = [
      { id: 'A', move_in_date: null, move_out_date: '2026-06-30', gap_debt_owner: 'leaver' },
      { id: 'B', move_in_date: '2026-08-01', move_out_date: null },
    ]
    // A owes 600 for its own months (paid 3000 of 3600 Jan..Jun); July (vacant,
    // due 600) was paid 1200 → gap surplus 600.
    const pays = [
      { month: '2026-01', amount: 600 }, { month: '2026-02', amount: 600 },
      { month: '2026-03', amount: 600 }, { month: '2026-04', amount: 600 },
      { month: '2026-05', amount: 600 }, { month: '2026-07', amount: 1200 },
      ...monthRange('2026-08', '2026-12').map(m => ({ month: m, amount: 600 })),
    ].map(p => ({ ...p, status: 'paid' }))
    const { perOcc, gap } = unitOccupancyDebts(600, occ, pays, P)
    expect(perOcc.find(o => o.occupancy_id === 'A').debt).toBe(600)
    expect(gap.net).toBe(-600)              // 600 due, 1200 paid
    // 'leaver' flag is on A, which is the first occupancy → assigns to A itself
    expect(gap.assignedTo).toBe('A')
  })

  it('payments filed before the period are ignored, not treated as a vacancy', () => {
    // A single family for the whole period, plus last-year (pre-period) payments.
    const occ = [{ id: 'o1', move_in_date: null, move_out_date: null }]
    const pays = [
      { month: '2025-10', amount: 465 }, { month: '2025-11', amount: 465 }, { month: '2025-12', amount: 465 },
      ...P.map(m => ({ month: m, amount: 570 })),
    ].map(p => ({ ...p, status: 'paid' }))
    const { perOcc, gap } = unitOccupancyDebts(570, occ, pays, P)
    expect(perOcc[0].debt).toBe(0)
    expect(gap.net).toBe(0)   // the 2025 money is not vacancy money
  })

  it('a single current occupancy that pays every month owes nothing', () => {
    const occ = [{ id: 'o1', move_in_date: null, move_out_date: null }]
    const { perOcc } = unitOccupancyDebts(515, occ, P.map(m => pay(m, 515)), P)
    expect(perOcc[0].debt).toBe(0)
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
