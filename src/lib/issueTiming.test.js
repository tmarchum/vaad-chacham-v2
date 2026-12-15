import { describe, it, expect } from 'vitest'
import { decisionReminderDue, openReminderDue, isReminderTime } from '../../supabase/functions/_shared/issueTiming.js'

// December: Israel = UTC+2. 2026-12-15 is a Tuesday, 18 Friday, 19 Saturday.
const at = (s) => new Date(s)
const noon = at('2026-12-15T10:00:00Z')
const night = at('2026-12-15T23:00:00Z')
const shabbat = at('2026-12-19T10:00:00Z')

describe('reminder hours', () => {
  it('is quiet at night, on Friday afternoon and on Shabbat', () => {
    expect(isReminderTime(noon)).toBe(true)
    expect(isReminderTime(at('2026-12-15T05:59:00Z'))).toBe(false)
    expect(isReminderTime(at('2026-12-15T06:00:00Z'))).toBe(true)
    expect(isReminderTime(at('2026-12-15T18:00:00Z'))).toBe(false)
    expect(isReminderTime(at('2026-12-18T11:00:00Z'))).toBe(false)
    expect(isReminderTime(shabbat)).toBe(false)
  })
})

describe('an issue nobody decided on', () => {
  it('urgent: after an hour at any hour, then once a day in daytime', () => {
    expect(decisionReminderDue({ priority: 'high', created_at: '2026-12-15T22:30:00Z' }, night)).toBe(false)
    expect(decisionReminderDue({ priority: 'high', created_at: '2026-12-15T21:59:00Z' }, night)).toBe(true)
    const told = { priority: 'urgent', created_at: '2026-12-10T08:00:00Z', urgent_reminded_at: '2026-12-14T09:00:00Z' }
    expect(decisionReminderDue(told, noon)).toBe(true)
    expect(decisionReminderDue(told, night)).toBe(false)
    expect(decisionReminderDue({ ...told, urgent_reminded_at: '2026-12-15T06:00:00Z' }, noon)).toBe(false)
  })

  it('regular: after two days, then weekly, never on Shabbat', () => {
    const i = { priority: 'medium', created_at: '2026-12-13T09:00:00Z' }
    expect(decisionReminderDue(i, noon)).toBe(true)
    expect(decisionReminderDue({ ...i, created_at: '2026-12-14T09:00:00Z' }, noon)).toBe(false)
    expect(decisionReminderDue(i, shabbat)).toBe(false)
    expect(decisionReminderDue({ ...i, urgent_reminded_at: '2026-12-10T09:00:00Z' }, noon)).toBe(false)
  })
})

describe('an issue in treatment', () => {
  it('urgent every three days, regular every week', () => {
    const t = '2026-12-12T09:00:00Z'
    expect(openReminderDue({ priority: 'high', handled_at: t }, noon)).toBe(true)
    expect(openReminderDue({ priority: 'medium', handled_at: t }, noon)).toBe(false)
    expect(openReminderDue({ priority: 'medium', handled_at: '2026-12-08T09:00:00Z' }, noon)).toBe(true)
    expect(openReminderDue({ priority: 'medium', handled_at: '2026-12-01T09:00:00Z', committee_reminded_at: t }, noon)).toBe(false)
    expect(openReminderDue({ priority: 'medium' }, noon)).toBe(false)
  })
})
