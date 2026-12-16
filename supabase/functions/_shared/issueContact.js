// Who a building's own contractor calls about an issue: the resident who opened
// it, since they know where it is and what they saw. Family name, flat, phone.
// Opened without a flat, or no phone on file: the member in charge, then the committee.

const digits = (p) => String(p || '').replace(/\D/g, '')

/** The person in the reporting flat who opened it; else its primary resident. Only someone with a phone. */
export function pickReporter(residents, reportedBy) {
  const list = (residents || []).filter((r) => !r.archived && digits(r.phone).length >= 9)
  return (reportedBy && list.find((r) => r.user_id === reportedBy)) || list.find((r) => r.is_primary) || list[0] || null
}

const line = (r, flat) => [r.last_name ? `משפחת ${r.last_name}` : flat ? '' : 'ועד הבית', flat ? `דירה ${flat}` : '', r.phone].filter(Boolean).join(', ')

export async function issueContact(svc, issueId) {
  const { data: i } = await svc.from('issues').select('unit_id, reported_by, assigned_to').eq('id', issueId).maybeSingle()
  if (i?.unit_id) {
    const { data: rs } = await svc.from('unit_residents').select('last_name, phone, is_primary, archived, user_id').eq('unit_id', i.unit_id)
    const r = pickReporter(rs, i.reported_by)
    if (r) {
      const { data: u } = await svc.from('units').select('number').eq('id', i.unit_id).maybeSingle()
      return line(r, u?.number)
    }
  }
  if (i?.assigned_to) {
    const { data: m } = await svc.from('unit_residents').select('last_name, phone').eq('id', i.assigned_to).maybeSingle()
    if (m) return line(m)
  }
  return 'ועד הבית'
}
