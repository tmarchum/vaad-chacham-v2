// The room's slots, as the booking screens offer them.
const SLOT = { morning: 'בוקר (08:00–14:00)', evening: 'ערב (16:00–23:00)', full_day: 'שבת מלאה', motzash: 'מוצ"ש (19:00–23:00)' }

/** "יום חמישי 24.12, ערב (16:00–23:00)" */
export function bookingWhen(bk) {
  const [y, m, d] = String(bk.booking_date).slice(0, 10).split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('he-IL', { weekday: 'long', timeZone: 'UTC' })
  return `${day} ${d}.${m}, ${SLOT[bk.slot] || bk.slot}`
}

/**
 * A booking of the same room and day that holds this slot. A full day takes
 * morning and evening; מוצ"ש stands apart and collides only with itself.
 */
export function bookingClash(sameDay, slot, ownId) {
  return sameDay.find((b) => b.id !== ownId
    && (b.slot === slot || (slot !== 'motzash' && b.slot !== 'motzash' && (slot === 'full_day' || b.slot === 'full_day')))) || null
}
