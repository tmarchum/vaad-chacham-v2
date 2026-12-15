// Shabbat and the holidays on which work is forbidden, as kept in Israel (one
// day, two for Rosh Hashana). Nothing scheduled is sent from 13:00 on the eve
// until the day is over. Chol hamoed, Purim, Hanukkah and national days are
// ordinary days here.
const HOLIDAYS = { Tishri: [1, 2, 10, 15, 22], Nisan: [15, 21], Sivan: [6] }
const EVE_HOUR = 13
const DAY = 24 * 3600 * 1000

const hebrew = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'long' })
const israel = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hour: '2-digit', weekday: 'short', day: 'numeric', hourCycle: 'h23' })
const parts = (f, now) => Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]))

/** Hour, weekday (0 = Sunday) and day of the month in Israel. */
export function ilClock(now = new Date()) {
  const p = parts(israel, now)
  return { hour: Number(p.hour), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), day: Number(p.day) }
}

/** "6 Tevet" — the Hebrew date of the daytime. */
export function hebrewDate(now = new Date()) {
  const p = parts(hebrew, now)
  return `${p.day} ${p.month}`
}

function restDate(now) {
  if (ilClock(now).dow === 6) return true
  const [day, month] = hebrewDate(now).split(' ')
  return !!HOLIDAYS[month]?.includes(Number(day))
}

/** Is it Shabbat or a holiday now, or the afternoon before one? */
export function isRestTime(now = new Date()) {
  return restDate(now) || (ilClock(now).hour >= EVE_HOUR && restDate(new Date(now.getTime() + DAY)))
}

/** Rest time, and the night after it: what waited goes out at 8:00, not at midnight. */
export function isHeld(now = new Date()) {
  return isRestTime(now) || (ilClock(now).hour < 8 && isRestTime(new Date(now.getTime() - DAY / 3)))
}

/**
 * For a weekly or monthly send whose day may fall on a holiday: the schedule
 * runs several days in a row and only the first open one sends.
 * `daysSince` = how many days passed since the day it was due.
 */
export function isFirstOpenDay(daysSince, now = new Date()) {
  if (isRestTime(now)) return false
  for (let d = 1; d <= daysSince; d++) if (!isRestTime(new Date(now.getTime() - d * DAY))) return false
  return true
}
