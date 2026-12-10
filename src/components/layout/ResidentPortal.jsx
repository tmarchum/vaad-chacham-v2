import { useState, useEffect, useCallback } from 'react'
import ResidentPolls from '@/components/layout/ResidentPolls'
import { TextSizeControl } from '@/components/common/TextSizeControl'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { formatCurrency, formatDate, calcUnitFee, sanitizePhone, isValidPhone } from '@/lib/utils'
import { hebrewMonthLabel, ISSUE_CATEGORIES } from '@/lib/constants'
import { EMERGENCIES } from '@/lib/handling'
import { notifyIssueOpened } from '@/lib/notify'
import { ResidentBooking } from './ResidentBooking'
import { BrandLogo } from '@/components/common/BrandLogo'
import {
  Home, CreditCard, Megaphone, LogOut, Building2,
  CheckCircle2, AlertCircle, Clock, ChevronDown, ChevronUp,
  Wrench, CalendarDays, Users, Plus, X, Send, Loader2,
  UserCog, Mail, Phone, Pencil, Trash2, Ruler, Car, KeyRound,
  Layers, Hash, StickyNote, Check, Star, Download, MapPin,
  ReceiptText, History, ChevronLeft, ShieldCheck, DoorOpen,
} from 'lucide-react'

// Stable public download URL — the Android workflow publishes the APK here.
const ANDROID_APK_URL = 'https://github.com/tmarchum/vaad-chacham-v2/releases/download/android-latest/vaadplus.apk'

const STATUS_MAP = {
  paid:    { label: 'שולם', color: 'text-emerald-600', bg: 'bg-emerald-50', icon: CheckCircle2 },
  partial: { label: 'חלקי', color: 'text-amber-600',   bg: 'bg-amber-50',   icon: Clock },
  pending: { label: 'ממתין', color: 'text-amber-600',  bg: 'bg-amber-50',   icon: Clock },
  overdue: { label: 'באיחור', color: 'text-red-600',   bg: 'bg-red-50',     icon: AlertCircle },
  unpaid:  { label: 'לא שולם', color: 'text-red-600',  bg: 'bg-red-50',     icon: AlertCircle },
}

// Issue lifecycle statuses (issues.status — default 'reported')
// Resident-facing issue status — collapsed to a simple lifecycle
// (התקבלה / בטיפול / הושלם / נסגרה), so a resident never sees the internal
// fine-grained steps. It is close to the committee's own buckets but not
// identical: the committee's "נדחתה" is deliberately not shown here.
const ISSUE_STATUS_MAP = {
  reported:          { label: 'התקבלה', color: 'text-amber-600',   bg: 'bg-amber-50' },
  open:              { label: 'התקבלה', color: 'text-amber-600',   bg: 'bg-amber-50' },
  new:               { label: 'התקבלה', color: 'text-amber-600',   bg: 'bg-amber-50' },
  pending_committee: { label: 'התקבלה', color: 'text-amber-600',   bg: 'bg-amber-50' },
  acknowledged:      { label: 'התקבלה', color: 'text-amber-600',   bg: 'bg-amber-50' },
  approved_for_quotes: { label: 'בטיפול', color: 'text-blue-600',  bg: 'bg-blue-50' },
  quoted:            { label: 'בטיפול',  color: 'text-blue-600',    bg: 'bg-blue-50' },
  approved:          { label: 'בטיפול',  color: 'text-blue-600',    bg: 'bg-blue-50' },
  scheduled:         { label: 'בטיפול',  color: 'text-blue-600',    bg: 'bg-blue-50' },
  in_progress:       { label: 'בטיפול',  color: 'text-blue-600',    bg: 'bg-blue-50' },
  completed:         { label: 'הושלם',   color: 'text-emerald-600', bg: 'bg-emerald-50' },
  awaiting_payment:  { label: 'הושלם',   color: 'text-emerald-600', bg: 'bg-emerald-50' },
  resolved:          { label: 'טופל',    color: 'text-emerald-600', bg: 'bg-emerald-50' },
  closed:            { label: 'סגור',    color: 'text-slate-500',   bg: 'bg-slate-100' },
  // The committee's internal status is 'rejected' — meaning it decided not to
  // take the work on — but the resident is not the one being rejected, and a
  // red "נדחתה" reads as a verdict on them. They are told the same thing the
  // email tells them: it was closed, and the committee can explain why.
  rejected:          { label: 'נסגרה',   color: 'text-slate-500',   bg: 'bg-slate-100' },
  declined:          { label: 'נסגרה',   color: 'text-slate-500',   bg: 'bg-slate-100' },
}


