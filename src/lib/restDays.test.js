import { describe, it, expect } from 'vitest'
import { isRestTime, isHeld, isFirstOpenDay, hebrewDate } from '../../supabase/functions/_shared/restDays.js'
import { decisionReminderDue, isReminderTime } from '../../supabase/functions/_shared/issueTiming.js'

// 08:00 UTC = 10:00 in winter, 11:00 in summer (Israel).
const morning = (d) => new Date(`${d}T08:00:00Z`)
const afternoon = (d) => new Date(`${d}T12:00:00Z`)

describe('holidays in Israel, 2027', () => {
  it('rests on every holiday', () => {
    // Pesach I/VII, Shavuot, Rosh Hashana x2, Yom Kippur, Sukkot, Simchat Tora
    for (const d of ['2027-04-22', '2027-04-28', '2027-06-11', '2027-10-02', '2027-10-03', '2027-10-11', '2027-10-16', '2027-10-23']) {
      expect([d, hebrewDate(morning(d)), isRestTime(morning(d))]).toEqual([d, hebrewDate(morning(d)), true])
    }
  })
  it('and from 13:00 on the eve', () => {
    for (const d of ['2027-04-21', '2027-04-27', '2027-06-10', '2027-10-10']) {
      expect(isRestTime(morning(d))).toBe(false)
      expect(isRestTime(afternoon(d))).toBe(true)
      expect(isReminderTime(afternoon(d))).toBe(false)
    }
  })
  it('works on chol hamoed and ordinary days', () => {
    for (const d of ['2027-04-25', '2027-10-18', '2026-12-16']) expect(isRestTime(morning(d))).toBe(false)
  })
})

describe('urgent issue on a holiday', () => {
  const now = morning('2027-10-11')
  it('only the first reminder goes out', () => {
    expect(decisionReminderDue({ priority: 'high', created_at: '2027-10-11T06:00:00Z' }, now)).toBe(true)
    expect(decisionReminderDue({ priority: 'high', created_at: '2027-10-08T06:00:00Z', urgent_reminded_at: '2027-10-09T20:00:00Z' }, now)).toBe(false)
  })
})

describe('weekly and monthly sends', () => {
  it('move to the first open day, once', () => {
    // 1 October 2027 is a Friday; 1 May 2027 is Shabbat.
    expect(isFirstOpenDay(0, morning('2027-05-01'))).toBe(false)
    expect(isFirstOpenDay(1, morning('2027-05-02'))).toBe(true)
    expect(isFirstOpenDay(2, morning('2027-05-03'))).toBe(false)
    // Sunday 3 October 2027 is Rosh Hashana II.
    expect(isFirstOpenDay(0, morning('2027-10-03'))).toBe(false)
    expect(isFirstOpenDay(1, morning('2027-10-04'))).toBe(true)
    expect(isFirstOpenDay(0, morning('2027-10-17'))).toBe(true)
    expect(isFirstOpenDay(1, morning('2027-10-18'))).toBe(false)
  })
})

describe('what waited over the holiday', () => {
  it('goes out at 8:00, not at midnight', () => {
    // Yom Kippur 2027 ends Monday night; Tuesday 00:30 and 07:30 are held, 08:10 is not.
    expect(isHeld(new Date('2027-10-11T21:30:00Z'))).toBe(true)
    expect(isHeld(new Date('2027-10-12T04:30:00Z'))).toBe(true)
    expect(isHeld(new Date('2027-10-12T05:10:00Z'))).toBe(false)
    // An ordinary night holds nothing.
    expect(isHeld(new Date('2027-10-12T22:30:00Z'))).toBe(false)
  })
})
