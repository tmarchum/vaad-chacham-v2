import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { Capacitor } from '@capacitor/core'
import { Browser } from '@capacitor/browser'
import { App } from '@capacitor/app'
import { supabase } from '@/lib/supabase'
import { registerPush } from '@/lib/push'
import { clearListCache } from '@/lib/listCache'

// Deep link the OAuth redirect comes back to inside the native app.
const NATIVE_REDIRECT = 'vaadplus://auth-callback'

const AuthContext = createContext(null)

// localStorage key per user: remembers that onboarding was completed
const ONBOARDING_KEY = (uid) => `vc_onboarding_done_${uid}`

// The last profile seen on this device. On the next visit the app opens on it
// at once and re-reads the real one in the background, instead of holding the
// whole screen on a database round trip. Access is still enforced by RLS on
// every read, so a stale copy can only mislabel the menu for a moment.
const PROFILE_CACHE = 'vc_profile_cache'
export const BUILDINGS_CACHE = 'vc_buildings_cache'
function readProfileCache(uid) {
  try {
    const c = JSON.parse(localStorage.getItem(PROFILE_CACHE) || 'null')
    return c?.id === uid ? c.profile : null
  } catch { return null }
}
function writeProfileCache(uid, profile) {
  try { localStorage.setItem(PROFILE_CACHE, JSON.stringify({ id: uid, profile })) } catch { /* full or blocked */ }
}
function clearCaches() {
  clearListCache()
  try { localStorage.removeItem(PROFILE_CACHE); localStorage.removeItem(BUILDINGS_CACHE) } catch { /* */ }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [onboardingChecked, setOnboardingChecked] = useState(false)

  // getSession() and onAuthStateChange both fire on boot (INITIAL_SESSION, and
  // again on a token refresh), so fetchProfile used to run three times with the
  // same id — three identical round trips that the whole app blocks on before
  // any page data starts loading. inFlight coalesces them; loadedFor lets a
  // later event skip the fetch entirely when the user has not changed.
  const inFlight = useRef(new Map())
  const loadedFor = useRef(null)

  const loadProfile = useCallback(async (userId, userEmail) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()

    // A failed read (network, timeout) must not replace a good saved profile
    // with nothing — that would drop a known user into the onboarding wizard.
    if (error && !data) {
      const saved = readProfileCache(userId)
      if (saved) { setProfile(saved); setOnboardingChecked(true); return }
    }

    let resolved = data

    // Skip auto-match for admins/committee or already-linked users
    const isPrivileged = data?.role === 'admin' || data?.role === 'committee'
    const alreadyLinked = !!data?.unit_id
    // Only trust the "done" flag when unit_id is actually persisted in the DB.
    // If the flag exists but unit_id is null (e.g. a previous attempt that failed
    // before profiles had the unit_id column), retry the auto-match.
    const doneBefore = !!localStorage.getItem(ONBOARDING_KEY(userId)) && !!data?.unit_id

    if (!isPrivileged && !alreadyLinked && !doneBefore && userEmail) {
      // Auto-link + auto-VERIFY only when the email matches a vaad-created
      // resident record (admin already vouched for them). Runs server-side
      // (SECURITY DEFINER) so it can set is_verified. Self-onboarded residents
      // with no matching record stay unverified → pending admin approval.
      const { data: matched } = await supabase.rpc('claim_verified_unit')
      if (matched) {
        const { data: refetched } = await supabase
          .from('profiles').select('*').eq('id', userId).single()
        resolved = refetched ?? resolved
        localStorage.setItem(ONBOARDING_KEY(userId), 'auto')
      }
    }

    setProfile(resolved)
    setOnboardingChecked(true)
    loadedFor.current = userId
    if (resolved) writeProfileCache(userId, resolved)
  }, [])

  const fetchProfile = useCallback(async (userId, userEmail) => {
    if (!userId) {
      setProfile(null); setOnboardingChecked(false)
      loadedFor.current = null; inFlight.current.clear()
      clearCaches()
      return
    }
    const pending = inFlight.current.get(userId)
    if (pending) return pending
    const run = loadProfile(userId, userEmail).finally(() => inFlight.current.delete(userId))
    inFlight.current.set(userId, run)
    return run
  }, [loadProfile])

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      const u = session?.user ?? null
      setUser(u)
      const cached = u?.id ? readProfileCache(u.id) : null
      if (cached) {
        setProfile(cached); setOnboardingChecked(true); setLoading(false)
      }
      fetchProfile(u?.id, u?.email).finally(() => setLoading(false))
      if (u?.id) registerPush(u.id)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const u = session?.user ?? null
      setUser(u)
      // A token refresh re-fires this with the same user. The profile has not
      // changed, so re-reading it only delays every page behind another round
      // trip. USER_UPDATED is the one event that really did change it.
      if (u?.id && loadedFor.current === u.id && event !== 'USER_UPDATED') return
      fetchProfile(u?.id, u?.email)
      if (u?.id) registerPush(u.id)
    })

    return () => subscription.unsubscribe()
  }, [fetchProfile])

  // Native app only: when Google OAuth redirects back to the app via the
  // vaadplus:// deep link, complete the PKCE exchange and close the browser.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let handle
    App.addListener('appUrlOpen', async ({ url }) => {
      if (!url || !url.includes('code=')) return
      const code = (() => {
        try { return new URL(url).searchParams.get('code') } catch { return null }
      })() || url.match(/[?&]code=([^&]+)/)?.[1]
      if (!code) return
      try {
        await supabase.auth.exchangeCodeForSession(code)
      } catch (e) {
        console.error('exchangeCodeForSession error', e)
      }
      try { await Browser.close() } catch { /* may already be closed */ }
    }).then(h => { handle = h })
    return () => { handle?.remove?.() }
  }, [])

  const signInWithGoogle = useCallback(async () => {
    const native = Capacitor.isNativePlatform()
    const { data } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: native ? NATIVE_REDIRECT : window.location.origin,
        // In the app, open the OAuth page ourselves (in an in-app browser tab)
        // so the vaadplus:// redirect lands back in the app.
        skipBrowserRedirect: native,
      },
    })
    if (native && data?.url) {
      await Browser.open({ url: data.url })
    }
  }, [])

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut()
    } catch (e) {
      console.error('signOut error', e)
    }
    setUser(null)
    setProfile(null)
    clearCaches()
    // Hard-redirect to the login screen so the Google sign-in button is always
    // reachable after logout, regardless of re-render timing.
    window.location.assign('/login')
  }, [])

  const isAdmin = profile?.role === 'admin'
  const isCommittee = profile?.role === 'admin' || profile?.role === 'committee'
  const isResident = !!profile

  // True when a non-admin user is logged in but has not yet been linked to a unit
  const needsOnboarding = !loading && !!user && onboardingChecked &&
    !isCommittee && !profile?.unit_id

  const updateProfile = useCallback(async (updates) => {
    if (!user) return
    const { data } = await supabase
      .from('profiles')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', user.id)
      .select()
      .single()
    setProfile(data)
    return data
  }, [user])

  // Called by ResidentOnboarding after successful unit selection
  // Joining is only possible inside the building a join link belongs to; the
  // server checks the apartment against the link and leaves the request
  // waiting for the committee.
  const completeOnboarding = useCallback(async (joinCode, unitId) => {
    if (!user) return
    const { error } = await supabase.rpc('join_with_link', { p_code: joinCode, p_unit: unitId })
    if (error) throw error
    localStorage.setItem(ONBOARDING_KEY(user.id), 'manual')
    await fetchProfile(user.id, user.email)
  }, [user, fetchProfile])

  return (
    <AuthContext.Provider value={{
      user, profile, loading,
      isAdmin, isCommittee, isResident, needsOnboarding,
      signInWithGoogle, signOut, updateProfile, completeOnboarding,
      refetchProfile: () => fetchProfile(user?.id, user?.email)
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
