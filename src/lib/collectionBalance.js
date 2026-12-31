// What a unit owes, from what it actually paid.
//
// The charge is fee × months in the period; the payment is everything the
// unit paid in that period, whichever month each payment was filed under.
// A resident who pays a quarter in one transfer has paid three months, not
// one month and two debts — comparing month by month is what used to open
// cases against units that were in credit.
//
// Keep in step with unitDebt() in moneyman-ui/pipeline.mjs (the monthly
// import computes the same cases).
import { supabase } from '@/lib/supabase'
import { calcUnitFee } from '@/lib/utils'

// A payment record counts as money received unless it is a charge placeholder
// or a waiver. A waiver ('waived') is a debt the committee forgave: it is not
// income, but it does clear what the unit owes (it lowers the dues, below).
const NOT_MONEY = ['unpaid', 'overdue', 'waived']

/** 'YYYY-MM' list from first to last, inclusive. */
export function monthRange(first, last) {
  if (!first || !last || first > last) return []
  const out = []
  let [y, m] = first.split('-').map(Number)
  const [ly, lm] = last.split('-').map(Number)
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

/** Fallback for a building with no bank feed: first month with payments → last month with payments (not past `today`). */
export function chargedMonths(payments, today = new Date()) {
  const now = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  const months = (payments || [])
    .filter(p => !NOT_MONEY.includes(p.status) && Number(p.amount) > 0 && /^\d{4}-\d{2}$/.test(p.month || ''))
    .map(p => p.month)
    .filter(m => m <= now)
  if (!months.length) return []
  return monthRange(months.reduce((a, b) => (a < b ? a : b)), months.reduce((a, b) => (a > b ? a : b)))
}

/** The charged period of a building with a bank feed: first → last month of the feed, not past `today`. */
export function feedPeriod(first, last, today = new Date()) {
  const now = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  return monthRange(first, last < now ? last : now)
}

/**
 * The month of the feed that is still running, or null.
 *
 * An uploaded file may stop mid-month. Whoever pays on the 20th is not a
 * debtor on the 10th, so that month is not charged until a file covers it to
 * its last day (or the monthly Drive file, which is always a whole month).
 */
export function openFeedMonth(feedLast, coveredTo, hasMonthlyFile) {
  if (!feedLast || !coveredTo || hasMonthlyFile) return null
  const [y, m] = feedLast.split('-').map(Number)
  const end = `${feedLast}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
  return coveredTo < end ? feedLast : null
}

/**
 * A unit's payments with the running month set aside: its own fee comes off
 * first, so December's payment does not quietly settle November's debt. What
 * was paid beyond that fee still counts.
 */
export function withoutOpenMonth(payments, month, fee) {
  if (!month) return payments || []
  let own = Number(fee) || 0
  return (payments || []).map((p) => {
    if (p.month !== month || NOT_MONEY.includes(p.status)) return p
    const amount = Number(p.amount) || 0
    const used = Math.min(own, amount)
    own -= used
    return { ...p, amount: amount - used }
  })
}

/**
 * @param fee      monthly fee of the unit
 * @param payments the unit's payment records
 * @param months   charged months ('YYYY-MM'), oldest first
 * @returns {{debt:number, paid:number, expected:number, unpaid_months:Array, months_overdue:number, full_months:number}}
 */
export function unitDebt(fee, payments, months) {
  fee = Number(fee) || 0
  const inPeriod = new Set(months)
  const last = months[months.length - 1]
  const inWindow = (p) => inPeriod.has(p.month) || (last && p.month > last)
  const paid = (payments || [])
    .filter(p => !NOT_MONEY.includes(p.status))
    // money filed under a month after the period is still money received
    .filter(inWindow)
    .reduce((s, p) => s + (Number(p.amount) || 0), 0)
  // A waiver is not income, but it clears what the unit owes: it lowers the dues.
  const waived = (payments || [])
    .filter(p => p.status === 'waived')
    .filter(inWindow)
    .reduce((s, p) => s + (Number(p.amount) || 0), 0)
  const expected = fee * months.length
  let debt = Math.round((expected - paid - waived) * 100) / 100
  // Rounding noise (a 257.5 fee paid as 258) and pennies are not a debt.
  if (fee <= 0 || debt < fee * 0.1) debt = 0
  if (debt === 0) return { debt: 0, paid, expected, waived, unpaid_months: [], months_overdue: 0, full_months: 0 }

  // Oldest month is settled first; what paid and waived cover is not owed.
  const unpaid_months = []
  let left = paid + waived
  for (const month of months) {
    if (left >= fee - 0.5) { left -= fee; continue }
    if (left > 0.5) {
      unpaid_months.push({ month, type: 'diff', paid: Math.round(left * 100) / 100, expected: fee, diff: Math.round((fee - left) * 100) / 100 })
    } else {
      unpaid_months.push({ month, type: 'unpaid', paid: 0, expected: fee, diff: fee })
    }
    left = 0
  }
  return {
    debt, paid, expected, waived, unpaid_months,
    months_overdue: unpaid_months.length,
    full_months: Math.max(1, Math.floor(debt / fee)),
  }
}

// ── Occupancy-aware debt ─────────────────────────────────────────────────────
// A unit is occupied by one family at a time (an "occupancy" with move_in /
// move_out). A family is charged only for the period it lived there; the
// transition month is prorated by days (BOTH ends count — a same-day handover
// is blocked at input, so no day is ever billed twice). Months the unit stood
// empty are "gap" dues, assigned by hand to the leaver, the incomer, or (for a
// rented unit) the owner.

/** Days in a 'YYYY-MM'. */
export function daysInMonthOf(ym) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/**
 * Fraction (0..1) of month `ym` an occupancy covers, both ends inclusive.
 * moveIn null → covered from the 1st; moveOut null → covered to month end.
 */
export function occupiedFraction(ym, moveIn, moveOut) {
  const dim = daysInMonthOf(ym)
  const first = `${ym}-01`
  const last = `${ym}-${String(dim).padStart(2, '0')}`
  const start = moveIn && moveIn > first ? moveIn : first
  const end = moveOut && moveOut < last ? moveOut : last
  if (end < start || end < first || start > last) return 0
  const day = (s) => Number(s.slice(8, 10))
  return (day(end) - day(start) + 1) / dim   // inclusive of both endpoints
}

/** Greedy oldest-first breakdown of one occupancy over its own (prorated) months. */
function occupancyBreakdown(fee, occ, received, monthsInPeriod) {
  // Each month this occupancy touches, with its prorated charge.
  const owned = []
  for (const ym of monthsInPeriod) {
    const frac = occupiedFraction(ym, occ.move_in_date, occ.move_out_date)
    if (frac > 0) owned.push({ month: ym, expected: Math.round(fee * frac * 100) / 100 })
  }
  const unpaid_months = []
  let left = received
  for (const m of owned) {
    if (left >= m.expected - 0.5) { left -= m.expected; continue }
    if (left > 0.5) {
      unpaid_months.push({ month: m.month, type: 'diff', paid: Math.round(left * 100) / 100, expected: m.expected, diff: Math.round((m.expected - left) * 100) / 100 })
    } else {
      unpaid_months.push({ month: m.month, type: 'unpaid', paid: 0, expected: m.expected, diff: m.expected })
    }
    left = 0
  }
  return unpaid_months
}

/**
 * Debt per occupancy for one unit.
 *
 * - Expected: each charged month is prorated across the occupancies that cover
 *   it; what no occupancy covers is a gap.
 * - Payments/waivers: a whole payment filed under a month goes to that month's
 *   main occupancy (the one covering most of it); a payment in a fully-empty
 *   month reduces the gap; a payment filed after the period goes to the current
 *   (open) occupancy.
 * - Gap dues fold into the occupancy named by `gap_debt_owner` ('incomer' = the
 *   occupancy that holds the flag; 'leaver' = the one right before it; 'owner' =
 *   kept as owner_gap on that occupancy). Unassigned gap is reported separately.
 *
 * @returns {{ perOcc: Array, gap: {expected:number, paid:number, debt:number, assignedTo:string|null, ownerGap:boolean} }}
 */
export function unitOccupancyDebts(fee, occupancies, payments, months) {
  fee = Number(fee) || 0
  const occ = (occupancies || []).map((o) => ({ ...o, expected: 0, received: 0 }))
  // sort by move-in so "the one before" is well-defined
  occ.sort((a, b) => String(a.move_in_date || '').localeCompare(String(b.move_in_date || '')))
  const last = months[months.length - 1]
  // Dues start when the first family moved in — months before that are not
  // "gap" (the unit simply was not under management yet). A trailing vacancy
  // after the last move-out IS a gap. If any occupancy has no move-in date,
  // treat coverage as open from the period's start.
  const anyNullIn = occ.some((o) => !o.move_in_date)
  const moveIns = occ.map((o) => o.move_in_date).filter(Boolean)
  const earliestIn = anyNullIn || !moveIns.length ? null : moveIns.reduce((a, b) => (a < b ? a : b))

  // Expected (prorated) + which occupancy owns each month.
  const monthOwner = {}
  let gapExpected = 0
  for (const ym of months) {
    const fracs = occ.map((o) => occupiedFraction(ym, o.move_in_date, o.move_out_date))
    const total = fracs.reduce((a, b) => a + b, 0)
    // Never bill a month above one full fee, even if backfilled occupancies
    // overlap: scale their shares down so the month sums to at most the fee.
    const cap = total > 1 ? 1 / total : 1
    let bestI = -1, bestFrac = 0
    fracs.forEach((f, i) => {
      occ[i].expected += fee * f * cap
      if (f > bestFrac) { bestFrac = f; bestI = i }
    })
    monthOwner[ym] = bestFrac > 0 ? bestI : -1
    const inSpan = earliestIn ? occupiedFraction(ym, earliestIn, null) : 1
    gapExpected += fee * Math.max(0, inSpan - Math.min(1, total))
  }

  // Payments/waivers attributed by month.
  let gapReceived = 0
  for (const p of payments || []) {
    if (NOT_MONEY.includes(p.status) && p.status !== 'waived') continue
    const amt = Number(p.amount) || 0
    let i = monthOwner[p.month]
    if (i === undefined) {
      // A month after the period is still money received (credit the current
      // family). A month BEFORE the period is ignored, exactly as the
      // whole-period engine did — it is not vacancy money.
      if (last && p.month > last) i = occ.findIndex((o) => !o.move_out_date)
      else continue
    }
    if (i >= 0) occ[i].received += amt
    else if (p.status !== 'waived') gapReceived += amt
  }

  const perOcc = occ.map((o) => {
    const expected = Math.round(o.expected * 100) / 100
    const received = o.received
    let debt = Math.round((expected - received) * 100) / 100
    if (fee <= 0 || debt < fee * 0.1) debt = 0
    const unpaid_months = debt > 0 ? occupancyBreakdown(fee, o, received, months) : []
    return {
      occupancy_id: o.id, family_last_name: o.family_last_name,
      move_in_date: o.move_in_date, move_out_date: o.move_out_date,
      is_current: !o.move_out_date,
      expected, paid: received, debt, unpaid_months,
      months_overdue: unpaid_months.length,
      full_months: debt > 0 ? Math.max(1, Math.floor(debt / fee)) : 0,
    }
  })

  // Gap NET for the vacancy: dues minus any payments made during it. Positive =
  // owed, negative = a surplus (e.g. a standing order that kept running). Both
  // follow the SAME manual assignment (leaver / incomer / owner), so assigning
  // the whole vacancy nets the chosen party correctly.
  let gapNet = Math.round((gapExpected - gapReceived) * 100) / 100
  if (Math.abs(gapNet) < fee * 0.1) gapNet = 0
  let assignedTo = null, ownerGap = false
  if (gapNet !== 0) {
    const flagged = occ.find((o) => o.gap_debt_owner)
    if (flagged?.gap_debt_owner === 'incomer') assignedTo = flagged.id
    else if (flagged?.gap_debt_owner === 'leaver') {
      const idx = occ.indexOf(flagged)
      assignedTo = idx > 0 ? occ[idx - 1].id : flagged.id
    } else if (flagged?.gap_debt_owner === 'owner') { assignedTo = flagged.id; ownerGap = true }
  }
  return { perOcc, gap: { expected: Math.round(gapExpected * 100) / 100, paid: gapReceived, net: gapNet, assignedTo, ownerGap } }
}

// The escalation ladder: recommended steps by how many days a debt has been
// outstanding. Manual-initiated — the system only says which step is due now.
export const escalationLadder = [
  { key: 'reminder',  label: 'תזכורת',            day: 0 },
  { key: 'reminder2', label: 'תזכורת שנייה',       day: 7 },
  { key: 'warning',   label: 'אזהרה',             day: 14 },
  { key: 'letter',    label: 'מכתב התראה',         day: 30 },
  { key: 'legal',     label: 'העברה לטיפול משפטי',  day: 60 },
]

// The step due now for a debt outstanding `daysOutstanding` days, the next step,
// and the days left until it.
export function escalationStep(daysOutstanding) {
  const d = Number(daysOutstanding) || 0
  let current = escalationLadder[0]
  for (const s of escalationLadder) { if (d >= s.day) current = s; else break }
  const idx = escalationLadder.indexOf(current)
  const next = escalationLadder[idx + 1] || null
  return { current, next, daysToNext: next ? Math.max(0, next.day - d) : null }
}

// Escalation level by number of unpaid months (deterministic)
export function escalationForMonths(months) {
  if (months >= 6) return 'legal_action'
  if (months >= 3) return 'legal_warning'
  if (months >= 2) return 'warning'
  if (months >= 1) return 'reminder'
  return 'none'
}

/**
 * Bring a building's collection cases in line with its payments: open or
 * update a case for every unit that owes, close the open case of every unit
 * that does not. Reads fresh rows, so it is safe to call right after a match.
 * Sends nothing to anyone.
 */
export async function syncCollectionCases(building) {
  if (!building?.id) return { opened: 0, closed: 0, updated: 0 }
  const [u, p, c] = await Promise.all([
    supabase.from('units').select('id,number,rooms,area,monthly_fee,board_member,custom_fields').eq('building_id', building.id),
    supabase.from('payments').select('unit_id,month,amount,status').eq('building_id', building.id),
    supabase.from('collection_cases').select('id,unit_id,occupancy_id,status').eq('building_id', building.id).neq('status', 'closed'),
  ])
  const err = u.error || p.error || c.error
  if (err) throw err
  const units = u.data || []
  const { data: residents, error: rErr } = await supabase.from('unit_residents')
    .select('unit_id,last_name,email,phone,is_primary,archived,occupancy_id')
    .in('unit_id', units.map(x => x.id))
  if (rErr) throw rErr
  const { data: occRows, error: oErr } = await supabase.from('occupancies')
    .select('id,unit_id,family_last_name,move_in_date,move_out_date,gap_debt_owner')
    .eq('building_id', building.id)
  if (oErr) throw oErr

  // The charged period is what the bank feed covers. Payment records cannot
  // set it: one filed under an earlier year or a month ahead would stretch
  // the period and put every unit in debt. Without a feed, fall back to them.
  const feedMonth = async (ascending) => {
    const { data, error } = await supabase.from('bank_transactions').select('month')
      .eq('building_id', building.id).gt('credit', 0).not('month', 'is', null)
      .order('month', { ascending }).limit(1)
    if (error) throw error
    return data?.[0]?.month || null
  }
  const [feedFirst, feedLast] = await Promise.all([feedMonth(true), feedMonth(false)])
  let open = null
  if (feedLast) {
    const [up, monthly] = await Promise.all([
      supabase.from('bank_uploads').select('to_date').eq('building_id', building.id)
        .gte('to_date', `${feedLast}-01`).order('to_date', { ascending: false }).limit(1),
      supabase.from('bank_transactions').select('id').eq('building_id', building.id)
        .eq('month', feedLast).like('source', 'drive:%').limit(1),
    ])
    if (up.error || monthly.error) throw up.error || monthly.error
    open = openFeedMonth(feedLast, up.data?.[0]?.to_date, monthly.data?.length > 0)
  }
  const months = feedFirst && feedLast
    ? feedPeriod(feedFirst, feedLast).filter((m) => m !== open)
    : chargedMonths(p.data)
  const payByUnit = {}
  for (const row of p.data || []) (payByUnit[row.unit_id] ||= []).push(row)
  const occByUnit = {}
  for (const o of occRows || []) (occByUnit[o.unit_id] ||= []).push(o)
  // Contact per occupancy: its primary resident (or any), with a unit-level fallback.
  const contactByOcc = {}, contactByUnit = {}
  for (const r of residents || []) {
    if (r.archived && r.occupancy_id == null) continue
    if (r.occupancy_id) {
      if (r.is_primary || !contactByOcc[r.occupancy_id]) contactByOcc[r.occupancy_id] = r
    }
    if (!r.archived && (r.is_primary || !contactByUnit[r.unit_id])) contactByUnit[r.unit_id] = r
  }
  // Existing non-closed cases, keyed by occupancy; legacy ones (no occupancy) by unit.
  const caseByOcc = {}, legacyByUnit = {}
  for (const row of c.data || []) {
    if (row.occupancy_id) caseByOcc[row.occupancy_id] = row
    else legacyByUnit[row.unit_id] = row
  }
  const consumed = new Set()

  let opened = 0, closed = 0, updated = 0
  for (const unit of units) {
    const fee = calcUnitFee(unit, building)
    const occs = occByUnit[unit.id] || []
    // A unit with no occupancy record falls back to a single implicit whole-period one.
    const effectiveOccs = occs.length ? occs : [{ id: null, family_last_name: null, move_in_date: null, move_out_date: null }]
    const { perOcc, gap } = unitOccupancyDebts(
      fee, effectiveOccs, withoutOpenMonth(payByUnit[unit.id], open, fee), months,
    )
    const currentId = (perOcc.find((o) => o.is_current) || perOcc[perOcc.length - 1])?.occupancy_id

    for (const o of perOcc) {
      const assignedGap = gap.net !== 0 && gap.assignedTo === o.occupancy_id ? gap.net : 0
      const unassignedGapHere = gap.net !== 0 && !gap.assignedTo && o.occupancy_id === currentId ? gap.net : 0
      const total = Math.max(0, Math.round((o.debt + assignedGap) * 100) / 100)
      const r = (o.occupancy_id && contactByOcc[o.occupancy_id]) || contactByUnit[unit.id]
      const existing = (o.occupancy_id && caseByOcc[o.occupancy_id]) ||
        (o.is_current ? legacyByUnit[unit.id] : null)
      if (existing) consumed.add(existing.id)

      if (total > 0 || unassignedGapHere !== 0) {
        const payload = {
          building_id: building.id, unit_id: unit.id, occupancy_id: o.occupancy_id,
          unit_number: unit.number ?? null,
          resident_name: (o.family_last_name || r?.last_name || '').trim() || null,
          resident_email: r?.email || null,
          resident_phone: r?.phone || null,
          total_debt: total, months_overdue: o.months_overdue,
          unpaid_months: o.unpaid_months,
          gap_debt: (assignedGap || unassignedGapHere) || null,
          escalation_level: escalationForMonths(o.full_months), status: 'open',
        }
        if (existing) {
          const { error } = await supabase.from('collection_cases').update(payload).eq('id', existing.id)
          if (error) throw error
          updated++
        } else {
          const { error } = await supabase.from('collection_cases').insert(payload)
          if (error) throw error
          opened++
        }
      }
    }
  }

  // Close any previously-open case we did not refresh (debt cleared, or occupancy gone).
  for (const row of c.data || []) {
    if (consumed.has(row.id)) continue
    const { error } = await supabase.from('collection_cases')
      .update({ total_debt: 0, months_overdue: 0, unpaid_months: [], gap_debt: null, status: 'closed', auto_closed: true })
      .eq('id', row.id)
    if (error) throw error
    closed++
  }
  return { opened, closed, updated }
}
