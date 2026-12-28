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
    supabase.from('collection_cases').select('id,unit_id,status').eq('building_id', building.id).neq('status', 'closed'),
  ])
  const err = u.error || p.error || c.error
  if (err) throw err
  const units = u.data || []
  const { data: residents, error: rErr } = await supabase.from('unit_residents')
    .select('unit_id,last_name,email,phone,is_primary,archived')
    .in('unit_id', units.map(x => x.id))
  if (rErr) throw rErr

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
  const primary = {}
  for (const r of residents || []) {
    if (r.archived) continue
    if (r.is_primary || !primary[r.unit_id]) primary[r.unit_id] = r
  }
  const openCase = {}
  for (const row of c.data || []) openCase[row.unit_id] = row

  let opened = 0, closed = 0, updated = 0
  for (const unit of units) {
    const fee = calcUnitFee(unit, building)
    const d = unitDebt(fee, withoutOpenMonth(payByUnit[unit.id], open, fee), months)
    const existing = openCase[unit.id]
    if (d.debt > 0) {
      const r = primary[unit.id]
      const payload = {
        building_id: building.id, unit_id: unit.id,
        unit_number: unit.number ?? null,
        // Family name only — a debt is the household's, and cases are printed and exported.
        resident_name: (r?.last_name || '').trim() || null,
        resident_email: r?.email || null,
        resident_phone: r?.phone || null,
        total_debt: d.debt, months_overdue: d.months_overdue,
        unpaid_months: d.unpaid_months,
        escalation_level: escalationForMonths(d.full_months), status: 'open',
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
    } else if (existing) {
      const { error } = await supabase.from('collection_cases')
        .update({ total_debt: 0, months_overdue: 0, unpaid_months: [], status: 'closed', auto_closed: true })
        .eq('id', existing.id)
      if (error) throw error
      closed++
    }
  }
  return { opened, closed, updated }
}
