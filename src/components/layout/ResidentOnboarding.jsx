import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { Building2, Home, CheckCircle2, Loader2, LogOut, Link2 } from 'lucide-react'
import { BrandLogo } from '@/components/common/BrandLogo'
import { parseJoinCode, readJoinCode, saveJoinCode, clearJoinCode } from '@/lib/joinLink'

/**
 * Shown after Google login when the user's email doesn't match any resident
 * the committee registered.
 *
 * The building comes from the building's own link (/b/<code>): there is no
 * list of buildings to choose from. Step 1 is shown only to someone who
 * arrived without a link, and asks for it. Step 2 — pick your apartment.
 * Confirm → the request waits for the committee.
 */
export function ResidentOnboarding() {
  const { user, completeOnboarding, signOut } = useAuth()

  const [code, setCode]                   = useState(() => readJoinCode())
  const [building, setBuilding]           = useState(null)
  const [units, setUnits]                 = useState([])
  const [selectedUnit, setSelectedUnit]   = useState(null)
  const [loading, setLoading]             = useState(!!readJoinCode())
  const [saving, setSaving]               = useState(false)
  const [error, setError]                 = useState(null)
  const [pasted, setPasted]               = useState('')
  const [attempt, setAttempt]             = useState(0)

  // The link's code → its building and apartments
  useEffect(() => {
    if (!code) return
    let stale = false
    Promise.all([
      supabase.rpc('join_link_building', { p_code: code }),
      supabase.rpc('join_link_units', { p_code: code }),
    ]).then(([b, u]) => {
      if (stale) return
      const found = b.data?.[0]
      if (b.error || u.error) {
        setError('לא הצלחנו לטעון את הבניין. בדקו את החיבור ונסו שוב.')
      } else if (!found) {
        // An old or mistyped link: forget it, ask for the current one
        clearJoinCode()
        setCode(null)
        setError('הקישור הזה כבר לא בתוקף. בקשו מוועד הבית את הקישור העדכני.')
      } else {
        setBuilding(found)
        // number is text — sort numerically (1,2,3,…,10) not lexically (1,10,2,…)
        setUnits((u.data || []).slice().sort((x, y) => (parseInt(x.number, 10) || 0) - (parseInt(y.number, 10) || 0)))
      }
      setLoading(false)
    })
    return () => { stale = true }
  }, [code, attempt])

  const step = code && building ? 2 : 1
  const loadingUnits = loading
  const selectedBuilding = building

  const handlePaste = (ev) => {
    ev.preventDefault()
    const parsed = parseJoinCode(pasted)
    if (!parsed) { setError('זה לא נראה כמו קישור של בניין. הדביקו את הקישור כפי שקיבלתם מהוועד.'); return }
    saveJoinCode(parsed)
    setSelectedUnit(null)
    setError(null)
    setLoading(true)
    setCode(parsed)
    setAttempt((n) => n + 1)
  }

  const handleConfirm = async () => {
    if (!selectedUnit || !code) return
    setSaving(true)
    setError(null)
    try {
      // Links the profile to the chosen apartment, inside the link's building.
      // The unit_residents row (primary resident) is created right after, in
      // the mandatory RequirePrimaryResident step in the portal.
      await completeOnboarding(code, selectedUnit.id)
      clearJoinCode()
    } catch (e) {
      console.error('onboarding error', e)
      setError('אירעה שגיאה. נסו שוב.')
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f172a] relative overflow-hidden" dir="rtl">
      {/* Background glow */}
      <div className="absolute top-1/3 right-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/3 w-80 h-80 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative bg-white rounded-2xl shadow-2xl shadow-black/20 w-full max-w-lg mx-4 overflow-hidden">
        {/* Top accent */}
        <div className="h-1 bg-gradient-to-l from-blue-600 via-blue-500 to-emerald-600" />

        {/* Header */}
        <div className="px-8 pt-8 pb-4">
          <div className="flex items-start justify-between gap-3 mb-1">
            <div className="flex items-center gap-3 min-w-0">
              <BrandLogo className="w-10 h-10 rounded-xl shadow-lg shadow-blue-500/25 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold text-gray-900">ברוכים הבאים ל־ועד1</h1>
                <p className="text-xs text-gray-400">כניסה ראשונה — שייכו את עצמכם לדירתכם</p>
                {user?.email && <p className="text-[11px] text-gray-400 truncate mt-0.5">מחובר כ-{user.email}</p>}
              </div>
            </div>
            <button
              onClick={signOut}
              title="התנתק / החלף חשבון"
              className="flex items-center gap-1 text-xs font-medium text-gray-400 hover:text-red-500 transition-colors shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              התנתק
            </button>
          </div>

          {/* Step indicator */}
          <div className="flex items-center gap-2 mt-5">
            {[1, 2].map((s) => (
              <div key={s} className="flex items-center gap-2">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  s < step ? 'bg-green-500 text-white' :
                  s === step ? 'bg-blue-600 text-white' :
                  'bg-gray-100 text-gray-400'
                }`}>
                  {s < step ? <CheckCircle2 className="h-4 w-4" /> : s}
                </div>
                <span className={`text-xs font-medium ${s === step ? 'text-blue-600' : 'text-gray-400'}`}>
                  {s === 1 ? 'קישור הבניין' : 'בחירת דירה'}
                </span>
                {s < 2 && <div className="w-6 h-px bg-gray-200 mx-1" />}
              </div>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="px-8 pb-8">

          {/* ── Step 1: no link yet ── */}
          {step === 1 && (
            <div className="mt-4">
              {code && loading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-3 rounded-xl bg-blue-50 p-4">
                    <Link2 className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-gray-900">מצטרפים דרך קישור הבניין</p>
                      <p className="text-xs text-gray-500 mt-1">
                        לכל בניין יש קישור משלו. בקשו אותו מוועד הבית, או סרקו את הקוד שבמודעה בלובי.
                      </p>
                    </div>
                  </div>
                  <form onSubmit={handlePaste} className="mt-4 space-y-2">
                    <label htmlFor="join-link" className="text-xs font-medium text-gray-500">קיבלתם קישור? הדביקו אותו כאן</label>
                    <input
                      id="join-link"
                      dir="ltr"
                      value={pasted}
                      onChange={(ev) => setPasted(ev.target.value)}
                      placeholder="app.vaad1.co.il/b/..."
                      className="w-full rounded-xl border-2 border-gray-100 px-4 py-3 text-sm focus:border-blue-400 focus:outline-none"
                    />
                    {error && <p className="text-sm text-red-500">{error}</p>}
                    <button
                      type="submit"
                      disabled={!pasted.trim()}
                      className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition-all disabled:opacity-40"
                    >
                      <Building2 className="h-4 w-4" /> המשך לבניין
                    </button>
                  </form>
                </>
              )}
            </div>
          )}

          {/* ── Step 2: Unit list ── */}
          {step === 2 && (
            <div className="mt-4">
              <div className="flex items-center gap-2 mb-4">
                <span className="text-xs text-blue-600 flex items-center gap-1 font-medium">
                  <Building2 className="h-3.5 w-3.5" />
                  {selectedBuilding?.name}
                </span>
                <span className="text-gray-300">›</span>
                <span className="text-xs text-gray-500">בחרו דירה</span>
              </div>

              {loadingUnits ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
                </div>
              ) : units.length === 0 ? (
                <div className="text-center py-10 text-gray-400 text-sm">
                  לא נמצאו דירות בבניין זה.
                </div>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {units.map((u) => {
                    const num = u.number
                    const isSelected = selectedUnit?.id === u.id
                    return (
                      <button
                        key={u.id}
                        onClick={() => setSelectedUnit(u)}
                        className={`w-full flex items-center gap-4 p-4 rounded-xl border-2 transition-all text-right ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50'
                            : 'border-gray-100 hover:border-blue-300 hover:bg-blue-50/50'
                        }`}
                      >
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-sm font-extrabold transition-all ${
                          isSelected ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-500'
                        }`}>
                          {num}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-gray-900">דירה {num}{u.owner_name ? ` — ${u.owner_name}` : ''}</p>
                          <p className="text-xs text-gray-400">
                            {u.floor ? `קומה ${u.floor} · ` : ''}{u.owner_name ? 'כבר רשומים בה דיירים — אפשר עדיין להצטרף' : 'עוד אין דיירים רשומים'}
                          </p>
                        </div>
                        {isSelected && (
                          <CheckCircle2 className="h-5 w-5 text-blue-500 shrink-0" />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Confirm button */}
              <div className="mt-5 space-y-2">
                {error && <p className="text-sm text-red-500 text-center">{error}</p>}
                <button
                  onClick={handleConfirm}
                  disabled={!selectedUnit || saving}
                  className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-blue-500/20 hover:-translate-y-0.5 hover:shadow-xl"
                >
                  {saving ? (
                    <><Loader2 className="h-4 w-4 animate-spin" /> שומר...</>
                  ) : (
                    <><Home className="h-4 w-4" /> זו הדירה שלי — שליחה לאישור הוועד</>
                  )}
                </button>
                <p className="text-center text-xs text-gray-400">
                  הבקשה נשלחת לוועד הבית לאישור. לא מוצאים את הדירה? פנו לוועד.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
