import { describe, it, expect } from 'vitest'
import { issueHolder, holderLabel, mgmtClosed } from '../../supabase/functions/_shared/issueHolder.js'

const mgmt = { handler: 'committee', handled_at: '2026-11-26T13:00:00Z', mgmt_forwarded_at: '2026-12-11T11:00:00Z', mgmt_status: 0 }
const vendor = { handler: 'committee', handler_kind: 'contractor', stage: 'sent_to_vendor', vendor_name: 'הדר' }

describe('issueHolder', () => {
  it('is nobody special on an ordinary issue', () => {
    expect(issueHolder({ handler: 'committee', handled_at: '2026-12-01T00:00:00Z' })).toBe(null)
    expect(holderLabel({ handler: null })).toBe(null)
  })
  it('is the management company until it closes its side', () => {
    expect(issueHolder(mgmt)).toBe('management')
    expect(issueHolder({ ...mgmt, mgmt_status: 2 })).toBe('mgmt_closed')
    expect(issueHolder({ ...mgmt, mgmt_resolved_at: '2026-12-13T06:00:00Z' })).toBe('mgmt_closed')
  })
  it('never says the work was done because they closed it', () => {
    expect(holderLabel({ ...mgmt, mgmt_status: 2 })).not.toMatch(/טופל/)
  })
  it('is whoever received it last', () => {
    const passedOn = { ...mgmt, ...vendor, mgmt_status: 2, handled_at: '2026-12-16T10:00:00Z' }
    expect(issueHolder(passedOn)).toBe('contractor')
    expect(holderLabel(passedOn)).toBe('אצל הדר')
    expect(issueHolder({ ...mgmt, ...vendor })).toBe('management')
    expect(issueHolder({ ...vendor, handled_at: '2026-12-16T10:00:00Z' })).toBe('contractor')
  })
  it('reads the app field names too', () => {
    expect(issueHolder({ handler: 'committee', mgmtForwardedAt: '2026-12-11T11:00:00Z', mgmtStatus: 2 })).toBe('mgmt_closed')
    expect(mgmtClosed({ mgmtStatus: 1 })).toBe(false)
  })
})