// profileOverride: admin "view as resident" preview — a synthetic profile
// (role resident + a chosen unit) replaces the signed-in profile for data
// loading only; auth/session stay the admin's.
export function ResidentPortal({ profileOverride = null }) {
  const { profile: authProfile, user, signOut, updateProfile } = useAuth()
  const profile = profileOverride || authProfile
  const [unit, setUnit]               = useState(null)
  const [building, setBuilding]       = useState(null)
  const [payments, setPayments]       = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [residents, setResidents]     = useState([])
  const [issues, setIssues]           = useState([])
  const [resources, setResources]     = useState([])
  const [loading, setLoading]         = useState(true)
  const [expandedAnn, setExpandedAnn] = useState(null)

  // Which inline form is open: 'issue' | 'resident' | null
  const [openForm, setOpenForm] = useState(null)

  const unitNumber = unit?.unit_number || unit?.number || '—'
  // A resident is identified by flat + family name. The signup profile holds a
  // login handle, so the family name comes from the flat's resident records.
  const familyName = (() => {
    const active = (residents || []).filter(r => !r.archived)
    const r = active.find(x => x.is_primary) || active.find(x => (x.last_name || '').trim())
    return (r?.last_name || '').trim()
  })()
  const flatLabel = [unitNumber !== '—' ? `דירה ${unitNumber}` : '', familyName].filter(Boolean).join(' — ')

  // ── Data loading ──────────────────────────────────────────────
  const loadUnitScoped = useCallback(async () => {
    if (!profile?.unit_id) return
    const [unitRes, paymentsRes, residentsRes, issuesRes] = await Promise.all([
      supabase.from('units').select('*').eq('id', profile.unit_id).maybeSingle(),
      supabase.from('payments').select('*').eq('unit_id', profile.unit_id)
        .order('month', { ascending: false }).limit(12),
      supabase.from('unit_residents').select('*').eq('unit_id', profile.unit_id)
        .eq('archived', false).order('is_primary', { ascending: false }),
      supabase.from('issues').select('*').eq('unit_id', profile.unit_id)
        .order('created_at', { ascending: false }).limit(10),
    ])
    setUnit(unitRes.data)
    setPayments(paymentsRes.data || [])
    setResidents(residentsRes.data || [])
    setIssues(issuesRes.data || [])
    return unitRes.data
  }, [profile?.unit_id])

  const loadBuildingScoped = useCallback(async (bid) => {
    if (!bid) return
    const [buildingRes, annRes, resourcesRes] = await Promise.all([
      supabase.from('buildings').select('*').eq('id', bid).maybeSingle(),
      supabase.from('announcements').select('*').eq('building_id', bid)
        .order('created_at', { ascending: false }).limit(8),
      supabase.from('booking_resources').select('*').eq('building_id', bid)
        .eq('active', true).order('name'),
    ])
    setBuilding(buildingRes.data)
    setAnnouncements(annRes.data || [])
    setResources(resourcesRes.data || [])
  }, [])

  useEffect(() => {
    if (!profile?.unit_id) { setLoading(false); return }
    let active = true
    ;(async () => {
      const u = await loadUnitScoped()
      if (!active) return
      const bid = u?.building_id || profile.building_id
      await loadBuildingScoped(bid)
      if (active) setLoading(false)
    })()
    return () => { active = false }
  }, [profile?.unit_id, profile?.building_id, loadUnitScoped, loadBuildingScoped])

  const now = new Date()
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const currentPayment = payments.find(p => p.month === currentMonth)

  // ── Greeting + date (same as the admin dashboard) ──
  const WEEKDAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
  const dayOfWeek = WEEKDAYS_HE[now.getDay()]
  const gregDate = `${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}`
  const hour = now.getHours()
  const greeting = hour < 5 ? 'לילה טוב' : hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : hour < 22 ? 'ערב טוב' : 'לילה טוב'
  const [hebrewDate, setHebrewDate] = useState('')
  useEffect(() => {
    let timer
    import('@hebcal/core').then(({ HDate }) => {
      try { setHebrewDate(new HDate().render('he')) } catch (e) { console.warn('Hebrew date error:', e) }
      const msUntilMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now
      timer = setTimeout(() => {
        import('@hebcal/core').then(({ HDate: HDate2 }) => {
          try { setHebrewDate(new HDate2().render('he')) } catch { /* ignore */ }
        })
      }, msUntilMidnight)
    })
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // How much this unit is supposed to pay: individual amount → defined tier → board-member discount
  const expectedFee = calcUnitFee(unit, building)

  // ── Details-confirmation campaign ──
  const [confirming, setConfirming] = useState(false)
  const primaryResident = residents.find(r => r.is_primary) || residents[0] || null
  const contactOk = !!(primaryResident && isValidPhone(primaryResident.phone) && primaryResident.email)
  const gatePhonesCount = Array.isArray(unit?.custom_fields?.parking_gate_phones) ? unit.custom_fields.parking_gate_phones.length : 0
  // For rented units, owner details are mandatory
  const isRented = (unit?.custom_fields?.unit_type || 'owned') === 'rented'
  const ownerObj = unit?.custom_fields?.owner
  const ownerOk = !isRented || !!(ownerObj && ownerObj.first_name && ownerObj.last_name && isValidPhone(ownerObj.phone))
  const canConfirm = contactOk && ownerOk
  const confirmedAt = unit?.details_confirmed_at
  const confirmDetails = async () => {
    if (!canConfirm || !unit) return
    setConfirming(true)
    const { data, error } = await supabase.from('units')
      .update({ details_confirmed_at: new Date().toISOString() }).eq('id', unit.id).select()
    setConfirming(false)
    if (!error && data && data.length) await loadUnitScoped()
  }

  // ── Civic Blue mobile home: derived values ──
  const floorLabel = unit?.floor != null && unit.floor !== '' ? `קומה ${unit.floor}` : ''
  const openDebt = payments
    .filter((p) => p.status !== 'paid')
    .reduce((sum, p) => sum + (p.status === 'partial'
      ? Math.max(0, expectedFee - (Number(p.amount) || 0))
      : (Number(p.amount) || expectedFee)), 0)
  const duesState = !currentPayment
    ? { label: 'טרם הופק חיוב', cls: 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border-[var(--border)]' }
    : currentPayment.status === 'paid'
    ? { label: 'שולם ✓', cls: 'bg-[var(--success-light)] text-[var(--success)] border-[var(--success)]/25' }
    : { label: '● דורש הסדרה', cls: 'bg-[var(--danger-light)] text-[var(--danger)] border-[var(--danger)]/25' }
  const newAnnouncements = announcements.filter((a) => a.created_at && (Date.now() - new Date(a.created_at)) < 7 * 86400000).length
  const goTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const card = 'bg-[var(--surface)] rounded-[var(--radius-lg)] border border-[var(--border)] shadow-[var(--shadow)]'

  return (
    <div dir="rtl" className="min-h-screen bg-[var(--bg)]" style={{ fontFamily: 'inherit' }}>
      {/* ── App bar ── */}
      <header className="sticky top-0 z-30 bg-[var(--surface)] border-b border-[var(--border)] px-4 py-3">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo className="w-10 h-10 rounded-[var(--radius-lg)] shrink-0" />
            <div className="min-w-0">
              <p className="text-[17px] leading-tight font-bold text-[var(--primary)] truncate">
                ועד1{building?.name ? <span className="text-[var(--text-primary)]"> | {building.name}</span> : null}
              </p>
              <p className="text-[12px] text-[var(--text-secondary)] truncate">{[floorLabel, unitNumber !== '—' ? `דירה ${unitNumber}` : ''].filter(Boolean).join(', ')}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Residents are the older and larger audience — this cannot live
                only in a committee screen they never open. */}
            <TextSizeControl compact />
            <button onClick={signOut} title="יציאה" className="p-2 rounded-[var(--radius)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {loading ? (
        <div className="flex justify-center items-center min-h-[50vh]">
          <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-[var(--primary)] border-t-transparent" />
        </div>
      ) : !contactOk && !profileOverride ? (
        /* Mandatory: a valid primary resident (name + 10-digit phone + email) is
           required before the resident can use the portal. */
        <RequirePrimaryResident
          existing={primaryResident}
          profile={profile}
          user={user}
          unitType={unit?.custom_fields?.unit_type || 'owned'}
          onDone={loadUnitScoped}
        />
      ) : (
        <div className="max-w-xl mx-auto px-4 py-5 space-y-5">

          {/* ── Greeting ── */}
          <div className={`${card} p-5 space-y-4`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-[24px] leading-8 font-bold text-[var(--text-primary)]">{greeting}{familyName ? `, משפחת ${familyName}` : ''} 👋</h1>
                <span className="inline-flex items-center gap-1 mt-1.5 px-2.5 py-1 rounded-[var(--radius)] bg-[var(--surface-container)] border border-[var(--primary)]/15 text-[12px] font-semibold text-[var(--primary-dark)]">
                  <MapPin className="h-3.5 w-3.5" />
                  {[building?.name, unitNumber !== '—' ? `דירה ${unitNumber}` : '', floorLabel].filter(Boolean).join(' • ')}
                </span>
              </div>
              <button onClick={() => goTo('portal-profile')} className="shrink-0 h-9 px-3 rounded-[var(--radius)] border border-[var(--outline-variant)] text-[12px] font-semibold text-[var(--primary)] hover:bg-[var(--surface-secondary)] flex items-center gap-1">
                החשבון שלי <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">יום {dayOfWeek}, {gregDate}{hebrewDate ? ` | ${hebrewDate}` : ''}</p>
            {confirmedAt ? (
              <div className="flex items-center gap-3 p-3 rounded-[var(--radius)] border border-[var(--success)]/25 bg-[var(--success-light)]/50">
                <ShieldCheck className="h-6 w-6 text-[var(--success)] shrink-0" strokeWidth={1.75} />
                <div>
                  <p className="text-[13px] font-semibold text-[var(--success)]">הפרטים שלך מעודכנים</p>
                  <p className="text-[11px] text-[var(--text-secondary)]">אושרו ב-{formatDate(confirmedAt)}</p>
                </div>
              </div>
            ) : (
              <button onClick={() => goTo('portal-confirm')} className="w-full text-right flex items-center gap-3 p-3 rounded-[var(--radius)] border border-amber-300 bg-[var(--warning-light)]">
                <AlertCircle className="h-6 w-6 text-[var(--warning)] shrink-0" strokeWidth={1.75} />
                <div>
                  <p className="text-[13px] font-semibold text-[var(--warning)]">נא לעבור על הפרטים ולאשר</p>
                  <p className="text-[11px] text-[var(--text-secondary)]">כולל טלפוני שער החניה — האישור בתחתית העמוד</p>
                </div>
              </button>
            )}
          </div>

          {/* ── Download the Android app (web visitors on Android only) ── */}
          <AppDownloadBanner />

          {/* ── Dues ── */}
          <div className={`${card} overflow-hidden`}>
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="p-2 rounded-[var(--radius)] bg-[var(--surface-secondary)] text-[var(--primary)]"><ReceiptText className="h-5 w-5" strokeWidth={1.75} /></span>
                  <div>
                    <h2 className="text-[18px] leading-6 font-bold text-[var(--text-primary)]">דמי ועד בית לחודש {hebrewMonthLabel(currentMonth)}</h2>
                    {expectedFee > 0 && <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">סכום חודשי: <strong className="text-[var(--text-primary)] num-tabular">{formatCurrency(expectedFee)}</strong>{unit?.board_member && building?.board_member_discount > 0 ? ` (כולל הנחת חבר ועד ${building.board_member_discount}%)` : ''}</p>}
                  </div>
                </div>
                <span className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${duesState.cls}`}>{duesState.label}</span>
              </div>
              <div className="p-4 rounded-[var(--radius)] bg-[var(--bg)] border border-[var(--border)] flex items-end justify-between gap-3">
                <div>
                  <p className="text-[12px] text-[var(--text-secondary)]">{openDebt > 0 ? 'יתרת חוב לתשלום:' : 'אין חוב פתוח'}</p>
                  <p className={`text-[30px] leading-9 font-bold num-tabular ${openDebt > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--success)]'}`}>{formatCurrency(openDebt)}</p>
                </div>
                {unitNumber !== '—' && <span className="px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-[12px] font-semibold text-[var(--text-secondary)]">דירה {unitNumber}</span>}
              </div>
              {building?.dues_payment_url && openDebt > 0 && (
                <a href={building.dues_payment_url} target="_blank" rel="noopener noreferrer"
                  className="w-full h-12 flex items-center justify-center gap-2 rounded-[var(--radius-lg)] bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[15px] font-bold transition-colors">
                  <CreditCard className="h-5 w-5" />
                  שלם דמי ועד ({formatCurrency(openDebt)})
                </a>
              )}
            </div>
            <div className="px-5 py-3 bg-[var(--bg)] border-t border-[var(--border)] flex items-center justify-between text-[12px]">
              <button onClick={() => goTo('portal-history')} className="flex items-center gap-1.5 font-semibold text-[var(--primary)]"><History className="h-4 w-4" />היסטוריית תשלומים</button>
              <span className="text-[var(--text-muted)]">{payments.length ? `${payments.filter((p) => p.status === 'paid').length} חודשים שולמו` : ''}</span>
            </div>
          </div>

          {/* ── Quick actions ── */}
          <div>
            <h2 className="text-[17px] font-bold text-[var(--text-primary)] mb-3">פעולות מהירות</h2>
            <div className="grid grid-cols-2 gap-3">
              {[
                { icon: Wrench, label: 'דיווח על תקלה', sub: 'פתיחת קריאת שירות', tone: 'bg-amber-50 text-amber-600 border-amber-200', onClick: () => { setOpenForm('issue'); setTimeout(() => goTo('portal-issues'), 50) } },
                { icon: DoorOpen, label: 'שיריון חדר דיירים', sub: 'אירועים ומפגשים', tone: 'bg-[var(--surface-variant)] text-[var(--primary-dark)] border-[var(--primary)]/20', onClick: () => goTo('portal-booking') },
                { icon: Megaphone, label: 'הודעות הבניין', sub: 'לוח מודעות דיגיטלי', tone: 'bg-[var(--surface-secondary)] text-[var(--primary)] border-[var(--primary)]/20', badge: newAnnouncements ? `${newAnnouncements} חדש` : null, onClick: () => goTo('portal-announcements') },
                { icon: UserCog, label: 'הפרטים שלי', sub: 'פרופיל, דירה ודיירים', tone: 'bg-[var(--success-light)] text-[var(--success)] border-[var(--success)]/20', onClick: () => goTo('portal-profile') },
              ].map((a) => (
                <button key={a.label} onClick={a.onClick} className={`${card} relative p-4 text-right hover:border-[var(--primary)]/40 active:scale-[0.98] transition-all`}>
                  {a.badge && <span className="absolute top-3 left-3 px-2 py-0.5 rounded-full bg-[var(--primary-dark)] text-white text-[10px] font-bold">{a.badge}</span>}
                  <span className={`inline-flex p-2 rounded-[var(--radius)] border mb-3 ${a.tone}`}><a.icon className="h-5 w-5" strokeWidth={1.75} /></span>
                  <p className="text-[15px] font-bold text-[var(--text-primary)]">{a.label}</p>
                  <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">{a.sub}</p>
                </button>
              ))}
            </div>
          </div>

          {/* ── My issues ── */}
          <div id="portal-issues" className="scroll-mt-20">
            <ReportIssueSection
              issues={issues}
              open={openForm === 'issue'}
              onToggle={() => setOpenForm(openForm === 'issue' ? null : 'issue')}
              onCreated={async () => { setOpenForm(null); await loadUnitScoped() }}
              profile={profile}
              user={user}
            />
          </div>

          {/* ── Polls (renders nothing when the building has none) ── */}
          <ResidentPolls buildingId={building?.id} />

          {/* ── Book a room ── */}
          <div id="portal-booking" className="scroll-mt-20">
            <ResidentBooking
              resources={resources}
              profile={profile}
              user={user}
              unitNumber={unitNumber}
              onCreated={() => loadBuildingScoped(building?.id || profile?.building_id)}
            />
          </div>

          {/* ── Payment history ── */}
          {payments.length > 0 && (
            <div id="portal-history" className="scroll-mt-20">
              <PaymentHistorySection payments={payments} />
            </div>
          )}

          {/* ── Profile / unit / residents ── */}
          <div id="portal-profile" className="scroll-mt-20 space-y-5">
            <ProfileSection
              profile={profile}
              user={user}
              flatLabel={flatLabel}
              updateProfile={updateProfile}
            />
            {unit && (
              <UnitDetailsSection
                unit={unit}
                building={building}
                onSaved={loadUnitScoped}
              />
            )}
            <ResidentsSection
              unit={unit}
              residents={residents}
              profile={profile}
              onChanged={loadUnitScoped}
            />
          </div>

          {/* ── Announcements ── */}
          {announcements.length > 0 && (
            <div id="portal-announcements" className="scroll-mt-20 bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
              <div className="flex items-center gap-2 mb-3">
                <Megaphone className="h-4 w-4 text-amber-500" />
                <p className="font-bold text-[var(--text-primary)] text-[15px]">הודעות הבניין</p>
              </div>
              <div className="space-y-2">
                {announcements.map(a => {
                  const expanded = expandedAnn === a.id
                  return (
                    <div key={a.id} className="border border-slate-100 rounded-xl overflow-hidden">
                      <button
                        className="w-full flex items-center justify-between px-4 py-3 text-right hover:bg-slate-50 transition-colors"
                        onClick={() => setExpandedAnn(expanded ? null : a.id)}
                      >
                        <span className="text-sm font-semibold text-slate-800 text-right">{a.title}</span>
                        <div className="flex items-center gap-2 shrink-0 mr-2">
                          <span className="text-xs text-slate-400">{a.created_at ? formatDate(a.created_at) : ''}</span>
                          {expanded
                            ? <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                            : <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                          }
                        </div>
                      </button>
                      {expanded && (
                        <div className="px-4 pb-3 text-sm text-slate-600 leading-relaxed whitespace-pre-line border-t border-slate-100 pt-2">
                          {a.content || a.body || ''}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* ── Details-confirmation action — at the BOTTOM, after reviewing everything ── */}
          {!confirmedAt && (
            <div id="portal-confirm" className="scroll-mt-20 bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4 space-y-3">
              <p className="text-sm font-bold text-amber-800">סיום — אישור הפרטים</p>
              <p className="text-xs text-amber-700">
                לאחר שעברת על כל הפרטים למעלה (שם, טלפון, דיירי הדירה, ובמיוחד <b>טלפוני שער החניה</b>) — אשר/י שהכל מעודכן.
              </p>
              <div className="space-y-1 text-xs">
                <div className={`flex items-center gap-1.5 ${contactOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {contactOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  דייר ראשי עם טלפון (10 ספרות) ומייל
                </div>
                <div className={`flex items-center gap-1.5 ${gatePhonesCount > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {gatePhonesCount > 0 ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  מספר/י טלפון לשער חניה {gatePhonesCount > 0 ? `(${gatePhonesCount})` : '(הוסף בפרטי הדירה אם יש לך חניה)'}
                </div>
                {isRented && (
                  <div className={`flex items-center gap-1.5 ${ownerOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {ownerOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                    פרטי בעלים (שם + נייד) — חובה בדירה בשכירות
                  </div>
                )}
              </div>
              <button onClick={confirmDetails} disabled={confirming || !canConfirm}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
                {confirming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {!contactOk ? 'יש להשלים דייר ראשי עם טלפון ומייל'
                  : !ownerOk ? 'יש להשלים פרטי בעלים (דירה בשכירות)'
                  : 'בדקתי — הפרטים מעודכנים, אשר'}
              </button>
            </div>
          )}

          {/* ── Footer ── */}
          <p className="text-center text-xs text-slate-400 py-2">
            לפנייה לועד הבית — צור קשר ישירות עם מנהל הבניין
          </p>
        </div>
      )}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Payment history — Hebrew month names, a total-debt line when there
   is unpaid debt, and an expandable list (6 → all 12 loaded months).
   ════════════════════════════════════════════════════════════════ */
function PaymentHistorySection({ payments }) {
  const [showAll, setShowAll] = useState(false)
  const unpaid = payments.filter(p => p.status !== 'paid')
  const totalDebt = unpaid.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  const shown = showAll ? payments : payments.slice(0, 6)
  return (
    <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
      <p className="font-bold text-[var(--text-primary)] text-[15px] mb-3">היסטוריית תשלומים</p>
      {totalDebt > 0 && (
        <div className="flex items-center justify-between p-3 rounded-xl bg-red-50 border border-red-100 mb-3">
          <span className="flex items-center gap-2 text-sm font-semibold text-red-700">
            <AlertCircle className="h-4 w-4" />
            סה"כ חוב פתוח ({unpaid.length} {unpaid.length === 1 ? 'חודש' : 'חודשים'})
          </span>
          <span className="font-extrabold text-red-700">{formatCurrency(totalDebt)}</span>
        </div>
      )}
      <div className="space-y-2">
        {shown.map(p => {
          const st = STATUS_MAP[p.status] || STATUS_MAP.pending
          return (
            <div key={p.id} className="flex items-center justify-between py-1.5 border-b border-slate-50 last:border-0">
              <span className="text-sm text-slate-600">{hebrewMonthLabel(p.month)}</span>
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-slate-800">{formatCurrency(p.amount || 0)}</span>
                <span className={`text-xs font-medium ${st.color}`}>{st.label}</span>
              </div>
            </div>
          )
        })}
      </div>
      {payments.length > 6 && (
        <button
          onClick={() => setShowAll(s => !s)}
          className="mt-2 w-full text-center text-xs font-semibold text-blue-600 hover:text-blue-700 py-1.5"
        >
          {showAll ? 'הצג פחות' : `הצג את כל ${payments.length} החודשים`}
        </button>
      )}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Mandatory primary-resident gate — blocks the portal until a valid
   primary resident (name + 10-digit phone + email) is filled in.
   ════════════════════════════════════════════════════════════════ */
function RequirePrimaryResident({ existing, profile, user, unitType, onDone }) {
  const [form, setForm] = useState({
    first_name: existing?.first_name || profile?.first_name || user?.user_metadata?.given_name || '',
    last_name:  existing?.last_name  || profile?.last_name  || user?.user_metadata?.family_name || '',
    phone:      sanitizePhone(existing?.phone || profile?.phone || ''),
    email:      existing?.email || user?.email || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const valid = form.first_name.trim() && isValidPhone(form.phone) && form.email.trim()
  const inputCls = 'w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400'

  const submit = async (e) => {
    e.preventDefault()
    if (!valid) { setError('יש למלא שם פרטי, נייד (10 ספרות) ומייל'); return }
    setSaving(true); setError(null)
    const payload = {
      first_name: form.first_name.trim(), last_name: form.last_name.trim(),
      phone: form.phone.trim(), email: form.email.trim(), is_primary: true,
    }
    let error
    if (existing) {
      ({ error } = await supabase.from('unit_residents')
        .update({ ...payload, updated_at: new Date().toISOString() }).eq('id', existing.id))
    } else {
      ({ error } = await supabase.from('unit_residents')
        .insert({ unit_id: profile.unit_id, resident_type: unitType === 'rented' ? 'tenant' : 'owner', ...payload }))
    }
    setSaving(false)
    if (error) { console.error('primary resident save error', error); setError('שגיאה בשמירה. נסה שוב.'); return }
    onDone?.()
  }

  return (
    <div className="max-w-xl mx-auto px-4 py-6">
      <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
        <div className="flex items-center gap-2 mb-2">
          <UserCog className="h-5 w-5 text-blue-600" />
          <p className="font-extrabold text-slate-900">פרטי הדייר הראשי — חובה</p>
        </div>
        <p className="text-sm text-slate-500 mb-4">
          כדי להמשיך, יש למלא את פרטי הדייר הראשי של הדירה. כל השדות חובה.
        </p>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-slate-500">שם פרטי *
              <input type="text" required value={form.first_name}
                onChange={e => setForm({ ...form, first_name: e.target.value })} className={inputCls} />
            </label>
            <label className="text-xs text-slate-500">שם משפחה
              <input type="text" value={form.last_name}
                onChange={e => setForm({ ...form, last_name: e.target.value })} className={inputCls} />
            </label>
          </div>
          <label className="text-xs text-slate-500 block">נייד * (10 ספרות)
            <input type="tel" inputMode="numeric" required value={form.phone}
              onChange={e => setForm({ ...form, phone: sanitizePhone(e.target.value) })} className={inputCls} />
          </label>
          <label className="text-xs text-slate-500 block">מייל *
            <input type="email" required value={form.email}
              onChange={e => setForm({ ...form, email: e.target.value })} className={inputCls} />
          </label>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <button type="submit" disabled={saving || !valid}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            שמירה והמשך
          </button>
        </form>
      </div>
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Download-the-app banner — shown to Android users browsing the web
   portal (hidden once running inside the native app).
   ════════════════════════════════════════════════════════════════ */
function AppDownloadBanner() {
  const inNativeApp = !!window.Capacitor?.isNativePlatform?.()
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
  if (inNativeApp) return <AppUpdateBanner />
  if (!isAndroid) return null
  return (
    <a
      href={ANDROID_APK_URL}
      className="flex items-center gap-3 bg-slate-900 text-white rounded-2xl shadow-sm px-5 py-3.5 hover:bg-slate-800 transition-colors"
    >
      <Download className="h-5 w-5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-bold text-sm">הורד את אפליקציית האנדרואיד</p>
        <p className="text-slate-300 text-[11px]">עדכונים והתראות ישירות לנייד — התקנה ישירה</p>
      </div>
    </a>
  )
}

/* ── In-app update banner (native app only) ──
   The APK bundles its web assets, so a resident on an old install never gets
   web fixes until they reinstall. The Android workflow stamps the release body
   with "build:<run_number>" and the app with VITE_BUILD="<run_number>-<sha>";
   when the published build is newer, offer the download. Checks at most once
   per 6 hours, never blocks, and stays hidden on any error. */
function AppUpdateBanner() {
  const [latestUrl, setLatestUrl] = useState(null)
  useEffect(() => {
    const ownBuild = parseInt(String(import.meta.env.VITE_BUILD || '').split('-')[0], 10)
    if (!Number.isFinite(ownBuild)) return
    try {
      const last = Number(localStorage.getItem('vc_update_check') || 0)
      if (Date.now() - last < 6 * 3600_000) {
        if (localStorage.getItem('vc_update_available') === '1') setLatestUrl(ANDROID_APK_URL)
        return
      }
    } catch { /* storage unavailable — just check */ }
    ;(async () => {
      try {
        const res = await fetch('https://api.github.com/repos/tmarchum/vaad-chacham-v2/releases/tags/android-latest')
        if (!res.ok) return
        const rel = await res.json()
        const m = /build:(\d+)/.exec(rel?.body || '')
        const latest = m ? parseInt(m[1], 10) : NaN
        const newer = Number.isFinite(latest) && latest > ownBuild
        try {
          localStorage.setItem('vc_update_check', String(Date.now()))
          localStorage.setItem('vc_update_available', newer ? '1' : '0')
        } catch { /* */ }
        if (newer) setLatestUrl(ANDROID_APK_URL)
      } catch { /* offline / rate-limited — stay quiet */ }
    })()
  }, [])
  if (!latestUrl) return null
  return (
    <a
      href={latestUrl}
      className="flex items-center gap-3 bg-blue-600 text-white rounded-2xl shadow-sm px-5 py-3.5 hover:bg-blue-700 transition-colors"
    >
      <Download className="h-5 w-5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-bold text-sm">גרסה חדשה של האפליקציה זמינה</p>
        <p className="text-blue-100 text-[11px]">הקישו להורדה והתקינו מעל הגרסה הקיימת</p>
      </div>
    </a>
  )
}

/* ════════════════════════════════════════════════════════════════
   My profile
   ════════════════════════════════════════════════════════════════ */
function ProfileSection({ profile, user, flatLabel, updateProfile }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({
    first_name: profile?.first_name || user?.user_metadata?.given_name || '',
    last_name:  profile?.last_name  || user?.user_metadata?.family_name || '',
    phone:      profile?.phone || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Required to save: first name + a valid 10-digit mobile.
  const valid = form.first_name.trim() && isValidPhone(form.phone)

  const startEdit = () => {
    setForm({
      first_name: profile?.first_name || user?.user_metadata?.given_name || '',
      last_name:  profile?.last_name  || user?.user_metadata?.family_name || '',
      phone:      profile?.phone || '',
    })
    setError(null)
    setEditing(true)
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!valid) { setError('יש למלא שם פרטי ונייד תקין (10 ספרות)'); return }
    setSaving(true); setError(null)
    try {
      await updateProfile({
        first_name: form.first_name.trim(),
        last_name:  form.last_name.trim(),
        phone:      form.phone.trim(),
      })
      setEditing(false)
    } catch (err) {
      console.error('profile update error', err)
      setError('שגיאה בשמירת הפרטים. נסה שוב.')
    }
    setSaving(false)
  }

  return (
    <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-blue-500" />
          <p className="font-bold text-[var(--text-primary)] text-[15px]">הפרטים שלי</p>
        </div>
        {!editing && (
          <button
            onClick={startEdit}
            className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
          >
            <Pencil className="h-3.5 w-3.5" /> עריכה
          </button>
        )}
      </div>

      {editing ? (
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text" required placeholder="שם פרטי *"
              value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })}
              className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
            <input
              type="text" placeholder="שם משפחה"
              value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })}
              className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>
          <input
            type="tel" inputMode="numeric" required placeholder="טלפון * (10 ספרות)"
            value={form.phone} onChange={e => setForm({ ...form, phone: sanitizePhone(e.target.value) })}
            className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
          {/* Email is the login identity — read-only */}
          <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-slate-50 text-slate-400 text-sm">
            <Mail className="h-4 w-4 shrink-0" />
            <span className="truncate">{user?.email}</span>
            <span className="text-[10px] mr-auto shrink-0">לא ניתן לשינוי</span>
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-2">
            <button
              type="submit" disabled={saving || !valid}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              עדכן פרטים
            </button>
            <button
              type="button" onClick={() => setEditing(false)}
              className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 text-sm font-medium hover:bg-slate-50 transition-colors"
            >
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5 text-sm">
            <UserCog className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-700 font-medium">{flatLabel || 'דייר'}</span>
          </div>
          <div className="flex items-center gap-2.5 text-sm">
            <Mail className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-600 truncate">{user?.email || '—'}</span>
          </div>
          <div className="flex items-center gap-2.5 text-sm">
            <Phone className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-600">{profile?.phone || 'לא הוזן טלפון'}</span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Report a fault
   ════════════════════════════════════════════════════════════════ */
function ReportIssueSection({ issues, open, onToggle, onCreated, profile, user }) {
  const [form, setForm] = useState({ title: '', description: '', category: '', priority: 'medium' })
  const [photo, setPhoto] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Categories where this building has a standing contractor, so an emergency
  // can go straight out instead of waiting for the committee (migration 034).
  const [emergencyCats, setEmergencyCats] = useState([])
  // The closed emergency list: picking one makes the issue urgent. The
  // committee is alerted at once; if no one takes it within an hour, ועד1 does.
  const [emergencyKey, setEmergencyKey] = useState('')
  const emergency = !!emergencyKey
  const [dispatched, setDispatched] = useState(null)
  const pickEmergency = (key) => {
    setEmergencyKey(key)
    const em = EMERGENCIES.find((x) => x.key === key)
    if (em) setForm((f) => ({ ...f, category: em.category, title: f.title.trim() ? f.title : em.label }))
  }

  useEffect(() => {
    if (!profile?.building_id) return
    let alive = true
    supabase.rpc('emergency_categories_of', { p_building: profile.building_id })
      .then(({ data }) => { if (alive) setEmergencyCats((data || []).map(r => (typeof r === 'string' ? r : r?.category)).filter(Boolean)) })
      .catch(() => {})    // no rule, old schema — the button simply never shows
    return () => { alive = false }
  }, [profile?.building_id])

  const canEmergency = !!form.category && emergencyCats.includes(form.category)

  // Upload the fault photo to storage and return its public URL. NEVER throws —
  // a photo failure must not block creating the issue itself.
  const uploadPhoto = async () => {
    if (!photo) return { url: null, failed: false }
    try {
      const ext = (photo.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${profile.unit_id || 'u'}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('issue-photos')
        .upload(path, photo, { upsert: false, contentType: photo.type || 'image/jpeg' })
      if (upErr) { console.error('photo upload error', upErr); return { url: null, failed: true } }
      return { url: supabase.storage.from('issue-photos').getPublicUrl(path).data.publicUrl, failed: false }
    } catch (e) {
      console.error('photo upload exception', e)
      return { url: null, failed: true }
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!form.title.trim()) return
    setSaving(true); setError(null)
    const { url: photoUrl, failed: photoFailed } = await uploadPhoto()
    const wantEmergency = emergency && canEmergency
    const { data: created, error } = await supabase.from('issues').insert({
      building_id: profile.building_id,
      unit_id: profile.unit_id,
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      priority: emergency ? 'urgent' : form.priority,
      reported_by: user?.id || null,
      status: 'reported',
      photo_url: photoUrl,
    }).select('id').single()
    if (error) { setSaving(false); console.error('issue insert error', error); setError('שגיאה בשליחת התקלה. נסה שוב.'); return }

    // Emergency: hand it to the category's standing contractor BEFORE
    // notifying, so the one notification pass reaches the contractor too
    // rather than stopping at the committee.
    let sentTo = null
    if (wantEmergency && created?.id) {
      const { data: vendorName, error: emErr } = await supabase.rpc('report_emergency', { p_issue: created.id })
      if (emErr) {
        console.error('emergency dispatch error', emErr)
        setError('הדיווח נשמר וסומן דחוף, אך השליחה הישירה לספק נכשלה. הוועד קיבל התראה — אם מדובר בסכנה מיידית, חייגו 101/100.')
      } else {
        sentTo = vendorName || 'הספק הקבוע'
      }
    }
    setSaving(false)

    // Confirm to the resident and alert the responsible board member and the
    // handler. Fire-and-forget: the report is already saved either way.
    if (created?.id) notifyIssueOpened(created.id).catch(() => {})
    if (photoFailed) setError('התקלה נפתחה, אך העלאת התמונה נכשלה — אפשר להוסיף תמונה מאוחר יותר.')
    setDispatched(sentTo)
    setForm({ title: '', description: '', category: '', priority: 'medium' })
    setPhoto(null)
    setEmergencyKey('')
    onCreated()
  }

  // Resident rates a resolved issue → secure RPC → feeds the vendor's reputation.
  // "It was marked done but it is not fixed." Goes back to whoever treated it.
  const reopenIssue = async (issueId) => {
    if (!window.confirm('לפתוח מחדש את הפנייה? היא תחזור לטיפול.')) return
    const { error } = await supabase.rpc('reopen_issue', { p_issue: issueId })
    if (error) { console.error('reopen issue error', error); window.alert('לא ניתן לפתוח מחדש כרגע. אפשר לדווח על תקלה חדשה.'); return }
    onCreated()
  }

  const rateIssue = async (issueId, rating) => {
    const { error } = await supabase.rpc('rate_resolved_issue', { p_issue: issueId, p_rating: rating })
    if (error) { console.error('rate issue error', error); return }
    onCreated()
  }

  // Add a photo to an ALREADY-reported issue (e.g. the original upload failed,
  // or the resident photographed the fault only later).
  const [photoUploadingId, setPhotoUploadingId] = useState(null)
  const addPhotoToIssue = async (issue, file) => {
    if (!file) return
    setPhotoUploadingId(issue.id)
    try {
      const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${profile.unit_id || 'u'}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('issue-photos')
        .upload(path, file, { upsert: false, contentType: file.type || 'image/jpeg' })
      if (upErr) throw upErr
      const url = supabase.storage.from('issue-photos').getPublicUrl(path).data.publicUrl
      const { error: updErr } = await supabase.from('issues')
        .update({ photo_url: url }).eq('id', issue.id).eq('unit_id', profile.unit_id)
      if (updErr) throw updErr
      onCreated()
    } catch (e) {
      console.error('add photo error', e)
      setError('העלאת התמונה נכשלה. נסה/י שוב.')
    } finally {
      setPhotoUploadingId(null)
    }
  }

  return (
    <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Wrench className="h-4 w-4 text-orange-500" />
          <p className="font-bold text-[var(--text-primary)] text-[15px]">תקלות ופניות</p>
        </div>
        <button
          onClick={onToggle}
          className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
        >
          {open ? <><X className="h-3.5 w-3.5" /> ביטול</> : <><Plus className="h-3.5 w-3.5" /> דיווח תקלה</>}
        </button>
      </div>

      {open && (
        <form onSubmit={submit} className="space-y-3 mb-4 p-3 rounded-xl bg-slate-50 border border-slate-100">
          <input
            type="text" required placeholder="כותרת התקלה *"
            value={form.title} onChange={e => setForm({ ...form, title: e.target.value })}
            className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
          <textarea
            rows={3} placeholder="תיאור התקלה — פרט/י ככל האפשר (לטובת הצעת מחיר מדויקת)"
            value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
            className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 resize-none"
          />
          {/* Fault photo — helps the vendor quote accurately */}
          <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-slate-300 text-sm text-slate-500 cursor-pointer hover:bg-slate-50">
            <input type="file" accept="image/*" capture="environment" className="hidden"
              onChange={e => setPhoto(e.target.files?.[0] || null)} />
            {photo ? `📷 ${photo.name}` : '📷 צרף/י תמונה של התקלה (אופציונלי)'}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.category}
              onChange={e => setForm({ ...form, category: e.target.value })}
              className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <option value="">קטגוריה</option>
              {ISSUE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <select
              value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}
              className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <option value="medium">רגיל</option>
              <option value="high">דחוף</option>
            </select>
          </div>
          {form.priority === 'high' && !emergency && (
            <p className="text-xs text-slate-600 -mt-1">
              דחוף מקצר את לוחות הזמנים: הצעות מספקים תוך 3 שעות, ביצוע היום, איש האחזקה בהקדם. הוועד יכול לשנות את הדחיפות.
            </p>
          )}
          {/* Emergency — a closed list, so "urgent" means the same thing in
              every building. With a standing contractor for the category it
              goes straight to them; otherwise the committee is alerted now and
              ועד1 takes it if no one has within an hour. */}
          <div className={`p-3 rounded-lg border transition-colors ${emergency ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200'}`}>
            <label className="block text-sm font-bold text-red-700 mb-1.5" htmlFor="emergency-pick">מקרה חירום?</label>
            <select id="emergency-pick" value={emergencyKey} onChange={e => pickEmergency(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-red-400">
              <option value="">לא — תקלה רגילה</option>
              {EMERGENCIES.map(em => <option key={em.key} value={em.key}>{em.label}</option>)}
            </select>
            {emergency && (
              <span className="block text-xs text-slate-600 mt-2 space-y-1">
                <span className="block">
                  {canEmergency
                    ? 'התקלה תישלח מיד לספק הקבוע של הבניין, בלי להמתין לוועד, והוועד יקבל התראה במקביל.'
                    : 'התקלה תסומן דחופה והוועד יקבל התראה מיד. ההחלטה איך לטפל היא של הוועד.'}
                </span>
                <span className="block font-semibold">בסכנת חיים חייגו קודם 101 (מד״א) או 102 (כבאות). בריח גז: 102 וסגירת הברז הראשי.</span>
              </span>
            )}
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <button
            type="submit" disabled={saving || !form.title.trim()}
            className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-white text-sm font-semibold disabled:opacity-40 transition-colors ${
              emergency && canEmergency ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {emergency && canEmergency ? 'שליחה דחופה לספק' : emergency ? 'שליחה דחופה' : 'שליחת תקלה'}
          </button>
        </form>
      )}

      {dispatched && (
        <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-red-700">הקריאה נשלחה ל{dispatched}</p>
            <p className="text-xs text-slate-600 mt-0.5">הוועד קיבל התראה במקביל. בסכנת חיים חייגו 101 או 102.</p>
          </div>
          <button onClick={() => setDispatched(null)} className="ms-auto shrink-0 text-slate-400 hover:text-slate-600" aria-label="סגירה">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {issues.length === 0 ? (
        <p className="text-sm text-slate-400 text-center py-2">לא דווחו תקלות מהדירה שלך</p>
      ) : (
        <div className="space-y-2">
          {issues.map(i => {
            const st = ISSUE_STATUS_MAP[i.status] || ISSUE_STATUS_MAP.reported
            // 'completed' is what the committee's "סמן כבוצע" writes — it must
            // be ratable, or vendor ratings are almost never collected.
            const ratable = ['completed', 'awaiting_payment', 'resolved', 'closed'].includes(i.status)
            const rated = i.resident_rating || 0
            const stillOpen = !['completed', 'awaiting_payment', 'resolved', 'closed', 'rejected', 'declined'].includes(i.status)
            return (
              <div key={i.id} className="py-2 px-3 rounded-lg bg-slate-50">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{i.title}</p>
                    <p className="text-xs text-slate-400">
                      {i.category ? `${i.category} • ` : ''}{i.created_at ? formatDate(i.created_at) : ''}
                    </p>
                  </div>
                  <span className={`text-xs font-medium px-2 py-1 rounded-full shrink-0 ${st.bg} ${st.color}`}>{st.label}</span>
                </div>
                {/* What the resident is told about the handling, in one line:
                    who has it, when someone is coming, or why it was closed. */}
                {stillOpen && (i.handler || i.scheduled_date) && (
                  <p className="mt-1 text-[12px] text-slate-500">
                    {i.handler === 'management' || i.mgmt_forwarded_at ? 'בטיפול חברת הניהול' : i.handler === 'committee' ? 'בטיפול הוועד' : 'בטיפול'}
                    {i.scheduled_date ? ` · ביקור מתוכנן ${formatDate(i.scheduled_date)}` : ''}
                    {!i.scheduled_date && i.stage === 'queued_for_visit' ? ' · ממתין לביקור הבא של איש האחזקה' : ''}
                  </p>
                )}
                {['rejected', 'declined', 'completed', 'closed'].includes(i.status) && i.close_reason && (
                  <p className="mt-1 text-[12px] text-slate-500">{['rejected', 'declined'].includes(i.status) ? 'סיבת הסגירה' : 'אופן הטיפול'}: {i.close_reason}</p>
                )}
                {/* Late photo attach — only while the fault is still open and has no photo */}
                {stillOpen && !i.photo_url && (
                  <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-blue-600 hover:text-blue-700 cursor-pointer">
                    <input type="file" accept="image/*" capture="environment" className="hidden"
                      onChange={e => addPhotoToIssue(i, e.target.files?.[0] || null)} />
                    {photoUploadingId === i.id
                      ? <><Loader2 className="h-3 w-3 animate-spin" /> מעלה תמונה…</>
                      : <>📷 הוסף/י תמונה לתקלה</>}
                  </label>
                )}
                {ratable && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">{rated ? 'דירגת את הטיפול:' : 'דרג/י את הטיפול:'}</span>
                    {[1, 2, 3, 4, 5].map(n => (
                      <button key={n} type="button" disabled={!!rated} onClick={() => rateIssue(i.id, n)}
                        className={`text-base leading-none ${n <= rated ? 'text-amber-400' : 'text-slate-300'} ${!rated ? 'hover:text-amber-400' : ''}`}>★</button>
                    ))}
                  </div>
                )}
                {['completed', 'closed'].includes(i.status) && (
                  <button type="button" onClick={() => reopenIssue(i.id)}
                    className="mt-1.5 text-[11px] font-semibold text-[var(--primary)] hover:underline">
                    הבעיה לא נפתרה? פתח/י מחדש
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ── Small array editor (chips + add) ── */
function ListEditor({ label, items, onChange, placeholder, max, phone }) {
  const [val, setVal] = useState('')
  const atMax = !!max && items.length >= max
  const onInput = (e) => setVal(phone ? sanitizePhone(e.target.value) : e.target.value)
  const valid = phone ? isValidPhone(val) : !!val.trim()
  const add = () => {
    if (atMax || !valid) return
    onChange([...items, phone ? val : val.trim()]); setVal('')
  }
  return (
    <div>
      <p className="text-xs text-slate-500 mb-1">{label}{phone ? ' (10 ספרות)' : (max ? ` (עד ${max})` : '')}</p>
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-1.5">
          {items.map((it, i) => (
            <span key={i} className="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-md px-2 py-0.5 text-sm text-slate-700">
              {it}
              <button type="button" onClick={() => onChange(items.filter((_, idx) => idx !== i))} className="text-slate-400 hover:text-red-500">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {atMax ? (
        <p className="text-[11px] text-slate-400">הגעת למקסימום שהוגדר לבניין ({max})</p>
      ) : (
      <div className="flex gap-2">
        <input
          value={val} onChange={onInput}
          inputMode={phone ? 'numeric' : undefined}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          placeholder={phone ? '0501234567' : placeholder}
          className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
        />
        <button type="button" onClick={add} disabled={!valid}
          className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm hover:bg-slate-50 disabled:opacity-40">הוסף</button>
      </div>
      )}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Unit details — full view + edit (mirrors the admin Units model)
   ════════════════════════════════════════════════════════════════ */
const buildUnitForm = (unit) => {
  const cf = unit.custom_fields || {}
  return {
    number: unit.number || unit.unit_number || '',
    floor: unit.floor ?? '',
    rooms: unit.rooms ?? '',
    area: unit.area > 0 ? unit.area : '',
    unit_type: cf.unit_type || 'owned',
    board_member: !!unit.board_member,
    parking_spots: Array.isArray(unit.parking_spots) ? unit.parking_spots : [],
    storage_numbers: Array.isArray(cf.storage_numbers) ? cf.storage_numbers : (unit.storage_number ? [unit.storage_number] : []),
    key_numbers: Array.isArray(unit.key_numbers) ? unit.key_numbers : [],
    parking_gate_phones: Array.isArray(cf.parking_gate_phones) ? cf.parking_gate_phones : (unit.parking_gate_phone ? [unit.parking_gate_phone] : []),
    parking_lot: cf.parking_lot || '',
    notes: unit.notes || '',
  }
}

/* ── Owner details block (shown inside the unit card for rented units) ──
   Stored on the unit itself (custom_fields.owner) — completely separate from
   the "דיירי הדירה" list, so changing the unit type never reclassifies a
   resident into the owner (or vice-versa). */
const EMPTY_OWNER = { first_name: '', last_name: '', phone: '', email: '' }
function OwnerDetails({ unit, onSaved }) {
  const owner = unit.custom_fields?.owner || null
  const hasOwner = !!(owner && (owner.first_name || owner.last_name || owner.phone || owner.email))

  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [form, setForm] = useState(EMPTY_OWNER)

  const startEdit = () => {
    setForm(owner
      ? { first_name: owner.first_name || '', last_name: owner.last_name || '', phone: owner.phone || '', email: owner.email || '' }
      : EMPTY_OWNER)
    setError(null); setEditing(true)
  }

  // first name, last name and mobile are required; email is optional
  const ownerValid = form.first_name.trim() && form.last_name.trim() && isValidPhone(form.phone)

  const submit = async (e) => {
    e.preventDefault()
    if (!ownerValid) { setError('יש למלא שם פרטי, שם משפחה ונייד תקין (10 ספרות).'); return }
    setSaving(true); setError(null)
    const cf = unit.custom_fields || {}
    const { error } = await supabase.from('units').update({
      custom_fields: {
        ...cf,
        owner: {
          first_name: form.first_name.trim(), last_name: form.last_name.trim(),
          phone: form.phone.trim(), email: form.email.trim(),
        },
      },
      updated_at: new Date().toISOString(),
    }).eq('id', unit.id)
    setSaving(false)
    if (error) { console.error('owner save error', error); setError('שגיאה בשמירת פרטי בעלים.'); return }
    setEditing(false); onSaved?.()
  }

  const ownerName = owner ? `${owner.first_name || ''} ${owner.last_name || ''}`.trim() : ''
  const inputCls = 'mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400'

  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-amber-500" />
          <p className="font-bold text-[var(--text-primary)] text-[15px]">פרטי בעלים</p>
        </div>
        {!editing && (
          <button onClick={startEdit} className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">
            <Pencil className="h-3.5 w-3.5" /> {hasOwner ? 'עריכה' : 'הוספה'}
          </button>
        )}
      </div>

      {editing ? (
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-slate-500">שם פרטי *
              <input type="text" required value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} className={inputCls} />
            </label>
            <label className="text-xs text-slate-500">שם משפחה *
              <input type="text" required value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} className={inputCls} />
            </label>
          </div>
          <label className="text-xs text-slate-500 block">נייד * (10 ספרות)
            <input type="tel" inputMode="numeric" required value={form.phone} onChange={e => setForm({ ...form, phone: sanitizePhone(e.target.value) })} className={inputCls} />
          </label>
          <label className="text-xs text-slate-500 block">מייל
            <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={inputCls} />
          </label>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving || !ownerValid}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              עדכן פרטים
            </button>
            <button type="button" onClick={() => setEditing(false)}
              className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 text-sm font-medium hover:bg-slate-50 transition-colors">
              ביטול
            </button>
          </div>
        </form>
      ) : hasOwner ? (
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 text-sm">
            <UserCog className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-700 font-medium">{ownerName || '—'}</span>
          </div>
          <div className="flex items-center gap-2.5 text-sm">
            <Phone className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-600">{owner.phone || '—'}</span>
          </div>
          <div className="flex items-center gap-2.5 text-sm">
            <Mail className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="text-slate-600 truncate">{owner.email || '—'}</span>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-400 py-1">לא הוזנו פרטי בעלים</p>
      )}
    </div>
  )
}

function UnitDetailsSection({ unit, building, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [form, setForm] = useState(() => buildUnitForm(unit))

  const startEdit = () => { setForm(buildUnitForm(unit)); setError(null); setEditing(true) }
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true); setError(null)
    const cf = unit.custom_fields || {}
    // מספר דירה הוא עוגן מידע שנקבע בהרשמה — לא נכלל בעדכון ואינו ניתן לשינוי
    const { data, error } = await supabase.from('units').update({
      floor: form.floor === '' ? null : Number(form.floor),
      rooms: form.rooms === '' ? null : Number(form.rooms),
      area: form.area === '' ? null : Number(form.area),
      // board_member is intentionally NOT updated by residents — vaad-only field
      parking_spots: form.parking_spots,
      storage_number: form.storage_numbers[0] || '',
      key_numbers: form.key_numbers,
      parking_gate_phone: form.parking_gate_phones[0] || '',
      custom_fields: {
        ...cf,
        unit_type: form.unit_type,
        storage_numbers: form.storage_numbers,
        parking_gate_phones: form.parking_gate_phones,
        parking_lot: form.parking_lot || '',
      },
      notes: form.notes,
      updated_at: new Date().toISOString(),
    }).eq('id', unit.id).select()
    setSaving(false)
    if (error) { console.error('unit update error', error); setError('שגיאה בשמירת פרטי הדירה.'); return }
    // RLS that blocks the row returns success with 0 rows — surface that clearly.
    if (!data || data.length === 0) { setError('העדכון לא נשמר — ייתכן שאין הרשאה לעדכן דירה זו.'); return }
    setEditing(false)
    onSaved?.()
  }

  const cf = unit.custom_fields || {}
  const unitType = cf.unit_type || 'owned'
  const storageList = Array.isArray(cf.storage_numbers) && cf.storage_numbers.length ? cf.storage_numbers : (unit.storage_number ? [unit.storage_number] : [])
  const gatePhones = Array.isArray(cf.parking_gate_phones) && cf.parking_gate_phones.length ? cf.parking_gate_phones : (unit.parking_gate_phone ? [unit.parking_gate_phone] : [])
  const parkingList = Array.isArray(unit.parking_spots) ? unit.parking_spots : []
  const keyList = Array.isArray(unit.key_numbers) ? unit.key_numbers : []
  const effectiveFee = (unit.monthly_fee && unit.monthly_fee > 0) ? unit.monthly_fee : (building?.monthly_fee ?? null)
  const maxGatePhones = building?.max_gate_phones || 2
  const parkingLots = Array.isArray(building?.parking_lots) ? building.parking_lots : []

  const inputCls = 'mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400'

  return (
    <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Home className="h-4 w-4 text-blue-600" />
          <p className="font-bold text-[var(--text-primary)] text-[15px]">פרטי הדירה</p>
        </div>
        {!editing && (
          <button onClick={startEdit} className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">
            <Pencil className="h-3.5 w-3.5" /> עריכה
          </button>
        )}
      </div>

      {editing ? (
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-slate-500">מספר דירה
              <div className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-500 flex items-center justify-between">
                <span>{unit.unit_number || unit.number || '—'}</span>
                <span className="text-[10px] text-slate-400">לא ניתן לשינוי</span>
              </div>
            </label>
            <label className="text-xs text-slate-500">סוג
              <select value={form.unit_type} onChange={e => set('unit_type', e.target.value)} className={`${inputCls} bg-white`}>
                <option value="owned">בבעלות</option>
                <option value="rented">שכירות</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs text-slate-500">קומה
              <input type="number" value={form.floor} onChange={e => set('floor', e.target.value)} className={inputCls} />
            </label>
            <label className="text-xs text-slate-500">חדרים
              <input type="number" step="0.5" value={form.rooms} onChange={e => set('rooms', e.target.value)} className={inputCls} />
            </label>
            <label className="text-xs text-slate-500">שטח (מ״ר)
              <input type="number" value={form.area} onChange={e => set('area', e.target.value)} className={inputCls} />
            </label>
          </div>
          <ListEditor label="מספרי חניה" items={form.parking_spots} onChange={v => set('parking_spots', v)} placeholder="למשל: 12" />
          <ListEditor label="מספרי מחסן" items={form.storage_numbers} onChange={v => set('storage_numbers', v)} placeholder="למשל: B4" />
          <ListEditor label="מפתחות / תגים" items={form.key_numbers} onChange={v => set('key_numbers', v)} placeholder="למשל: A1" />
          <ListEditor label="טלפון לפתיחת שער חניה" items={form.parking_gate_phones} onChange={v => set('parking_gate_phones', v)} max={maxGatePhones} phone />
          {parkingLots.length > 0 && (
            <label className="text-xs text-slate-500 block">חניון
              <select value={form.parking_lot} onChange={e => set('parking_lot', e.target.value)} className={`${inputCls} bg-white`}>
                <option value="">ללא / לא נבחר</option>
                {parkingLots.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
          )}
          {/* "חבר ועד" is set by the vaad only — residents see it read-only below */}
          <label className="text-xs text-slate-500 block">הערות
            <textarea rows={2} value={form.notes} onChange={e => set('notes', e.target.value)} className={`${inputCls} resize-none`} />
          </label>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              עדכן פרטים
            </button>
            <button type="button" onClick={() => setEditing(false)}
              className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 text-sm font-medium hover:bg-slate-50 transition-colors">
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-0.5">
          <Row icon={Hash}    label="מספר דירה" value={unit.unit_number || unit.number} />
          <Row icon={Home}    label="סוג"       value={unitType === 'rented' ? 'שכירות' : 'בבעלות'} />
          <Row icon={Layers}  label="קומה"      value={unit.floor} />
          <Row icon={Home}    label="חדרים"     value={unit.rooms} />
          <Row icon={Ruler}   label="שטח"       value={unit.area ? `${unit.area} מ״ר` : ''} />
          <Row icon={Car}     label="חניות"     value={parkingList.join(', ')} />
          <Row icon={KeyRound} label="מחסנים"   value={storageList.join(', ')} />
          <Row icon={KeyRound} label="מפתחות"   value={keyList.join(', ')} />
          <Row icon={Phone}   label="שער חניה"  value={gatePhones.join(', ')} />
          {cf.parking_lot && <Row icon={Car} label="חניון" value={cf.parking_lot} />}
          <Row icon={Star}    label="חבר ועד"   value={unit.board_member ? 'כן' : 'לא'} />
          {effectiveFee != null && (
            <Row icon={CreditCard} label="דמי ועד" value={formatCurrency(effectiveFee)} />
          )}
          {unit.notes && <Row icon={StickyNote} label="הערות" value={unit.notes} />}
        </div>
      )}

      {/* ── Owner details — only for rented units (stored on the unit) ── */}
      {unitType === 'rented' && (
        <OwnerDetails unit={unit} onSaved={onSaved} />
      )}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════
   Residents — grouped by unit type (owned vs rented)
   ════════════════════════════════════════════════════════════════ */
const EMPTY_PERSON = { first_name: '', last_name: '', phone: '', email: '' }
const personFieldCls = 'px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400'

// Module-level so a parent re-render doesn't remount it (nested definitions
// recreate the component type every render and drop its DOM state).
function Row({ icon: Icon, label, value }) {
  return (
    <div className="flex items-start gap-2.5 text-sm py-1">
      <Icon className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
      <span className="text-slate-400 w-24 shrink-0">{label}</span>
      <span className="text-slate-700 font-medium">{value || '—'}</span>
    </div>
  )
}

// Module-level so it doesn't remount on each keystroke (would steal focus)
function PersonFields({ value, onChange }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <input type="text" required placeholder="שם פרטי *" value={value.first_name}
          onChange={e => onChange({ ...value, first_name: e.target.value })} className={personFieldCls} />
        <input type="text" placeholder="שם משפחה" value={value.last_name}
          onChange={e => onChange({ ...value, last_name: e.target.value })} className={personFieldCls} />
      </div>
      <input type="tel" inputMode="numeric" placeholder="טלפון (10 ספרות)" value={value.phone}
        onChange={e => onChange({ ...value, phone: sanitizePhone(e.target.value) })} className={`w-full ${personFieldCls}`} />
      <input type="email" placeholder="אימייל" value={value.email}
        onChange={e => onChange({ ...value, email: e.target.value })} className={`w-full ${personFieldCls}`} />
    </>
  )
}

// One titled card with add / edit / remove for a single resident group.
// resident_type is fixed per group (owner / tenant) — derived from unit type.
function ResidentGroup({ title, subtitle, icon: Icon, residents, defaultType, profile, onChanged, addLabel }) {
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState(EMPTY_PERSON)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(EMPTY_PERSON)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const hasPrimary = residents.some(r => r.is_primary)
  const editingRes = residents.find(r => r.id === editingId) || null
  const editingIsPrimary = !!editingRes?.is_primary
  // First resident in a unit becomes primary automatically.
  const newIsPrimary = residents.length === 0
  // Any phone provided must be exactly 10 digits; a primary needs name + 10-digit mobile + email.
  const phoneOk = (p) => !p || isValidPhone(p)
  const addValid = form.first_name.trim() && phoneOk(form.phone) && (!newIsPrimary || (isValidPhone(form.phone) && form.email.trim()))
  const editValid = editForm.first_name.trim() && phoneOk(editForm.phone) && (!editingIsPrimary || (isValidPhone(editForm.phone) && editForm.email.trim()))

  const add = async (e) => {
    e.preventDefault()
    if (form.phone && !isValidPhone(form.phone)) { setError('מספר טלפון חייב להיות בדיוק 10 ספרות'); return }
    if (!addValid) { setError(newIsPrimary ? 'לדייר הראשי חובה שם, נייד (10 ספרות) ומייל.' : 'יש למלא שם פרטי.'); return }
    setSaving(true); setError(null)
    const { error } = await supabase.from('unit_residents').insert({
      unit_id: profile.unit_id,
      first_name: form.first_name.trim(), last_name: form.last_name.trim(),
      phone: form.phone.trim(), email: form.email.trim(),
      resident_type: defaultType, is_primary: newIsPrimary,
    })
    setSaving(false)
    if (error) { console.error('resident insert error', error); setError('שגיאה בהוספה. נסה שוב.'); return }
    setForm(EMPTY_PERSON); setAdding(false); onChanged()
  }

  const startEdit = (r) => {
    setEditingId(r.id)
    setEditForm({ first_name: r.first_name || '', last_name: r.last_name || '', phone: r.phone || '', email: r.email || '' })
    setError(null)
  }
  const saveEdit = async (e) => {
    e.preventDefault()
    if (editForm.phone && !isValidPhone(editForm.phone)) { setError('מספר טלפון חייב להיות בדיוק 10 ספרות'); return }
    if (!editValid) { setError(editingIsPrimary ? 'לדייר הראשי חובה שם, נייד (10 ספרות) ומייל.' : 'יש למלא שם פרטי.'); return }
    setSaving(true); setError(null)
    const { error } = await supabase.from('unit_residents').update({
      first_name: editForm.first_name.trim(), last_name: editForm.last_name.trim(),
      phone: editForm.phone.trim(), email: editForm.email.trim(),
      updated_at: new Date().toISOString(),
    }).eq('id', editingId)
    setSaving(false)
    if (error) { console.error('resident update error', error); setError('שגיאה בעדכון.'); return }
    setEditingId(null); onChanged()
  }
  const remove = async (r) => {
    if (r.is_primary) { setError('לא ניתן להסיר דייר ראשי — הגדר דייר אחר כראשי תחילה.'); return }
    if (!window.confirm(`להסיר את ${r.first_name || 'הדייר'} מהדירה?`)) return
    const { error } = await supabase.from('unit_residents').update({ archived: true }).eq('id', r.id)
    if (error) { console.error('resident archive error', error); return }
    onChanged()
  }
  // Mark a resident as primary (requires mobile + email). Clears the previous primary.
  const makePrimary = async (r) => {
    if (r.is_primary) return
    if (!r.phone || !r.email) { setError('לדייר ראשי חובה נייד ומייל — עדכן את הפרטים תחילה.'); startEdit(r); return }
    setError(null)
    await supabase.from('unit_residents').update({ is_primary: false }).eq('unit_id', profile.unit_id).eq('archived', false)
    const { error } = await supabase.from('unit_residents').update({ is_primary: true }).eq('id', r.id)
    if (error) { console.error('set primary error', error); setError('שגיאה בהגדרת דייר ראשי.'); return }
    onChanged()
  }

  return (
    <div className="bg-[var(--surface)] rounded-[var(--radius-lg)] shadow-[var(--shadow)] border border-[var(--border)] p-5">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-blue-500" />
          <p className="font-bold text-[var(--text-primary)] text-[15px]">{title}</p>
        </div>
        <button onClick={() => { setAdding(a => !a); setError(null) }}
          className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">
          {adding ? <><X className="h-3.5 w-3.5" /> ביטול</> : <><Plus className="h-3.5 w-3.5" /> {addLabel}</>}
        </button>
      </div>
      {subtitle && <p className="text-xs text-slate-400 mb-3">{subtitle}</p>}
      {!subtitle && <div className="mb-3" />}

      {adding && (
        <form onSubmit={add} className="space-y-3 mb-4 p-3 rounded-xl bg-slate-50 border border-slate-100">
          {newIsPrimary && (
            <p className="text-xs text-amber-600 flex items-center gap-1">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              דייר ראשי — נייד ומייל חובה
            </p>
          )}
          <PersonFields value={form} onChange={setForm} />
          {error && <p className="text-xs text-red-500">{error}</p>}
          <button type="submit" disabled={saving || !addValid}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            הוספה
          </button>
        </form>
      )}

      {!adding && !editingId && error && <p className="text-xs text-red-500 mb-2">{error}</p>}
      {residents.length > 0 && !hasPrimary && (
        <p className="text-xs text-amber-600 mb-2 flex items-center gap-1">
          <Star className="h-3 w-3" /> יש להגדיר דייר ראשי (לחיצה על הכוכב)
        </p>
      )}

      {residents.length === 0 ? (
        <p className="text-sm text-slate-400 text-center py-2">יש להוסיף לפחות דייר אחד (ייקבע כראשי)</p>
      ) : (
        <div className="space-y-2">
          {residents.map(r => {
            const name = `${r.first_name || ''} ${r.last_name || ''}`.trim() || '—'
            const initial = (r.first_name || '?').charAt(0)

            if (editingId === r.id) {
              return (
                <form key={r.id} onSubmit={saveEdit} className="space-y-3 p-3 rounded-xl bg-slate-50 border border-blue-200">
                  <PersonFields value={editForm} onChange={setEditForm} />
                  {error && <p className="text-xs text-red-500">{error}</p>}
                  <div className="flex gap-2">
                    <button type="submit" disabled={saving || !editValid}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-40 transition-colors">
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      עדכן פרטים
                    </button>
                    <button type="button" onClick={() => setEditingId(null)}
                      className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 text-sm font-medium hover:bg-slate-50 transition-colors">
                      ביטול
                    </button>
                  </div>
                </form>
              )
            }

            return (
              <div key={r.id} className="flex items-center gap-3 py-2 px-3 rounded-lg bg-slate-50">
                <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-sm font-bold shrink-0">
                  {initial}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800 truncate">
                    {name}
                    {r.is_primary && <span className="text-[10px] text-blue-600 font-medium mr-1.5">• ראשי</span>}
                  </p>
                  {(r.phone || r.email) && (
                    <p className="text-xs text-slate-400 truncate">{[r.phone, r.email].filter(Boolean).join(' • ')}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => makePrimary(r)} title={r.is_primary ? 'דייר ראשי' : 'הגדר כדייר ראשי'}
                    className={`p-1.5 ${r.is_primary ? 'text-amber-500' : 'text-slate-300 hover:text-amber-500'}`}>
                    <Star className={`h-3.5 w-3.5 ${r.is_primary ? 'fill-amber-400' : ''}`} />
                  </button>
                  <button onClick={() => startEdit(r)} className="p-1.5 text-slate-400 hover:text-blue-600" title="עריכה">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {!r.is_primary && (
                    <button onClick={() => remove(r)} className="p-1.5 text-slate-400 hover:text-red-500" title="הסרה">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ResidentsSection({ unit, residents, profile, onChanged }) {
  const unitType = unit?.custom_fields?.unit_type || 'owned'
  // "דיירי הדירה" always lists everyone who lives in the unit, unchanged when
  // the unit type is toggled. Owner contact info lives separately in the unit
  // card (custom_fields.owner), so nothing here is reclassified.
  const defaultType = unitType === 'rented' ? 'tenant' : 'owner'

  return (
    <ResidentGroup
      title="דיירי הדירה" icon={Users} residents={residents} defaultType={defaultType}
      profile={profile} onChanged={onChanged} addLabel="הוסף דייר"
    />
  )
}
