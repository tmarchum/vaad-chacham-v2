import { describe, it, expect } from 'vitest'
import { issueContact, pickReporter } from '../../supabase/functions/_shared/issueContact.js'

const db = {
  issues: [{ id: 'a', unit_id: 'u', reported_by: 'U2', assigned_to: 'm' }, { id: 'b', unit_id: null, assigned_to: 'm' }, { id: 'c', unit_id: 'empty', assigned_to: 'm' }, { id: 'd', unit_id: null }],
  units: [{ id: 'u', number: '50' }, { id: 'empty', number: '51' }],
  unit_residents: [
    { id: '1', unit_id: 'u', last_name: 'כהן', phone: '050-0000001', is_primary: true, archived: false, user_id: 'U1' },
    { id: '2', unit_id: 'u', last_name: 'יהושע', phone: '050-0000002', is_primary: false, archived: false, user_id: 'U2' },
    { id: '3', unit_id: 'empty', last_name: 'לוי', phone: '', is_primary: true, archived: false },
    { id: 'm', unit_id: 'z', last_name: 'מרחום', phone: '050-0000029' }],
}
const svc = { from: (t) => { let rows = db[t]; const o = { select: () => o, eq: (k, v) => { rows = rows.filter((r) => r[k] === v); return o }, maybeSingle: async () => ({ data: rows[0] || null }), then: (f) => Promise.resolve({ data: rows }).then(f) }; return o } }

describe('issueContact', () => {
  it('is the resident who opened the issue', async () => {
    expect(await issueContact(svc, 'a')).toBe('משפחת יהושע, דירה 50, 050-0000002')
  })
  it('falls back to the member in charge, then to the committee', async () => {
    expect(await issueContact(svc, 'b')).toBe('משפחת מרחום, 050-0000029')
    expect(await issueContact(svc, 'c')).toBe('משפחת מרחום, 050-0000029')
    expect(await issueContact(svc, 'd')).toBe('ועד הבית')
  })
  it('takes the primary resident when the opener is unknown, never someone who left', () => {
    const rs = db.unit_residents.slice(0, 2)
    expect(pickReporter(rs, 'nobody').last_name).toBe('כהן')
    expect(pickReporter([{ ...rs[0], archived: true }], 'U1')).toBe(null)
  })
})
