// What a WhatsApp template must look like for Meta. One set of rules for the
// two functions that submit templates: whatsapp (admin, from the app) and
// template-submit.

// Template parameters may not contain newlines/tabs or 4+ consecutive spaces.
export const cleanParam = (v) =>
  String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 1000) || '-'

/**
 * Meta's template review rejects some bodies outright, before a human reads
 * them, and the Graph error says nothing useful about why. Catch those here so
 * a sync never spends a submission on a template that cannot pass.
 *
 * Reasons are Hebrew because they are shown to the admin as-is.
 */
export function templateProblems(t) {
  const out = []
  const body = String(t.body || '')
  const vars = Array.isArray(t.variables) ? t.variables : []
  const ex = Array.isArray(t.example) ? t.example : []

  // meta_name is what Meta registers, not key — the WABA is shared with אות.
  if (!/^[a-z0-9_]{1,512}$/.test(t.meta_name || '')) out.push('שם התבנית חייב להיות אותיות קטנות באנגלית, ספרות וקו תחתון')
  if (!['AUTHENTICATION', 'MARKETING', 'UTILITY'].includes(t.category)) out.push(`קטגוריה לא חוקית: ${t.category}`)
  if (!body.trim()) out.push('גוף ההודעה ריק')
  if (body.length > 1024) out.push(`גוף ההודעה ${body.length} תווים, המקסימום 1024`)

  const nums = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]))
  const uniq = [...new Set(nums)].sort((a, b) => a - b)
  if (uniq.length && uniq.some((n, i) => n !== i + 1)) out.push(`רצף המשתנים חייב להתחיל ב-1 וללא דילוגים (כרגע: ${uniq.join(',')})`)
  if (/\}\}\s*\{\{/.test(body)) out.push('שני משתנים צמודים — חייב להיות טקסט ביניהם')
  if (/^\s*\{\{/.test(body)) out.push('ההודעה לא יכולה להתחיל במשתנה')
  if (/\}\}\s*$/.test(body)) out.push('ההודעה לא יכולה להסתיים במשתנה')

  if (vars.length !== uniq.length) out.push(`${uniq.length} משתנים בגוף ההודעה אך ${vars.length} שמות משתנים`)
  if (ex.length !== uniq.length) out.push(`${uniq.length} משתנים בגוף ההודעה אך ${ex.length} דוגמאות`)
  ex.forEach((v, i) => {
    const s = String(v ?? '')
    if (!s.trim()) out.push(`דוגמה ריקה למשתנה {{${i + 1}}}`)
    else if (/[\n\r\t]/.test(s)) out.push(`דוגמה למשתנה {{${i + 1}}} מכילה שורה חדשה או טאב`)
  })
  return out
}

/** Quick-reply buttons that belong to a template, in the order jobs.ts fills them. */
export const TEMPLATE_BUTTONS = {
  committee_issue_decision: ['ועד1 תטפל', 'הוועד יטפל'],
  committee_issue_reminder: ['טופל', 'עדיין בטיפול'],
  committee_booking_request: ['אישור', 'דחייה'],
}

/** The components Meta reviews: the body with its examples, and the buttons. */
export function templateComponents(t) {
  const ex = Array.isArray(t.example) ? t.example : []
  const body = { type: 'BODY', text: t.body }
  if (ex.length) body.example = { body_text: [ex.map(cleanParam)] }
  const buttons = TEMPLATE_BUTTONS[t.key]
  return buttons ? [body, { type: 'BUTTONS', buttons: buttons.map((text) => ({ type: 'QUICK_REPLY', text })) }] : [body]
}
