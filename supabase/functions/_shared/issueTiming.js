// When the committee is reminded about an issue. Two urgencies only (regular /
// urgent), and no reminder at night or on Shabbat except about an urgent issue
// nobody decided on: its first reminder goes out at any hour.
import { isUrgent } from './handling.js'

const MIN = 60000, DAY = 24 * 60 * MIN

export const URGENT_FIRST_MIN = 60      // urgent, undecided: first reminder, then daily
export const REGULAR_FIRST_DAYS = 2     // regular, undecided
export const REGULAR_AGAIN_DAYS = 7
export const OPEN_REMIND_DAYS = { urgent: 3, regular: 7 }   // taken, still open

const ms = (v) => (v ? new Date(v).getTime() : 0)

/** Hour and weekday (0 = Sunday) in Israel. */
function ilClock(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem', hour: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]))
  return { hour: Number(p.hour), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }
}

/** 8:00–20:00, any day. */
export function isDaytime(now = new Date()) {
  const { hour } = ilClock(now)
  return hour >= 8 && hour < 20
}

/** 8:00–20:00, not from Friday 13:00 through Shabbat. */
export function isReminderTime(now = new Date()) {
  const { hour, dow } = ilClock(now)
  return hour >= 8 && hour < 20 && dow !== 6 && !(dow === 5 && hour >= 13)
}

/** Is a reminder due on an issue nobody decided on? (urgent_reminded_at = the last one) */
export function decisionReminderDue(iss, now = new Date()) {
  const t = now.getTime(), last = ms(iss.urgent_reminded_at), age = t - ms(iss.created_at)
  if (isUrgent(iss.priority)) return last ? t - last >= DAY && isDaytime(now) : age >= URGENT_FIRST_MIN * MIN
  return isReminderTime(now) && (last ? t - last >= REGULAR_AGAIN_DAYS * DAY : age >= REGULAR_FIRST_DAYS * DAY)
}

/** Is "handled?" due on an issue the committee took, or passed on, that is still open? */
export function openReminderDue(iss, now = new Date()) {
  const since = Math.max(ms(iss.handled_at), ms(iss.committee_reminded_at))
  if (!since || !isReminderTime(now)) return false
  return now.getTime() - since >= OPEN_REMIND_DAYS[isUrgent(iss.priority) ? 'urgent' : 'regular'] * DAY
}
