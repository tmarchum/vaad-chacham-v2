// Who has an open issue right now. One rule for the app and for WhatsApp.

const get = (iss, snake, camel) => iss?.[snake] ?? iss?.[camel]
const ms = (v) => (v ? new Date(v).getTime() : 0)

/**
 * The management company closed the fault on its side: a handling date, or the
 * last of its three states. It does NOT mean the work was done — they also
 * close what they refuse ("not our responsibility"). Only the committee
 * closes the issue here.
 */
export function mgmtClosed(iss) {
  const st = get(iss, 'mgmt_status', 'mgmtStatus')
  return !!get(iss, 'mgmt_resolved_at', 'mgmtResolvedAt') || (st !== null && st !== undefined && Number(st) === 2)
}

/**
 * 'contractor'   the committee passed it to one of the building's own contractors
 * 'management'   it is with the management company
 * 'mgmt_closed'  they closed it on their side; the committee decides what now
 * null           none of these
 * Whoever received it last has it.
 */
export function issueHolder(iss) {
  const forwarded = ms(get(iss, 'mgmt_forwarded_at', 'mgmtForwardedAt'))
  const atContractor = iss?.handler === 'committee' && get(iss, 'handler_kind', 'handlerKind') === 'contractor'
    && iss.stage === 'sent_to_vendor' && !!get(iss, 'vendor_name', 'vendorName')
  if (atContractor && ms(get(iss, 'handled_at', 'handledAt')) >= forwarded) return 'contractor'
  if (!forwarded) return null
  return mgmtClosed(iss) ? 'mgmt_closed' : 'management'
}

/** The same in words, for the committee. Null when the ordinary status says it all. */
export function holderLabel(iss) {
  const holder = issueHolder(iss)
  if (holder === 'contractor') return `אצל ${get(iss, 'vendor_name', 'vendorName')}`
  if (holder === 'management') return 'בטיפול חברת הניהול'
  if (holder === 'mgmt_closed') return 'חברת הניהול סגרה אצלה · לבדיקת הוועד'
  return null
}
