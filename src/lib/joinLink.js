// A building's own link: app.vaad1.co.il/b/<code>. The code is kept through
// the Google sign-in round trip, so the person lands in the right building.
const KEY = 'vaad1.joinCode'
const APP_ORIGIN = 'https://app.vaad1.co.il'

// Accepts the bare code or the whole link, as pasted from a message.
export function parseJoinCode(text) {
  const s = String(text || '').trim()
  const m = s.match(/\/b\/([a-z0-9]{6,32})/i) || s.match(/^([a-z0-9]{6,32})$/i)
  return m ? m[1].toLowerCase() : null
}

export function saveJoinCode(code) {
  try { if (code) localStorage.setItem(KEY, code) } catch { /* private mode: the link is simply opened again */ }
}

export function readJoinCode() {
  try { return localStorage.getItem(KEY) || null } catch { return null }
}

export function clearJoinCode() {
  try { localStorage.removeItem(KEY) } catch { /* nothing to clear */ }
}

export const joinUrl = (code) => `${APP_ORIGIN}/b/${code}`
