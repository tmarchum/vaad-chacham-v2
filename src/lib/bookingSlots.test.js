import { describe, it, expect } from 'vitest'
import { bookingClash, bookingWhen } from '../../supabase/functions/_shared/bookingSlots.js'

describe('room booking slots', () => {
  const b = (id, slot) => ({ id, slot })
  it('clashes the way the calendar does', () => {
    expect(bookingClash([b(1, 'evening')], 'evening', 2)).toBeTruthy()
    expect(bookingClash([b(1, 'evening')], 'evening', 1)).toBeNull()
    expect(bookingClash([b(1, 'evening')], 'morning', 2)).toBeNull()
    expect(bookingClash([b(1, 'full_day')], 'morning', 2)).toBeTruthy()
    expect(bookingClash([b(1, 'morning')], 'full_day', 2)).toBeTruthy()
    expect(bookingClash([b(1, 'full_day')], 'motzash', 2)).toBeNull()
    expect(bookingClash([b(1, 'motzash')], 'full_day', 2)).toBeNull()
  })
  it('says the day in Hebrew', () => {
    expect(bookingWhen({ booking_date: '2026-12-24', slot: 'evening' })).toBe('יום חמישי 24.12, ערב (16:00–23:00)')
  })
})
