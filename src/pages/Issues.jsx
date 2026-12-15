import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { callVaadAgent } from '@/lib/vaadAgent'
import { useCollection, useRealtimeCollection, useBuildingContext } from '@/hooks/useStore'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { TabGroup } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DetailModal, DetailRow } from '@/components/common/DetailModal'
import { DeleteConfirm } from '@/components/common/DeleteConfirm'
import { SearchBar } from '@/components/common/SearchBar'
import { EmptyState } from '@/components/common/EmptyState'
import { FormField, FormSelect, FormTextarea } from '@/components/common/FormField'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { FilterPills } from '@/components/common/FilterPills'
import { formatCurrency, formatDate, sortByUnitNumber } from '@/lib/utils'
import { rankVendorsForIssue, QUOTE_FANOUT, vendorGreeting } from '@/lib/vendorMatch'
import { decideHandling } from '@/lib/handling'
import { vendorDistanceKm, formatKm } from '@/lib/geo'
import { IssueVendorDetails } from '@/components/issues/IssueVendorDetails'
import { issueBriefLink } from '@/lib/issueBrief'
import { waLink, telHref, isWhatsappable, waNumber } from '@/lib/phone'
import { sendOrOpen, isWhatsappSystemEnabled, systemSendWhatsapp } from '@/lib/whatsapp'
import { notifyIssueStatus, notifyIssueOpened, notifyIssueDispatch, describeIssueNotified } from '@/lib/notify'
import { useAuth } from '@/hooks/useAuth'
import { MgmtForwardButton } from '@/components/issues/MgmtForward'
import { VendorForwardButton } from '@/components/issues/VendorForward'
import { mgmtReportedDone } from '@/lib/issueStatus'
import {
  loadServiceConfig, loadPunchBalance, punchesFor, isOffHours, punchRules,
  loadBuildingBilling, loadPriceLists, partLineTotal,
  HANDLER_LABELS, HANDLER_KIND_LABELS, stageLabel,
} from '@/lib/servicePlans'
import { ISSUE_CATEGORIES } from '@/lib/constants'
import { slaDaysFor } from '@/lib/vendorGroups'
import { isEmergency, emergencyVendorFor } from '@/lib/emergency'
import { analyzeQuotes } from '@/lib/quotes'
import { toast, toastError } from '@/lib/toast'
import {
  AlertTriangle, Plus, Pencil, Trash2, CheckCircle2, Clock,
  FileText, Calendar, Users, LayoutList, Columns3,
  ArrowRight, Send, Check, X, Sparkles, Copy, CheckCheck, RefreshCw, Wrench,
  Download, GitBranch, ClipboardList, ShieldAlert, Timer, Search,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useUnitDirectory } from '@/hooks/useUnitDirectory'
import { isOpenIssueStatus } from '@/lib/issueStatus'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * The analysis really does take 40–60s (measured: 46s against the model the
 * vaad-agent function uses). A bare spinner with no clock reads as "broken",
 * and people close the dialog before it ever answers — so show the seconds and
 * say up front how long it takes.
 */
const AiWaiting = ({ secs }) => (
  <div className="flex flex-col items-center gap-2 py-8">
    <div className="flex items-center gap-3">
      <RefreshCw className="h-5 w-5 animate-spin text-[var(--primary)]" />
      <span className="text-[var(--text-secondary)]">Claude מנתח את התקלה... {secs} שנ׳</span>
    </div>
    <span className="text-[11px] text-[var(--text-muted)]">
      הניתוח לוקח בדרך כלל 40–60 שניות. התוצאה נשמרת ל-24 שעות, כך שפתיחה חוזרת תהיה מיידית.
    </span>
  </div>
)

const STATUSES = ['reported', 'pending_committee', 'acknowledged', 'approved_for_quotes', 'quoted', 'approved', 'scheduled', 'in_progress', 'completed', 'closed']

// Five committee-facing statuses. Internally an issue still carries a
// fine-grained status (reported, approved_for_quotes, quoted, scheduled…) that
// drives the per-step workflow; for the board, badges, filters and the edit
// form we collapse them into these five so the committee sees one simple
// lifecycle: חדשה → בטיפול → לתשלום וסגירה → סגורה, plus נדחתה (committee
// decided not to handle). STATUSES (above) stays as the fine-grained order used
// by the workflow's internal step transitions.
const STATUS_BUCKETS = [
  { key: 'new',              label: 'חדשה',          variant: 'danger'  },
  { key: 'in_progress',      label: 'בטיפול',         variant: 'info'    },
  { key: 'awaiting_payment', label: 'טופלה',          variant: 'warning' },
  { key: 'closed',           label: 'סגורה',          variant: 'success' },
  { key: 'rejected',         label: 'נסגרה ללא טיפול', variant: 'default' },
]
const BUCKET_MAP = Object.fromEntries(STATUS_BUCKETS.map((b) => [b.key, b]))
const STATUS_TO_BUCKET = {
  // 'acknowledged' is written by every first act on an issue (taken by ועד1,
  // sent to a handyman, acknowledged by hand), so it already reads as handled.
  reported: 'new', pending_committee: 'new', new: 'new', open: 'new',
  acknowledged: 'in_progress', approved_for_quotes: 'in_progress', quoted: 'in_progress', approved: 'in_progress',
  scheduled: 'in_progress', in_progress: 'in_progress',
  completed: 'awaiting_payment', awaiting_payment: 'awaiting_payment',
  closed: 'closed', resolved: 'closed',
  rejected: 'rejected', declined: 'rejected',
}
const bucketOf = (s) => STATUS_TO_BUCKET[s] || 'new'
const bucketInfo = (s) => BUCKET_MAP[bucketOf(s)] || STATUS_BUCKETS[0]
// When the committee picks a bucket manually in the edit form, store a
// representative fine status so the per-step quick-actions keep working.
// The stages that genuinely come before a quote exists. Spelled out rather
// than derived by index, so a status missing from STATUSES can never be read
// as "earlier than everything".
// Where each vendor stands in the WhatsApp quote conversation.
const QUOTE_STAGE_LABELS = {
  offered: 'נשלחה פנייה',
  awaiting_amount: 'מעוניין — ממתין לסכום',
  visit_requested: 'ביקש ביקור לפני מחיר',
  awaiting_date: 'נתן מחיר — ממתין למועד',
  submitted: 'הגיש הצעה',
  won: 'נבחר',
  lost: 'לא נבחר',
  declined: 'לא מעוניין',
  expired: 'לא הגיש בזמן',
}
const QUOTE_STATUS_LABELS = { pending: 'ממתין', received: 'התקבל', accepted: 'נבחר', rejected: 'נדחה', declined: 'לא מעוניין', expired: 'לא הגיש בזמן' }
const QUOTE_CHOICE_LABELS = { take: 'הוועד סגר עם הספק', coordinate: 'ועד1 מתאמת, איש האחזקה מלווה', reject: 'הוועד דחה' }
const HANDYMAN_REPLY_LABELS = { offered: 'איש האחזקה טרם ענה', coming: 'איש האחזקה: אגיע', declined: 'איש האחזקה: לא יכול' }

const PRE_QUOTE_STATUSES = ['reported', 'pending_committee', 'acknowledged', 'approved_for_quotes']

const BUCKET_TO_STATUS = {
  new: 'reported', in_progress: 'in_progress',
  awaiting_payment: 'completed', closed: 'closed', rejected: 'rejected',
}
// Buckets that count as "done" — excluded from SLA timers and "ללא מלווה" nags.
const DONE_BUCKETS = new Set(['awaiting_payment', 'closed', 'rejected'])
const isDone = (s) => DONE_BUCKETS.has(bucketOf(s))
// An issue a committee member passed to the building's management company reads
// as theirs on every screen until it is done, whatever its fine status.
const withMgmt = (iss) => !!(iss.mgmt_forwarded_at ?? iss.mgmtForwardedAt) && !isDone(iss.status)
// The committee passed it to the building's own contractor, and waits for it.
const atContractor = (iss) => iss.handler === 'committee' && iss.handler_kind === 'contractor' && iss.stage === 'sent_to_vendor' && !!iss.vendor_name && !isDone(iss.status)
const statusInfo = (iss) => {
  if (iss.duplicate_of && bucketOf(iss.status) === 'rejected') return { ...BUCKET_MAP.rejected, label: 'אוחדה' }
  if (!withMgmt(iss) && atContractor(iss)) return { ...BUCKET_MAP.in_progress, label: `אצל ${iss.vendor_name}` }
  if (!withMgmt(iss)) return bucketInfo(iss.status)
  // They say it is done; it stays open here until the committee confirms.
  if (mgmtReportedDone(iss)) return { ...BUCKET_MAP.awaiting_payment, label: 'דווח שטופל · ממתין לאישור הוועד' }
  return { ...BUCKET_MAP.in_progress, label: 'בטיפול חברת הניהול' }
}

// Which set of actions an issue offers.
//
// Status answers "where is it" for the resident. It cannot also answer "whose
// court is the ball in", which is what the buttons depend on, so that lives in
// `handler`:
//   triage  nobody has taken it yet: the committee picks one of three —
//           handle it ourselves, hand it to the management side, or close it
//           without treatment (with a reason the resident is told).
//   manage  handed over, and the viewer IS the management side: vendor tools
//           plus finish-and-punch.
//   watch   handed over, and the viewer is the committee: status only.
//           On the managed plan a new fault starts here for the committee
//           and at `manage` for the management side — nobody has to hand it
//           over.
//   legacy  everything else, including the committee handling it itself —
//           the pre-existing buttons.
// Until migration 030 is applied svc.ready is false and every issue is legacy,
// so nothing writes to columns that do not exist yet.
function flowFor(iss, svc) {
  if (!svc?.ready) return 'legacy'
  const s = iss.status
  const managed = svc.planOf?.(iss.buildingId) === 'managed'
  if (!iss.handler && ['reported', 'pending_committee', 'acknowledged', 'approved_for_quotes'].includes(s)) {
    if (managed) return svc.isAdmin ? 'manage' : 'watch'
    return 'triage'
  }
  if (iss.handler === 'management' && !isDone(s) && s !== 'completed') return svc.isAdmin ? 'manage' : 'watch'
  return 'legacy'
}

// Two urgencies. 'low' and 'urgent' are older values, read as regular and urgent.
const REGULAR = { label: 'רגילה', variant: 'default', order: 2, color: 'bg-slate-100 text-slate-700' }
const URGENT = { label: 'דחופה', variant: 'danger', order: 1, color: 'bg-red-100 text-red-800' }
const PRIORITY_MAP = { low: REGULAR, medium: REGULAR, high: URGENT, urgent: URGENT }


const CATEGORY_OPTIONS = ISSUE_CATEGORIES.map((c) => ({ value: c, label: c }))

const PRIORITY_OPTIONS = [
  { value: 'medium', label: 'רגילה' },
  { value: 'high', label: 'דחופה' },
]
const plainPriority = (p) => (isEmergency({ priority: p }) ? 'high' : 'medium')

const STATUS_OPTIONS = STATUS_BUCKETS.map((b) => ({ value: b.key, label: b.label }))

const STATUS_FILTERS = [
  { key: 'all', label: 'הכל' },
  ...STATUS_BUCKETS.map((b) => ({ key: b.key, label: b.label })),
]

const PRIORITY_FILTERS = [{ key: 'all', label: 'הכל' }, ...PRIORITY_OPTIONS.map((p) => ({ key: p.value, label: p.label }))]

const ISSUE_TEMPLATES = [
  { label: 'נזילת מים', title: 'נזילת מים', category: 'אינסטלציה', priority: 'high' },
  { label: 'תקלת חשמל', title: 'תקלת חשמל', category: 'חשמל', priority: 'high' },
  { label: 'מעלית תקועה', title: 'מעלית תקועה', category: 'מעלית', priority: 'high' },
  { label: 'דלת/חלון שבור', title: 'דלת/חלון שבור', category: 'מבנה', priority: 'medium' },
  { label: 'ניקיון', title: 'בעיית ניקיון', category: 'ניקיון', priority: 'medium' },
  { label: 'רעש/מטרד', title: 'תלונת רעש', category: 'רעש', priority: 'medium' },
  { label: 'חניה', title: 'בעיית חניה', category: 'חניה', priority: 'medium' },
]

const EMPTY_FORM = {
  buildingId: '',
  unitId: '',
  title: '',
  description: '',
  priority: 'medium',
  status: 'reported',
  category: '',
  reportedAt: '',
  resolvedAt: '',
  scheduledDate: '',
  vendor_name: '',
  cost: '',
  estimatedCost: '',
  assigned_to: '',
  photo_url: '',
}

const QUOTE_FILTERS = [
  { key: 'all', label: 'הכל' },
  { key: 'yes', label: 'יש הצעות' },
  { key: 'no', label: 'ללא הצעות' },
]

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function timeAgo(dateStr) {
  if (!dateStr) return ''
  const now = new Date()
  // A date without a time is counted in days, not from midnight UTC.
  if (String(dateStr).length <= 10) {
    const days = Math.round((new Date(now.toLocaleDateString('en-CA')) - new Date(dateStr)) / 86400000)
    if (days <= 0) return 'היום'
    if (days === 1) return 'אתמול'
    if (days < 30) return `לפני ${days} ימים`
  }
  const then = new Date(dateStr)
  const diffMs = now - then
  if (diffMs < 0) return ''
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 60) return `לפני ${diffMins} דקות`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `לפני ${diffHours} שעות`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 30) return `לפני ${diffDays} ימים`
  const diffMonths = Math.floor(diffDays / 30)
  return `לפני ${diffMonths} חודשים`
}

function isOverdueSLA(issue) {
  if (!issue.reportedAt || issue.status === 'completed' || issue.status === 'closed') return false
  // The same rule as the weekly digest: days allowed per category.
  const slaHours = slaDaysFor(issue.category) * 24
  const now = new Date()
  const reported = new Date(issue.reportedAt)
  const diffHours = (now - reported) / (1000 * 60 * 60)
  return diffHours > slaHours
}

function getAvgResolutionDays(issues) {
  const resolved = issues.filter((i) => i.resolvedAt && i.reportedAt)
  if (resolved.length === 0) return 0
  const total = resolved.reduce((sum, i) => {
    const diff = new Date(i.resolvedAt) - new Date(i.reportedAt)
    return sum + diff / (1000 * 60 * 60 * 24)
  }, 0)
  return Math.round(total / resolved.length)
}

// ---------------------------------------------------------------------------
// IssueCard component (memoized)
// ---------------------------------------------------------------------------

const PRIORITY_ACCENT = {
  urgent: 'bg-red-500',
  high: 'bg-red-500',
  medium: 'bg-slate-300',
  low: 'bg-slate-300',
}

const IssueCard = React.memo(function IssueCard({
  iss,
  unit,
  issueQuotes,
  buildingName,
  accompanier,
  onOpen,
  onAcknowledge,
  onOpenQuoteDialog,
  onOpenVendorAssign,
  onOpenSchedule,
  onOpenComplete,
  onClose,
  svc,
  onSelfHandle,
  onTransfer,
  onCloseNoFix,
  onFinishWork,
}) {
  const priority = PRIORITY_MAP[iss.priority] || PRIORITY_MAP.medium
  const status = statusInfo(iss)
  const pendingCount = issueQuotes.filter((q) => q.status === 'pending').length
  const receivedCount = issueQuotes.filter((q) => q.status === 'received').length
  const displayCost = iss.cost != null && iss.cost !== '' ? iss.cost
    : iss.estimatedCost != null && iss.estimatedCost !== '' ? iss.estimatedCost : null

  // SLA badge (inlined)
  const isOverdue = !isDone(iss.status) && isOverdueSLA(iss)

  const slaBadge = iss.reportedAt && !isDone(iss.status) ? (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${isOverdue ? 'text-red-600' : 'text-green-600'}`}>
      <Clock className="h-3 w-3" />
      {isOverdue ? 'באיחור' : 'בזמן'}
    </span>
  ) : null

  // Quick actions
  const actions = []
  const s = iss.status
  const flow = flowFor(iss, svc)
  const legacyOrManage = flow === 'legacy' || flow === 'manage'
  if (flow === 'triage') {
    actions.push(
      <Button key="transfer" size="sm" onClick={(e) => { e.stopPropagation(); onTransfer(iss) }}>
        <ArrowRight className="h-3.5 w-3.5" /> ועד1 תטפל
      </Button>,
      <Button key="self" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onSelfHandle(iss) }}>
        <Wrench className="h-3.5 w-3.5" /> הוועד מטפל
      </Button>,
      <Button key="done" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onOpenComplete(iss) }}>
        <CheckCircle2 className="h-3.5 w-3.5" /> כבר טופל
      </Button>,
      <Button key="nofix" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onCloseNoFix(iss) }}>
        <X className="h-3.5 w-3.5" /> סגור ללא טיפול
      </Button>
    )
  }
  if (s === 'reported' && flow === 'legacy') {
    actions.push(
      <Button key="ack" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onAcknowledge(iss) }}>
        <Check className="h-3.5 w-3.5" /> אשר
      </Button>
    )
  }
  if ((s === 'reported' || s === 'acknowledged') && legacyOrManage && svc.isAdmin) {
    actions.push(
      <Button key="quote" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onOpenQuoteDialog(iss) }}>
        <FileText className="h-3.5 w-3.5" /> בקש הצעת מחיר
      </Button>
    )
  }
  if (!iss.vendor_name && ['reported','acknowledged','quoted','approved'].includes(s) && legacyOrManage) {
    actions.push(
      <Button key="vendor" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onOpenVendorAssign(iss) }}>
        <Users className="h-3.5 w-3.5" /> קבע ספק
      </Button>
    )
  }
  if (s === 'approved') {
    actions.push(
      <Button key="sched" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onOpenSchedule(iss) }}>
        <Calendar className="h-3.5 w-3.5" /> תזמן
      </Button>
    )
  }
  if (flow === 'manage') {
    actions.push(
      <Button key="finish" size="sm" onClick={(e) => { e.stopPropagation(); onFinishWork(iss) }}>
        <CheckCircle2 className="h-3.5 w-3.5" /> סיום טיפול וניקוב
      </Button>
    )
  }
  if (['scheduled','in_progress'].includes(s) && flow === 'legacy') {
    actions.push(
      <Button key="complete" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onOpenComplete(iss) }}>
        <CheckCircle2 className="h-3.5 w-3.5" /> סמן כבוצע
      </Button>
    )
  }
  if (s === 'completed') {
    actions.push(
      <Button key="close" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); onClose(iss) }}>
        <X className="h-3.5 w-3.5" /> סגור
      </Button>
    )
  }

  return (
    <div
      className="rounded-xl border border-[var(--border)] bg-white p-4 hover:shadow-md hover:border-slate-300 transition-all group relative overflow-hidden cursor-pointer"
      onClick={() => onOpen(iss)}
    >
      <div className={`absolute top-0 left-0 right-0 h-1 ${PRIORITY_ACCENT[iss.priority] || 'bg-slate-300'}`} />
      <div className="pt-1">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <Badge variant={priority.variant}>{priority.label}</Badge>
            {['urgent', 'high'].includes(iss.priority) && !iss.handler && !isDone(iss.status) && <span className="px-1.5 py-0.5 rounded bg-[var(--danger)] text-white text-[11px] font-bold">דחוף · ממתין להחלטת הוועד</span>}
            {iss.category && <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">{iss.category}</span>}
          </div>
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
        <h3 className="text-[14px] font-semibold text-[var(--text-primary)] mb-2 line-clamp-2">
          {(iss.ticket_no ?? iss.ticketNo) && <span className="text-[var(--primary)] font-bold num-tabular">#{iss.ticket_no ?? iss.ticketNo} </span>}
          {iss.title}
        </h3>
        {unit && <p className="text-[12px] font-semibold text-[var(--text-secondary)] mb-1">{unit.label}</p>}
        {iss.description && <p className="text-[12px] text-[var(--text-muted)] line-clamp-2 mb-3">{iss.description}</p>}
        <div className="flex items-center gap-3 mb-3">
          {slaBadge}
          {issueQuotes.length > 0 && (
            <span className="text-[11px] text-[var(--primary)] font-medium">
              {pendingCount > 0 && `${pendingCount} ממתינות`}
              {pendingCount > 0 && receivedCount > 0 && ', '}
              {receivedCount > 0 && `${receivedCount} התקבלו`}
              {pendingCount === 0 && receivedCount === 0 && `${issueQuotes.length} הצעות`}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-[var(--border-light,var(--border))]">
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] flex-wrap">
            {iss.reportedAt && <span>{timeAgo(iss.reportedAt)}</span>}
            {iss.vendor_name && <span>{iss.reportedAt ? '·' : ''} {iss.vendor_name}</span>}
            {buildingName && <span>· {buildingName}</span>}
            {iss.handler && (
              <span className="text-[var(--text-secondary)]">
                · מטפל: {HANDLER_LABELS[iss.handler]}{iss.handler_kind ? ` (${HANDLER_KIND_LABELS[iss.handler_kind]})` : ''}
                {iss.stage && !isDone(iss.status) ? ` · ${stageLabel(iss)}` : ''}
                {iss.handler_kind === 'handyman' && iss.handyman_reply && !isDone(iss.status)
                  ? ` · ${HANDYMAN_REPLY_LABELS[iss.handyman_reply]}${iss.handyman_eta ? `: ${iss.handyman_eta}` : ''}` : ''}
              </span>
            )}
            {accompanier
              ? <span className="text-[var(--text-secondary)]">· 👤 מלווה: {accompanier}</span>
              : (!isDone(iss.status) && <span className="text-amber-600 font-medium">· ללא מלווה</span>)}
          </div>
          {displayCost != null && <span className="text-[12px] font-semibold text-[var(--text-primary)]">{formatCurrency(displayCost)}</span>}
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        )}
      </div>
    </div>
  )
})

// ---------------------------------------------------------------------------
// Ledger row (Civic Blue issues table). Same next-step logic as IssueCard,
// surfaced as one primary action so the committee can advance an issue
// without opening it.
// ---------------------------------------------------------------------------

/** A ועד1 quote round still collecting / awaiting the committee — nothing to finish yet. */
const inQuoteRound = (iss) => iss.handler_kind === 'vendor' && ['acknowledged', 'quoted'].includes(iss.status)

/** The committee chose a vendor and asked ועד1 to coordinate: what is missing is a date. */
const awaitingDate = (iss) => iss.handler === 'management' && iss.handler_kind === 'vendor'
  && iss.stage === 'awaiting_assignment' && !!iss.vendor_name

/**
 * An open issue nobody handles, in a status the legacy buttons do not cover
 * (an old 'quoted' with no quote round). Its window used to open with no
 * action at all; it gets the triage choices instead.
 */
function orphaned(iss, svc) {
  if (!svc?.ready || iss.handler || flowFor(iss, svc) !== 'legacy') return false
  const s = iss.status
  if (isDone(s) || ['reported', 'approved', 'scheduled', 'in_progress', 'completed'].includes(s)) return false
  if (svc.isAdmin && (s === 'acknowledged' || (!iss.vendor_name && s === 'quoted'))) return false
  return true
}

function nextAction(iss, svc) {
  const s = iss.status
  const flow = flowFor(iss, svc)
  if (flow === 'triage') return { key: 'open', label: 'בחר טיפול', icon: ArrowRight }
  if (flow === 'watch') return null
  if (flow === 'manage' && inQuoteRound(iss)) return { key: 'open', label: 'הצעות מחיר', icon: FileText }
  if (flow === 'manage' && awaitingDate(iss)) return { key: 'sched', label: 'קבע מועד', icon: Calendar }
  if (flow === 'manage') return { key: 'finish', label: 'סיום טיפול', icon: CheckCircle2 }
  if (s === 'reported') return { key: 'ack', label: 'אשר', icon: Check }
  // The vendor pool is ועד1's: a committee handling it itself has no vendor actions.
  if (s === 'acknowledged' && svc.isAdmin) return { key: 'quote', label: 'בקש הצעה', icon: FileText }
  if (!iss.vendor_name && ['quoted', 'approved'].includes(s) && svc.isAdmin) return { key: 'vendor', label: 'קבע ספק', icon: Users }
  if (!svc.isAdmin && ['acknowledged', 'quoted', 'approved'].includes(s)) return { key: 'complete', label: 'סמן כבוצע', icon: CheckCircle2 }
  if (s === 'approved') return { key: 'sched', label: 'תזמן', icon: Calendar }
  if (['scheduled', 'in_progress'].includes(s)) return { key: 'complete', label: 'סמן כבוצע', icon: CheckCircle2 }
  if (s === 'completed') return { key: 'close', label: 'סגור', icon: X }
  // No open issue is left without a next step: one that fell between the
  // cases above (a vendor chosen, a visit date gone by) can still be finished.
  if (!isDone(s)) return { key: 'complete', label: 'סיום טיפול', icon: CheckCircle2 }
  return null
}

const IssueRow = React.memo(function IssueRow({ iss, unit, onOpen, onAction, svc }) {
  const priority = PRIORITY_MAP[iss.priority] || PRIORITY_MAP.medium
  const status = statusInfo(iss)
  const urgent = iss.priority === 'urgent' || iss.priority === 'high'
  const done = isDone(iss.status)
  const overdue = !done && isOverdueSLA(iss)
  const act = nextAction(iss, svc)
  return (
    <tr onClick={() => onOpen(iss)} className={`cursor-pointer ${urgent && !done ? '!bg-[var(--danger-light)]/25' : ''}`}>
      <td className="whitespace-nowrap">
        <span className="text-[14px] font-bold text-[var(--primary)] num-tabular">#{iss.ticket_no || '—'}</span>
      </td>
      <td className="min-w-[200px]">
        <p className={`text-[14px] leading-snug ${urgent && !done && !iss.handler ? 'font-extrabold text-[var(--danger)]' : 'font-semibold text-[var(--text-primary)]'}`}>{iss.title}</p>
        <div className="flex items-center gap-1.5 mt-1">
          {urgent && !done && !iss.handler && <span className="px-1.5 py-0.5 rounded bg-[var(--danger)] text-white text-[11px] font-bold">דחוף · ממתין להחלטת הוועד</span>}
          {iss.category && <span className="px-1.5 py-0.5 rounded border border-[var(--primary)]/20 bg-[var(--surface-secondary)] text-[var(--primary-dark)] text-[11px]">{iss.category}</span>}
          {iss.photo_url && <span className="text-[11px] text-[var(--text-muted)]">📷</span>}
        </div>
      </td>
      <td className="whitespace-nowrap">
        {unit ? (
          <>
            <span className="text-[13px] font-semibold num-tabular">דירה {unit.number}</span>
            {unit.name && <span className="block text-[11px] text-[var(--text-muted)]">{unit.name}</span>}
          </>
        ) : <span className="text-[12px] text-[var(--text-muted)]">שטח משותף</span>}
      </td>
      <td className="whitespace-nowrap">
        <Badge variant={urgent ? 'danger' : 'neutral'}>
          {urgent && <span className="h-1.5 w-1.5 rounded-full bg-current" />}{priority.label}
        </Badge>
      </td>
      <td className="whitespace-nowrap"><Badge variant={status.variant === 'danger' ? 'info' : status.variant}>{status.label}</Badge></td>
      <td className="whitespace-nowrap text-[12px]">
        {iss.vendor_name ? <span className="font-medium text-[var(--text-primary)]">{iss.vendor_name}</span> : <span className="text-[var(--text-muted)]">טרם שויך</span>}
      </td>
      <td className="whitespace-nowrap">
        {iss.scheduledDate ? (
          <>
            <span className="text-[12px] font-semibold text-[var(--primary-dark)] num-tabular">{formatDate(iss.scheduledDate)}</span>
            <span className="block text-[11px] text-[var(--text-muted)]">ביקור מתוזמן</span>
          </>
        ) : done ? (
          <span className="text-[12px] text-[var(--success)] font-medium">{iss.resolvedAt ? formatDate(iss.resolvedAt) : 'טופל'}</span>
        ) : (
          <>
            <span className={`text-[12px] font-semibold ${overdue ? 'text-[var(--danger)]' : 'text-[var(--text-secondary)]'}`}>{overdue ? 'באיחור' : 'בזמן'}</span>
            {iss.reportedAt && <span className="block text-[11px] text-[var(--text-muted)]">{timeAgo(iss.reportedAt)}</span>}
          </>
        )}
      </td>
      <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
        {act && (
          <button
            onClick={() => onAction(act.key, iss)}
            className="h-8 px-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-container)] text-[var(--primary)] text-[12px] font-semibold inline-flex items-center gap-1 transition-colors"
          >
            <act.icon className="h-3.5 w-3.5" />{act.label}
          </button>
        )}
      </td>
    </tr>
  )
})

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

// ועד1's queue: issues waiting for ועד1 to choose handyman or vendor quotes
// (the committee said "ועד1 תטפל", the category routes to ועד1, or an
// emergency nobody answered). Admin only; the same choice as the WhatsApp buttons.
const SUGGEST_HE = { handyman: 'איש האחזקה', quotes: 'הצעות מספקים' }
function Vaad1Decisions() {
  const [rows, setRows] = useState([])
  const [busy, setBusy] = useState('')
  const load = useCallback(() => {
    supabase.from('issues').select('id, title, ticket_no, priority, category, vaad1_suggestion, vaad1_asked_at, buildings(name)')
      .eq('stage', 'awaiting_vaad1').order('vaad1_asked_at')
      .then(({ data }) => setRows(data || []), () => {})
  }, [])
  useEffect(() => { load() }, [load])
  const decide = async (id, mode) => {
    setBusy(id + mode)
    const { data, error } = await supabase.functions.invoke('whatsapp', { body: { action: 'vaad1-decide', issueId: id, mode } })
    setBusy('')
    if (error || !data?.ok) toastError(data?.text || 'הפעולה נכשלה')
    else toast(mode === 'quotes' ? 'נשלח לספקים להצעות' : 'נשלח לאיש האחזקה')
    load()
  }
  if (!rows.length) return null
  return (
    <div className="rounded-[var(--radius)] border border-[var(--warning,#d97706)] bg-[var(--surface)] p-4 space-y-3">
      <p className="text-[14px] font-bold">ממתינות להחלטת ועד1 ({rows.length})</p>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between border-t border-[var(--border-light)] pt-2">
          <div className="min-w-0 text-[13px]">
            <p className="font-semibold truncate">
              {isEmergency(r) ? '⚠️ ' : ''}{r.ticket_no ? `#${r.ticket_no} ` : ''}{r.title}
            </p>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {r.buildings?.name || ''}{r.category ? ` · ${r.category}` : ''} · המלצה: {SUGGEST_HE[r.vaad1_suggestion] || '—'}
              {['urgent', 'high'].includes(r.priority) ? ' · דחופה, ממתינה להחלטה שלך' : ''}
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button size="sm" variant={r.vaad1_suggestion === 'handyman' ? 'default' : 'outline'} disabled={!!busy} onClick={() => decide(r.id, 'handyman')}>איש אחזקה</Button>
            <Button size="sm" variant={r.vaad1_suggestion === 'quotes' ? 'default' : 'outline'} disabled={!!busy} onClick={() => decide(r.id, 'quotes')}>הצעות מספקים</Button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Issues() {
  const { buildings, selectedBuilding } = useBuildingContext()
  // Building-scoped SERVER-SIDE (vendors/supervisors stay global); unselected building yields [].
  const scope = { building_id: selectedBuilding?.id }
  const { data: allIssues, create, update, remove, isSaving, isLoading } = useRealtimeCollection('issues', scope)
  const dir = useUnitDirectory(selectedBuilding?.id)
  const { data: allUnits } = useCollection('units', scope)
  const { data: vendorRows } = useCollection('vendors')
  // ועד1's own handyman is reached through "טיפול ועד1", not picked as a pool vendor.
  const allVendors = useMemo(() => vendorRows.filter((v) => !v.is_internal), [vendorRows])
  const { data: supervisors } = useCollection('supervisors')
  const { data: allQuotes, create: createQuote, update: updateQuote, refresh: refreshQuotes } = useCollection('quotes', scope)

  // State
  const [search, setSearch] = useState('')
  // Data is already scoped to the sidebar's building; the per-page building
  // pills were redundant and are gone.
  const buildingFilter = 'all'
  const [statusFilter, setStatusFilter] = useState('all')
  // A summary tile pressed at the top: the list shows exactly the issues that
  // tile counts ('open' | 'urgent' | 'quotes'), on top of the other filters.
  const [tile, setTile] = useState(null)
  const listRef = useRef(null)
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [vendorFilter, setVendorFilter] = useState('all')
  const [quoteFilter, setQuoteFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [viewMode, setViewMode] = useState('list') // 'list' | 'kanban'
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [detailIssue, setDetailIssue] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [quoteDialogIssue, setQuoteDialogIssue] = useState(null)
  const [quoteSelectedVendors, setQuoteSelectedVendors] = useState([])
  const [quoteDescription, setQuoteDescription] = useState('')
  const [scheduleDialogIssue, setScheduleDialogIssue] = useState(null)
  const [scheduleDate, setScheduleDate] = useState('')
  const [finalCloseIssue, setFinalCloseIssue] = useState(null)
  const [finalCloseNote, setFinalCloseNote] = useState('')

  // Service plans / punch cards. `svc.ready` is false until migration 030 is
  // applied, and then every issue keeps the old buttons.
  const { isAdmin, isCommittee: isCommitteeUser, profile } = useAuth()
  const [serviceCfg, setServiceCfg] = useState({ ready: false, plans: [], settings: null })
  useEffect(() => { loadServiceConfig().then(setServiceCfg).catch(() => {}) }, [])
  // Basic-plan building handing many issues to ועד1: suggest the assisted plan.
  const [upgradeHint, setUpgradeHint] = useState(null)
  useEffect(() => {
    setUpgradeHint(null)
    if (!selectedBuilding?.id) return
    supabase.rpc('upgrade_hint', { p_building: selectedBuilding.id }).then(({ data }) => setUpgradeHint(data || null), () => {})
  }, [selectedBuilding?.id])
  const svcBase = useMemo(() => ({ ready: serviceCfg.ready, isAdmin, settings: serviceCfg.settings }), [serviceCfg, isAdmin])
  const [closeNoFixIssue, setCloseNoFixIssue] = useState(null)
  const [duplicateOf, setDuplicateOf] = useState('')
  const [closeReason, setCloseReason] = useState('')
  const [finishIssue, setFinishIssue] = useState(null)
  const [finishForm, setFinishForm] = useState({ who: 'handyman', escort: false, hours: 1, offHours: false, photoUrl: '', note: '', vendorCost: '', agreed: null })
  const [finishBalance, setFinishBalance] = useState(null)
  const [finishBilling, setFinishBilling] = useState(null)
  // Parts used on the visit: stock items at the catalogue price, anything
  // bought for the job at receipt cost plus the disclosed handling percentage.
  const [finishParts, setFinishParts] = useState([])
  const [partsCatalog, setPartsCatalog] = useState([])
  useEffect(() => { loadPriceLists().then((l) => setPartsCatalog(l.parts.filter((x) => x.active !== false))).catch(() => {}) }, [])
  const [finishBusy, setFinishBusy] = useState(false)
  const [visitIds, setVisitIds] = useState([])
  const [transferIssue, setTransferIssue] = useState(null)
  const [transferMode, setTransferMode] = useState('next_visit')
  const [transferRule, setTransferRule] = useState(null)
  const [transferBalance, setTransferBalance] = useState(null)
  const [transferBilling, setTransferBilling] = useState(null)
  const [transferBusy, setTransferBusy] = useState(false)
  const [vendorAssignIssue, setVendorAssignIssue] = useState(null)
  const [selectedVendorName, setSelectedVendorName] = useState('')
  const [showTemplates, setShowTemplates] = useState(false)

  // AI issue analysis
  const [aiElapsed, setAiElapsed] = useState(0)
  const [aiAnalysisIssue, setAiAnalysisIssue] = useState(null)
  const [aiAnalysisLoading, setAiAnalysisLoading] = useState(false)
  const [aiAnalysisResult, setAiAnalysisResult] = useState(null)
  const [aiAnalysisError, setAiAnalysisError] = useState(null)
  const [copiedField, setCopiedField] = useState(null)

  // Issue workflow
  const [workflowIssue, setWorkflowIssue] = useState(null)
  const [workflowStep, setWorkflowStep] = useState(1) // 1=analysis, 2=committee, 3=vendor
  const [committeeMembers, setCommitteeMembers] = useState([])
  const [quoteRequestCopied, setQuoteRequestCopied] = useState(null)

  // Memoized handlers for IssueCard
  // Vendors answer on WhatsApp, not here: reload quotes each time an issue opens.
  const handleOpenDetail = useCallback((iss) => { setDetailIssue(iss); refreshQuotes?.() }, [refreshQuotes])
  const handleOpenVendorAssign = useCallback((iss) => {
    if (!isAdmin) { toast('הוועד מטפל בעצמו ללא מאגר הספקים. לספק דרך ועד1 — בחרו "ועד1 תטפל"', 'info'); return }
    setVendorAssignIssue(iss); setSelectedVendorName('')
  }, [isAdmin])
  const handleOpenSchedule = useCallback((iss) => { setScheduleDialogIssue(iss); setScheduleDate('') }, [])
  // Maps
  const buildingMap = useMemo(() => {
    const map = {}
    buildings.forEach((b) => { map[b.id] = b })
    return map
  }, [buildings])

  // The building's plan decides who owns a new fault: on the managed plan it is
  // the management side's from the start, without the committee choosing.
  const svc = useMemo(() => ({ ...svcBase, planOf: (bid) => buildingMap[bid]?.service_plan }), [svcBase, buildingMap])

  const unitMap = useMemo(() => {
    const map = {}
    allUnits.forEach((u) => { map[u.id] = u })
    return map
  }, [allUnits])

  // Quotes grouped by issueId
  const quotesByIssue = useMemo(() => {
    const map = {}
    allQuotes.forEach((q) => {
      if (!map[q.issueId]) map[q.issueId] = []
      map[q.issueId].push(q)
    })
    return map
  }, [allQuotes])

  const buildingOptions = useMemo(
    () => buildings.map((b) => ({ value: b.id, label: b.name })),
    [buildings]
  )

  const formUnitOptions = useMemo(() => {
    const units = form.buildingId
      ? allUnits.filter((u) => u.buildingId === form.buildingId)
      : allUnits
    // Flat number + family name, from the resident directory (units.owner_name
    // is almost always empty, which left the picker reading "דירה 26 - ").
    return [...units].sort(sortByUnitNumber).map((u) => ({
      value: u.id,
      label: dir.byId[u.id]?.label || `דירה ${u.unit_number || u.number}`,
    }))
  }, [allUnits, form.buildingId, dir.byId])

  // Only vendors whose trade fits the issue (synonym-aware). Falls back to all
  // vendors when the issue has no category/title to match on.
  // Building of an issue (for vendor distance); falls back to the selected one.
  const buildingOf = (id) => buildings.find((b) => b.id === id) || selectedBuilding || null
  // Vendors sorted nearest-first; unknown locations last.
  const byDistance = (list, building) => [...list].sort((a, b) =>
    (vendorDistanceKm(a, building) ?? 1e9) - (vendorDistanceKm(b, building) ?? 1e9))

  const vendorOptions = useMemo(() => {
    const building = buildingOf(form.buildingId)
    const ranked = rankVendorsForIssue({ category: form.category, title: form.title, priority: form.priority }, allVendors, { building })
    const base = ranked.length > 0 ? ranked.map((r) => r.vendor) : byDistance(allVendors, building)
    return [
      { value: '', label: 'ללא ספק' },
      ...base.map((v) => {
        const km = formatKm(vendorDistanceKm(v, building))
        return { value: v.name, label: `${v.name} (${v.category || ''})${km ? ` · ${km}` : ''}` }
      }),
    ]
  }, [form.category, form.title, form.buildingId, allVendors, buildings, selectedBuilding]) // eslint-disable-line react-hooks/exhaustive-deps

  // Committee members for assigning a handler ("נציג מטפל"). Admins can list
  // them (RLS); for non-admins the list may be empty — they self-handle.
  // Committee members are the primary residents of units flagged board_member
  // (committee status is marked on the unit, not on the profile). Keyed by the
  // unit_resident id — assigned_to has no FK, so that's a fine identifier.
  const [assignMembers, setAssignMembers] = useState([])
  useEffect(() => {
    supabase.from('unit_residents')
      .select('id, first_name, last_name, units!inner(building_id, board_member)')
      .eq('units.board_member', true)
      .eq('is_primary', true)
      .not('archived', 'is', true)
      .then(({ data }) => setAssignMembers(
        (data || []).map((r) => ({ id: r.id, first_name: r.first_name, last_name: r.last_name, building_id: r.units?.building_id })),
      ))
  }, [])
  // Warm the WhatsApp-gateway flag so a button click can send (or fall back to
  // a manual link) without a blocking fetch consuming the click gesture.
  useEffect(() => { isWhatsappSystemEnabled() }, [])
  const memberOptions = useMemo(
    () => [
      { value: '', label: 'לא שויך' },
      ...assignMembers
        .filter((m) => !form.buildingId || m.building_id === form.buildingId)
        .map((m) => ({ value: m.id, label: `${m.first_name || ''} ${m.last_name || ''}`.trim() || 'חבר ועד' })),
    ],
    [assignMembers, form.buildingId]
  )
  // assigned_to (profile id) → display name, for the accompanying member badge.
  const memberNameById = useMemo(() => {
    const map = {}
    assignMembers.forEach((m) => {
      map[m.id] = `${m.first_name || ''} ${m.last_name || ''}`.trim() || 'חבר ועד'
    })
    return map
  }, [assignMembers])

  // Suggested vendors for the issue being edited — the "dispatcher".
  const issueForMatch = { category: form.category, title: form.title, priority: form.priority }
  const suggestedVendors = useMemo(
    () => rankVendorsForIssue(issueForMatch, allVendors, { building: buildingOf(form.buildingId) }).slice(0, 3),
    [form.category, form.title, form.priority, form.buildingId, allVendors, buildings, selectedBuilding] // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Emergency on-call vendor for urgent issues.
  const emergencyVendor = useMemo(
    () => (isEmergency(issueForMatch) ? emergencyVendorFor(issueForMatch, allVendors) : null),
    [form.category, form.title, form.priority, allVendors] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const vendorFilterOptions = useMemo(
    () => [
      { key: 'all', label: 'כל הספקים' },
      ...allVendors.map((v) => ({ key: v.name, label: v.name })),
    ],
    [allVendors]
  )

  // Filtering
  const pickTile = (key) => {
    // The closing-time tile has no list of its own; it opens the closed ones.
    if (key === 'closed') { setTile(null); setStatusFilter('closed') }
    else { setStatusFilter('all'); setTile((t) => (t === key ? null : key)) }
    setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  const filtered = useMemo(() => {
    let result = allIssues

    if (buildingFilter !== 'all') {
      result = result.filter((iss) => iss.buildingId === buildingFilter)
    }
    if (statusFilter !== 'all') {
      result = result.filter((iss) => bucketOf(iss.status) === statusFilter)
    }
    if (tile === 'open') {
      result = result.filter((iss) => isOpenIssueStatus(iss.status))
    } else if (tile === 'urgent') {
      result = result.filter((iss) => isOpenIssueStatus(iss.status) && (iss.priority === 'urgent' || iss.priority === 'high'))
    } else if (tile === 'quotes') {
      result = result.filter((iss) => (quotesByIssue[iss.id] || []).some((q) => q.status === 'pending'))
    }
    if (priorityFilter !== 'all') {
      result = result.filter((iss) => plainPriority(iss.priority) === priorityFilter)
    }
    if (vendorFilter !== 'all') {
      result = result.filter((iss) => iss.vendor_name === vendorFilter)
    }
    if (quoteFilter === 'yes') {
      result = result.filter((iss) => (quotesByIssue[iss.id] || []).length > 0)
    } else if (quoteFilter === 'no') {
      result = result.filter((iss) => (quotesByIssue[iss.id] || []).length === 0)
    }
    if (dateFrom) {
      result = result.filter((iss) => iss.reportedAt && iss.reportedAt >= dateFrom)
    }
    if (dateTo) {
      result = result.filter((iss) => iss.reportedAt && iss.reportedAt.slice(0, 10) <= dateTo)
    }
    if (search) {
      const q = search.toLowerCase()
      result = result.filter(
        (iss) =>
          iss.title?.toLowerCase().includes(q) ||
          iss.description?.toLowerCase().includes(q) ||
          iss.vendor_name?.toLowerCase().includes(q) ||
          iss.category?.toLowerCase().includes(q)
      )
    }

    // Sort: what still needs handling first, then urgent, then newest
    result = [...result].sort((a, b) => {
      const da = isDone(a.status) ? 1 : 0
      const db = isDone(b.status) ? 1 : 0
      if (da !== db) return da - db
      const oa = PRIORITY_MAP[a.priority]?.order ?? 5
      const ob = PRIORITY_MAP[b.priority]?.order ?? 5
      if (oa !== ob) return oa - ob
      return new Date(b.reportedAt || 0) - new Date(a.reportedAt || 0)
    })

    return result
  }, [allIssues, buildingFilter, statusFilter, tile, priorityFilter, vendorFilter, quoteFilter, dateFrom, dateTo, search, quotesByIssue])

  // Summary stats
  const stats = useMemo(() => {
    const openIssues = allIssues.filter((i) => isOpenIssueStatus(i.status))
    const overdue = openIssues.filter(isOverdueSLA)
    const pendingQuotes = allIssues.filter((i) => {
      const quotes = quotesByIssue[i.id] || []
      return quotes.some((q) => q.status === 'pending')
    })
    const avgDays = getAvgResolutionDays(allIssues)
    const urgent = openIssues.filter((i) => i.priority === 'urgent' || i.priority === 'high').length
    const inProgress = openIssues.filter((i) => bucketOf(i.status) === 'in_progress').length
    const repliedQuotes = Object.values(quotesByIssue).flat().filter((q) => q.status === 'received').length
    return { open: openIssues.length, overdue: overdue.length, pendingQuotes: pendingQuotes.length, avgDays, urgent, inProgress, repliedQuotes }
  }, [allIssues, quotesByIssue])

  const avgResolutionDays = useMemo(() => {
    const resolved = allIssues.filter(i =>
      (i.status === 'closed' || i.status === 'resolved') &&
      (i.reportedAt || i.reported_at) &&
      (i.resolvedAt || i.resolved_at)
    )
    if (resolved.length === 0) return null
    const totalDays = resolved.reduce((sum, i) => {
      const start = new Date(i.reportedAt || i.reported_at)
      const end = new Date(i.resolvedAt || i.resolved_at)
      return sum + Math.max(0, Math.ceil((end - start) / (1000 * 60 * 60 * 24)))
    }, 0)
    return Math.round(totalDays / resolved.length)
  }, [allIssues])

  // Helpers
  const getUnitDisplay = (unitId) => {
    // Flat number + family name, as everywhere else.
    if (dir.byId[unitId]) return dir.byId[unitId].label
    const unit = unitMap[unitId]
    if (!unit) return ''
    return `דירה ${unit.unit_number || unit.number}`
  }

  const openCreate = () => {
    setEditingId(null)
    setFormErrors({})
    setForm({
      ...EMPTY_FORM,
      reportedAt: new Date().toISOString().slice(0, 10),
      buildingId: buildingFilter !== 'all' ? buildingFilter : (selectedBuilding?.id || buildings[0]?.id || ''),
    })
    setFormOpen(true)
    setShowTemplates(false)
  }

  const openCreateFromTemplate = (template) => {
    setEditingId(null)
    setFormErrors({})
    setForm({
      ...EMPTY_FORM,
      title: template.title,
      category: template.category,
      priority: template.priority,
      reportedAt: new Date().toISOString().slice(0, 10),
      buildingId: buildingFilter !== 'all' ? buildingFilter : (selectedBuilding?.id || buildings[0]?.id || ''),
    })
    setShowTemplates(false)
    setFormOpen(true)
  }

  const openEdit = (iss) => {
    setEditingId(iss.id)
    setFormErrors({})
    setForm({
      buildingId: iss.buildingId || '',
      unitId: iss.unitId || iss.reportedBy || '',
      title: iss.title || '',
      description: iss.description || '',
      priority: plainPriority(iss.priority),
      status: iss.status || 'reported',
      category: iss.category || '',
      reportedAt: iss.reportedAt ? iss.reportedAt.slice(0, 10) : '',
      resolvedAt: iss.resolvedAt ? iss.resolvedAt.slice(0, 10) : '',
      scheduledDate: iss.scheduledDate ? iss.scheduledDate.slice(0, 10) : '',
      vendor_name: iss.vendor_name || '',
      cost: iss.cost ?? '',
      estimatedCost: iss.estimatedCost ?? '',
      assigned_to: iss.assigned_to || '',
      photo_url: iss.photo_url || '',
    })
    setFormOpen(true)
    setDetailIssue(null)
  }

  const [formErrors, setFormErrors] = useState({})

  const validateForm = () => {
    const errs = {}
    if (!form.buildingId) errs.buildingId = 'חובה לבחור בניין'
    if (!form.title?.trim()) errs.title = 'חובה להזין כותרת'
    if (!form.priority) errs.priority = 'חובה לבחור עדיפות'
    return errs
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const errs = validateForm()
    if (Object.keys(errs).length > 0) { setFormErrors(errs); return }
    setFormErrors({})
    const original = editingId ? allIssues.find((i) => i.id === editingId) : null
    const dayToMoment = (day, was) => {
      if (!day) return null
      if (was && String(was).slice(0, 10) === day) return was
      return day === new Date().toISOString().slice(0, 10) ? new Date().toISOString() : new Date(day).toISOString()
    }
    const data = {
      ...form,
      unitId: form.unitId || null,
      category: form.category || null,
      vendor_name: form.vendor_name || null,
      assigned_to: form.assigned_to || null,
      cost: form.cost !== '' ? Number(form.cost) : null,
      estimatedCost: form.estimatedCost !== '' ? Number(form.estimatedCost) : null,
      reportedAt: dayToMoment(form.reportedAt, original?.reportedAt),
      resolvedAt: dayToMoment(form.resolvedAt, original?.resolvedAt),
      scheduledDate: form.scheduledDate || null,
      photo_url: form.photo_url || null,
    }
    if (editingId) {
      await update(editingId, data)
      setFormOpen(false)
    } else {
      const created = await create(data)
      setFormOpen(false)
      // Tell the reporter, the board member responsible for the category and
      // the handler. Never blocks the save — the issue is already open.
      if (created?.id) {
        const line = describeIssueNotified(await notifyIssueOpened(created.id))
        if (line) toast(line)
      }
    }
  }

  // Committee photo management on the issue form — upload to the issue-photos
  // bucket and set form.photo_url. Works from camera or gallery.
  const [photoUploading, setPhotoUploading] = useState(false)
  const uploadIssuePhoto = async (file) => {
    if (!file) return
    setPhotoUploading(true)
    try {
      const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${form.buildingId || 'b'}/${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('issue-photos')
        .upload(path, file, { upsert: false, contentType: file.type || 'image/jpeg' })
      if (error) { toast('שגיאה בהעלאת התמונה', 'error'); return }
      const url = supabase.storage.from('issue-photos').getPublicUrl(path).data.publicUrl
      setForm((p) => ({ ...p, photo_url: url }))
      toast('התמונה הועלתה')
    } catch {
      toast('שגיאה בהעלאת התמונה', 'error')
    } finally {
      setPhotoUploading(false)
    }
  }

  // Receipt or after-work photo, straight from the phone camera or gallery.
  const [finishUploading, setFinishUploading] = useState('')
  const uploadFinishFile = async (file, key, folder, onUrl) => {
    if (!file) return
    setFinishUploading(key)
    try {
      const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${finishIssue?.buildingId || 'b'}/${folder}/${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('issue-photos')
        .upload(path, file, { upsert: false, contentType: file.type || 'image/jpeg' })
      if (error) { toastError('העלאת התמונה נכשלה'); return }
      onUrl(supabase.storage.from('issue-photos').getPublicUrl(path).data.publicUrl)
    } catch {
      toastError('העלאת התמונה נכשלה')
    } finally {
      setFinishUploading('')
    }
  }

  const setField = (field) => (e) => {
    const val = e?.target?.value !== undefined ? e.target.value : e
    setForm((prev) => {
      const next = { ...prev, [field]: val }
      if (field === 'buildingId') next.unitId = ''
      return next
    })
  }

  const handleDelete = async () => {
    if (deleteTarget) {
      try {
        await remove(deleteTarget.id)
      } catch (err) {
        console.error('Failed to delete issue:', err)
        toastError('שגיאה במחיקת פנייה')
      }
      setDeleteTarget(null)
    }
  }

  // Tick a visible clock for as long as the analysis is running.
  useEffect(() => {
    if (!aiAnalysisLoading) return
    setAiElapsed(0)
    const t = setInterval(() => setAiElapsed((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [aiAnalysisLoading])

  // AI issue analysis
  const openAiAnalysis = async (iss) => {
    setAiAnalysisIssue(iss)
    setAiAnalysisResult(null)
    setAiAnalysisError(null)
    setAiAnalysisLoading(true)
    const cacheKey = `issue-ai-${iss.id}`
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null')
      if (cached && Date.now() - cached.ts < 24 * 60 * 60 * 1000) {
        setAiAnalysisResult(cached.result)
        setAiAnalysisLoading(false)
        return
      }
    } catch { /* ignore */ }
    const building = buildingMap[iss.buildingId]
    // Send all non-blacklisted vendors to AI so it can match by specialties too
    const relevantVendors = allVendors.filter(
      (v) => !v.is_blacklisted
    ).slice(0, 15)
    try {
      const result = await callVaadAgent('issue_analysis', building?.name ?? 'הבניין', {
        issue: {
          title: iss.title,
          description: iss.description,
          category: iss.category,
          priority: iss.priority,
          status: iss.status,
          reportedAt: iss.reportedAt,
        },
        buildingAddress: [building?.address, building?.city].filter(Boolean).join(', '),
        buildingFloors: building?.floors,
        buildingUnits: building?.total_units,
        availableVendors: relevantVendors.map((v) => ({
          name: v.name, category: v.category, rating: v.rating, phone: v.phone,
          specialties: v.specialties || '',
        })),
      })
      setAiAnalysisResult(result)
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ result, ts: Date.now() }))
      } catch { /* ignore */ }
      // Save AI-recommended category and search terms to the issue
      if (result.recommended_vendor_category || result.recommended_search_terms) {
        update(iss.id, {
          ai_category: result.recommended_vendor_category || null,
          ai_search_terms: result.recommended_search_terms || null,
        })
      }
    } catch (e) {
      setAiAnalysisError(e.message)
    } finally {
      setAiAnalysisLoading(false)
    }
  }

  const copyToClipboard = (text, field) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedField(field)
      setTimeout(() => setCopiedField(null), 2000)
    })
  }

  // Open full workflow for an issue. No button opens it since the one-button-
  // per-step issue screen; kept (underscored) until the old workflow modal it
  // drives is removed together with it.
  const _openWorkflow = async (iss) => {
    setWorkflowIssue(iss)
    setWorkflowStep(1)
    setQuoteRequestCopied(null)

    // Load committee members for this building — primary residents of
    // board_member units.
    const { data: residents } = await supabase
      .from('unit_residents')
      .select('id, first_name, last_name, email, phone, units!inner(building_id, board_member)')
      .eq('units.board_member', true)
      .eq('units.building_id', iss.buildingId)
      .eq('is_primary', true)
      .not('archived', 'is', true)
    setCommitteeMembers((residents ?? []).map((r) => ({
      id: r.id,
      user_id: r.id,
      role: 'committee',
      profiles: { first_name: r.first_name, last_name: r.last_name, email: r.email, phone: r.phone },
    })))

    // If no AI analysis yet, trigger it
    if (!aiAnalysisResult || aiAnalysisIssue?.id !== iss.id) {
      openAiAnalysis(iss)
    }
  }

  // WhatsApp link when the number supports it, otherwise a tel: call link —
  // gas/national-service numbers (*3626, 1-800…) can't use WhatsApp.
  const buildContactLink = (phone, message) => waLink(phone, message) || telHref(phone)

  // Send a vendor quote — via the GreenAPI gateway when enabled, else opens
  // manual WhatsApp / phone.
  // Variables for the Meta-approved "vendor_quote_request" template (used when
  // the official WhatsApp channel is active).
  const quoteTemplate = (iss, vendor, building) => ({
    key: 'vendor_quote_request',
    variables: [
      vendorGreeting(vendor) || vendor?.business_name || 'שלום',
      [building?.name, building?.address].filter(Boolean).join(', ') || 'הבניין',
      [iss?.title, iss?.description, issueBriefLink(iss) ? `פרטים ותמונות: ${issueBriefLink(iss)}` : (iss?.photo_url ? `תמונה: ${iss.photo_url}` : '')].filter(Boolean).join(' — '),
      'ועד הבית',
    ],
  })

  const handleVendorSend = async (vendor, message, iss, building) => {
    const sent = await sendOrOpen(vendor.phone, message, {
      audience: 'vendor', buildingId: iss?.buildingId,
      template: iss ? quoteTemplate(iss, vendor, building) : undefined,
    })
    if (sent) toast('הבקשה נשלחה לספק בוואטסאפ דרך המערכת')
  }

  // ONE path for every quote-request send.
  //
  // There used to be two, and only one of them sent anything. The workflow's
  // "שלח לכל המומלצים" went through the gateway, while the standalone
  // "בקש הצעת מחיר" dialog wrote `quotes` rows and told the vendor nothing — a
  // button named "בקש" that never asked. Both now come through here.
  //
  // Gateway only, on purpose: a wa.me fallback across N vendors would open N
  // browser tabs. Paced at 1.2s so a burst doesn't get the number flagged.
  const [quoteBulk, setQuoteBulk] = useState({ running: false, done: 0, total: 0 })
  const dispatchQuoteRequests = async (vendors, iss, building, { requireAgreed = false } = {}) => {
    if (!(await isWhatsappSystemEnabled())) {
      toast('לשליחה בוואטסאפ יש להפעיל "חיבור פעיל" בהגדרות מערכת ← וואטסאפ', 'error')
      return 0
    }
    const withPhone = vendors.filter((v) => waNumber(v.phone))
    const targets = requireAgreed ? withPhone.filter((v) => v.membership_status === 'agreed') : withPhone
    const noPhone = vendors.length - withPhone.length
    if (targets.length === 0) {
      toast(requireAgreed
        ? 'אין ספקים מאושרים עם וואטסאפ לשליחה'
        : 'לאף אחד מהספקים שנבחרו אין מספר וואטסאפ', 'info')
      return 0
    }
    // Say who is about to be messaged before messaging them — most of the
    // directory has not agreed to join, and that is the committee's call to
    // make knowingly, not a filter applied behind their back.
    const notAgreed = targets.filter((v) => v.membership_status !== 'agreed').length
    const ok = window.confirm(
      `לשלוח בקשת הצעת מחיר ל-${targets.length} ספקים?`
      + (notAgreed ? `\n${notAgreed} מהם טרם אישרו הצטרפות למאגר.` : '')
      + (noPhone ? `\n${noPhone} ללא וואטסאפ — יידלגו.` : ''),
    )
    if (!ok) return 0
    // The server writes one quote per vendor and sends "יש עבודה חדשה" with
    // [מעוניין לתת הצעה] [לא מעוניין]; the price, the date and the deadline
    // then come back on WhatsApp by themselves (see whatsapp/jobs.ts).
    setQuoteBulk({ running: true, done: 0, total: targets.length })
    const { data, error } = await supabase.functions.invoke('whatsapp', {
      body: { action: 'job-offer', kind: 'quote', issueId: iss.id, vendorIds: targets.map((v) => v.id) },
    })
    setQuoteBulk({ running: false, done: 0, total: 0 })
    if (data?.error === 'not_in_plan') { toast('בקשת הצעות אוטומטית מספקים כלולה במסלול ליווי. אפשר לפנות לספקים מהמאגר ישירות.', 'info'); return 0 }
    if (error || !data?.ok) { toastError('השליחה לספקים נכשלה'); return 0 }
    await refreshQuotes()
    const busy = (data.skipped || []).filter((x) => x.reason === 'in_progress').length
    if (busy) toast(`${busy} ספקים כבר באמצע הגשת הצעה לפנייה הזאת — לא נשלח להם שוב`, 'info')
    return data.sent || 0
  }

  const sendQuoteToAll = async (vendors, iss, building) => {
    // A few to compare; many more only floods vendors who then stop answering.
    const agreed = vendors.filter((v) => v.membership_status === 'agreed' && waNumber(v.phone)).slice(0, QUOTE_FANOUT)
    const sent = await dispatchQuoteRequests(agreed, iss, building, { requireAgreed: true })
    if (sent) toast(`נשלחו ${sent} פניות לספקים — ההצעות יגיעו בוואטסאפ`)
  }

  // Generate committee notification message for an issue
  const buildCommitteeMessage = (iss, analysis) => {
    const building = buildingMap[iss.buildingId]
    const priority = PRIORITY_MAP[iss.priority]?.label || iss.priority
    return `*דיווח תקלה — ${building?.name || 'הבניין'}*

📋 *כותרת:* ${iss.title}
🔴 *עדיפות:* ${priority}
📁 *קטגוריה:* ${iss.category || 'כללי'}
📝 *תיאור:* ${iss.description || '—'}

${analysis ? `🔍 *אבחון:* ${analysis.diagnosis}
⚠️ *סיכון:* ${analysis.risks || '—'}
💰 *עלות משוערת:* ${analysis.estimated_cost_range || 'לא ידוע'}` : ''}

אנא אשרו: האם להמשיך לקבלת הצעות מחיר?
✅ כן — נפתח פנייה לספקים
❌ לא — נסגור את התקלה`
  }

  // Generate quote request message for a vendor
  const buildVendorQuoteMessage = (iss, vendor, building) => {
    return `שלום ${vendor.name || vendor.business_name || ''},

אנו *ועד הבית* ב${building?.name || 'הבניין'}${building?.address ? `, ${building.address}` : ''}.

נדרשת הצעת מחיר לעבודה הבאה:
📋 *${iss.title}*
🔧 קטגוריה: ${iss.category || 'כללי'}
📝 ${iss.description || ''}${issueBriefLink(iss) ? `\n📷 כל הפרטים והתמונות: ${issueBriefLink(iss)}` : iss.photo_url ? `\n📷 תמונת התקלה: ${iss.photo_url}` : ''}

אנא שלחו הצעת מחיר בהקדם. נשמח לתאם ביקור לסקירה.

תודה`
  }

  // Share the quote request WITH the fault photo attached, via the native share
  // sheet (the user picks WhatsApp → image + text go together). Falls back to a
  // text-only wa.me link when files can't be shared (e.g. desktop).
  const shareQuoteWithPhoto = async (iss, vendor, building) => {
    const message = buildVendorQuoteMessage(iss, vendor, building)
    // Prefer the system gateway — it sends the photo as a file with the text.
    if (iss.photo_url && (await isWhatsappSystemEnabled())) {
      const res = await systemSendWhatsapp(vendor.phone, message, {
        fileUrl: iss.photo_url, fileName: 'fault.jpg',
        audience: 'vendor', buildingId: iss.buildingId, template: quoteTemplate(iss, vendor, building),
      })
      if (res.sent) { toast('נשלח לספק עם התמונה בוואטסאפ דרך המערכת'); return }
    }
    if (iss.photo_url && navigator.canShare) {
      try {
        const res = await fetch(iss.photo_url)
        const blob = await res.blob()
        const file = new File([blob], 'fault.jpg', { type: blob.type || 'image/jpeg' })
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text: message })
          return
        }
      } catch (e) {
        if (e?.name === 'AbortError') return // user cancelled
        console.error('share with photo failed', e)
      }
    }
    // Fallback: text-only to the vendor's number (WhatsApp or a call).
    const link = buildContactLink(vendor.phone, message)
    if (link) window.open(link, '_blank')
  }

  // Approve issue for quotes — routed to the in-house vendor database only.
  // (No web search: the committee pre-builds a broad vendor pool, so issues
  // are dispatched straight from it.)
  const approveForQuotes = (iss) => {
    update(iss.id, { status: 'approved_for_quotes' })
    setWorkflowIssue((prev) => prev ? { ...prev, status: 'approved_for_quotes' } : prev)
    setWorkflowStep(3)
  }

  // Committee decides not to take the work on. Internally that is 'rejected',
  // which the board needs kept apart from "סגורה" (handled & paid) — but the
  // resident hears "נסגרה", not a verdict, and is pointed at the committee for
  // the reason. This was the one transition out of ten that told the reporter
  // nothing at all: they reported a fault and it went quiet for good.
  const closeByCommittee = async (iss) => {
    const saved = await update(iss.id, { status: 'rejected' })
    if (!saved) return
    notifyIssueStatus(iss.id, 'closed')
    setWorkflowIssue(null)
  }

  // Set the accompanying committee member on the issue being handled.
  const assignAccompanier = (iss, userId) => {
    const v = userId || null
    update(iss.id, { assigned_to: v })
    setWorkflowIssue((prev) => (prev ? { ...prev, assigned_to: v } : prev))
  }

  // Generic: persist a field on the issue being handled + keep the workflow copy in sync.
  const setWorkflowField = (iss, field, value) => {
    update(iss.id, { [field]: value })
    setWorkflowIssue((prev) => (prev ? { ...prev, [field]: value } : prev))
  }

  // Mark as sent to committee
  const markSentToCommittee = (iss) => {
    update(iss.id, { status: 'pending_committee' })
    setWorkflowIssue((prev) => prev ? { ...prev, status: 'pending_committee' } : prev)
    setWorkflowStep(2)
  }

  // Quick actions
  const handleAcknowledge = useCallback(async (iss) => {
    await update(iss.id, { status: 'acknowledged' })
  }, [update])

  const togglePriority = async (iss) => {
    const priority = isEmergency(iss) ? 'medium' : 'high'
    const saved = await update(iss.id, { priority }, { silent: true })
    if (!saved) return
    setDetailIssue((prev) => (prev?.id === iss.id ? { ...prev, priority } : prev))
    toast(priority === 'high' ? 'הפנייה סומנה כדחופה' : 'הפנייה סומנה כרגילה')
  }

  const handleOpenQuoteDialog = useCallback((iss) => {
    if (!isAdmin) { toast('הוועד מטפל בעצמו ללא מאגר הספקים. לספק דרך ועד1 — בחרו "ועד1 תטפל"', 'info'); return }
    setQuoteDialogIssue(iss)
    setQuoteSelectedVendors([])
    setQuoteDescription(iss.description || '')
  }, [isAdmin])

  // Who the quote dialog may offer.
  //
  // This used to be `v.category === issue.category`, and that could never
  // match anything: issue categories and vendor categories are two separate
  // vocabularies — "שערים, דלתות וחניה" vs "שערים ודלתות אוטומטיות",
  // "חשמל ותאורה" vs "חשמל", "תחזוקה כללית" vs "אחזקה כללית". Every vendor row
  // has a category, so the `!v.category` escape hatch never fired either and
  // the list came out empty for EVERY issue: no checkboxes, "שלח בקשה"
  // permanently disabled, the dialog unusable.
  //
  // Same ladder the AI workflow panel already uses — exact category, then the
  // synonym matcher in vendorMatch.js — with one addition: fall back to every
  // vendor. An issue filed under "אחר" has no trade to match on, and the
  // committee still has to be able to pick somebody.
  const quoteVendors = useMemo(() => {
    if (!quoteDialogIssue) return { list: [], fallback: false }
    const usable = allVendors.filter((v) => !v.is_blacklisted && !v.sanctions)
    const cat = quoteDialogIssue.category
    const qb = buildingOf(quoteDialogIssue.building_id)
    const exact = cat ? byDistance(usable.filter((v) => v.category === cat), qb) : []
    if (exact.length) return { list: exact, fallback: false }
    const ranked = rankVendorsForIssue(quoteDialogIssue, usable, { building: qb }).map((r) => r.vendor)
    if (ranked.length) return { list: ranked, fallback: false }
    return { list: usable, fallback: true }
  }, [quoteDialogIssue, allVendors])

  /**
   * @param send true = record the quotes AND message the vendors;
   *             false = record only, contact nobody. Both are legitimate: the
   *             committee often phones a vendor itself and just wants the
   *             quote tracked, so "record only" is its own button rather than
   *             a cancelled confirmation.
   */
  const handleSendQuoteRequests = async (send = true) => {
    if (!quoteDialogIssue || quoteSelectedVendors.length === 0) return
    const iss = quoteDialogIssue
    const picked = allVendors.filter((v) => quoteSelectedVendors.includes(v.name))
    try {
      if (!send) {
        for (const vendorName of quoteSelectedVendors) {
          const v = picked.find((x) => x.name === vendorName)
          await createQuote({
            issueId: iss.id,
            vendorId: v?.id || null,
            vendorName,
            buildingId: iss.buildingId,
            amount: null,
            status: 'pending',
            description: quoteDescription,
            validUntil: null,
          }, { silent: true })
        }
      }
      // Advance to "quoted" only from a stage that genuinely precedes it.
      //
      // This used to be STATUSES.indexOf(iss.status) < STATUSES.indexOf('quoted'),
      // and indexOf returns -1 for any status not in that list: 'rejected' is
      // not in it, and neither are the legacy 'open' / 'resolved' rows still in
      // the database. -1 is less than everything, so a rejected or already
      // closed issue counted as "earlier in the flow" and would have been
      // pulled back into the quote stage.
      if (PRE_QUOTE_STATUSES.includes(iss.status)) {
        await update(iss.id, { status: 'quoted' })
      }
    } catch (err) {
      console.error('Failed to record quote requests:', err)
      toastError('שגיאה ברישום בקשות הצעות מחיר')
      return
    }
    setQuoteDialogIssue(null)
    if (!send) {
      // One message for the action, not one per vendor.
      toast(`נרשמו ${quoteSelectedVendors.length} בקשות הצעה — לא נשלחה הודעה`)
      return
    }
    // A request is only a request once the vendor hears about it — same send
    // path as the workflow's "שלח לכל המומלצים".
    const sent = await dispatchQuoteRequests(picked, iss, buildingMap[iss.buildingId])
    toast(sent
      ? `נרשמו ${quoteSelectedVendors.length} בקשות, ונשלחו ${sent} הודעות לספקים`
      : `נרשמו ${quoteSelectedVendors.length} בקשות — לא נשלחה הודעה לספקים`)
  }

  const handleAcceptQuote = async (quote) => {
    if (!window.confirm(`לבחור את ההצעה של ${quote.vendorName} (${formatCurrency(quote.amount)} לפני מע"מ)?\nהספק יקבל את פרטי איש הקשר בבניין, ושאר מי שהציעו יקבלו הודעת תודה.`)) return
    // The server marks the quotes, updates the issue and messages the vendors.
    const { data: res, error: awardErr } = await supabase.functions.invoke('whatsapp', { body: { action: 'quote-award', quoteId: quote.id } })
    if (awardErr || !res?.ok) toastError('ההצעה נבחרה, אבל ההודעה לספק לא יצאה — כדאי להתקשר אליו')
    else toast(`ההצעה נבחרה${res.winner ? ' · הספק קיבל את הפרטים' : ' · ההודעה לספק לא יצאה, כדאי להתקשר'}${res.thanked ? ` · ${res.thanked} קיבלו הודעת תודה` : ''}`)
    // Mirror locally so the screen updates without a reload.
    const issueQuotes = quotesByIssue[quote.issueId] || []
    await Promise.all(issueQuotes.map((q) => {
      if (q.id === quote.id) {
        return updateQuote(q.id, { status: 'accepted' }, { silent: true })
      } else if (q.status === 'pending' || q.status === 'received') {
        return updateQuote(q.id, { status: 'rejected' }, { silent: true })
      }
      return Promise.resolve()
    }))
    // Update issue with estimated cost and vendor, move to approved
    await update(quote.issueId, {
      estimatedCost: quote.amount,
      vendor_name: quote.vendorName,
      status: 'approved',
    }, { silent: true })
    // Refresh detail issue
    setDetailIssue((prev) => prev ? { ...prev, estimatedCost: quote.amount, vendor_name: quote.vendorName, status: 'approved' } : null)
  }

  // The committee's answer to the one quote it was sent (the cheapest that can
  // do it in time): close with him, ask ועד1 to coordinate, or not this one.
  const handleQuoteChoice = async (quote, choice) => {
    const ask = {
      take: `לסגור עם ${quote.vendorName} (${formatCurrency(quote.amount)} לפני מע"מ)?\nתקבלו את הטלפון שלו ותתאמו איתו ישירות.`,
      coordinate: `לבקש מוועד1 לתאם עם ${quote.vendorName}, ושאיש האחזקה ילווה אותו בבניין?\nתחויב שעת אחזקה לפי המסלול, או שעה מהכרטיסייה.`,
      reject: `ההצעה של ${quote.vendorName} לא מתאימה?\nנשלח לכם את ההצעה הבאה בתור, אם יש.`,
    }[choice]
    if (!window.confirm(ask)) return
    const { data, error } = await supabase.functions.invoke('whatsapp', { body: { action: 'quote-choice', quoteId: quote.id, choice } })
    if (error || !data?.ok) { toastError(data?.text || 'הפעולה נכשלה'); return }
    if (choice === 'take' && data.vendor?.phone) {
      toast(`סגרתם עם ${quote.vendorName} · טלפון ${data.vendor.phone}`)
      if (data.wa) window.open(data.wa, '_blank', 'noopener')
    } else {
      toast(String(data.text || 'נרשם').split('\n')[0])
    }
    await refreshQuotes()
  }

  // ועד1: send the best quote to the committee now, without waiting for the deadline.
  const handlePickNow = async (iss) => {
    if (!window.confirm('לשלוח עכשיו לוועד את ההצעה הזולה שהתקבלה? ספקים שעוד לא ענו ייסגרו.')) return
    const { data, error } = await supabase.functions.invoke('whatsapp', { body: { action: 'quote-pick', issueId: iss.id } })
    if (error || !data?.ok) { toastError('השליחה נכשלה'); return }
    toast(data.state === 'sent_to_committee' ? `נשלח לוועד${data.whatsapp ? ' בוואטסאפ' : ' (באפליקציה בלבד — אין חלון וואטסאפ פתוח)'}`
      : data.state === 'no_quotes' ? 'לא התקבלה אף הצעה' : 'כבר נשלחה הצעה לוועד')
    await refreshQuotes()
  }

  // Close the request without picking anyone ("העבודה נתפסה"): every vendor
  // still in it gets a thank-you and stops being asked for a price.
  const handleCloseQuotes = async (iss) => {
    if (!window.confirm('לסגור את הפנייה לספקים בלי לבחור הצעה? כל ספק שעדיין בתהליך יקבל הודעה שהעבודה נתפסה, עם תודה.')) return
    const { data, error } = await supabase.functions.invoke('whatsapp', { body: { action: 'quote-close', issueId: iss.id } })
    if (error || !data?.ok) { toastError('הסגירה נכשלה'); return }
    toast(`הפנייה נסגרה · ${data.told} ספקים קיבלו הודעה${data.notTold ? ` · ${data.notTold} לא קיבלו (לא ענו מעולם, ההודעה תצא אחרי אישור Meta)` : ''}`)
    const issueQuotes = quotesByIssue[iss.id] || []
    await Promise.all(issueQuotes.filter((q) => ['offered', 'awaiting_amount', 'visit_requested', 'awaiting_date', 'submitted'].includes(q.stage))
      .map((q) => updateQuote(q.id, { status: 'rejected', stage: 'lost' }, { silent: true })))
  }

  const handleAssignVendor = async () => {
    if (!vendorAssignIssue || !selectedVendorName) return
    await update(vendorAssignIssue.id, { vendor_name: selectedVendorName })
    setVendorAssignIssue(null)
    setSelectedVendorName('')
  }

  const handleSchedule = async () => {
    if (!scheduleDialogIssue || !scheduleDate) return
    const iss = scheduleDialogIssue
    // A job ועד1 coordinates for the committee: they were promised the date,
    // and the vendor needs it in writing. One toast says who was told.
    const coordinated = iss.handler === 'management' && iss.handler_kind === 'vendor' && !!iss.vendor_name
    const saved = await update(iss.id, { scheduledDate: scheduleDate, status: 'scheduled', ...(iss.stage ? { stage: 'scheduled' } : {}) }, { silent: coordinated })
    if (!saved) return
    // The resident asked when someone is coming — this is the answer.
    notifyIssueStatus(iss.id, 'scheduled')
    setScheduleDialogIssue(null)
    setScheduleDate('')
    if (coordinated) {
      const { data, error } = await supabase.functions.invoke('whatsapp', { body: { action: 'job-scheduled', issueId: iss.id } })
      if (error || !data?.ok) toastError('המועד נשמר, אבל ההודעה לוועד ולספק לא יצאה. צריך לעדכן אותם.')
      else if (data.committee && data.vendor) toast('המועד נקבע · הוועד והספק עודכנו בוואטסאפ')
      else toast(`המועד נקבע · ${data.committee ? 'הוועד עודכן' : 'הוועד לא עודכן'} · ${data.vendor ? 'הספק עודכן' : 'הספק לא עודכן'} (פירוט במייל)`)
    }
  }

  // ── Handling choice: the committee's three options on a new issue ──────────
  const handleSelfHandle = useCallback(async (iss) => {
    const saved = await update(iss.id, { handler: 'committee', stage: null, status: 'in_progress', handled_at: new Date().toISOString() }, { silent: true })
    if (!saved) return
    toast('הפנייה בטיפול הוועד')
  }, [update])

  // Passed to the building's own contractor: still the committee's issue.
  const handleForwardedToVendor = useCallback(async (iss, vendor) => {
    return update(iss.id, {
      handler: 'committee', handler_kind: 'contractor', stage: 'sent_to_vendor', status: 'in_progress',
      vendor_id: vendor.id, vendor_name: vendor.name, vendor_reply: null, vendor_reply_pending: null, vendor_reply_at: null, handled_at: new Date().toISOString(),
    }, { silent: true })
  }, [update])

  // Transfer asks one question (who handles it) and shows the balance and the
  // rules, so the committee always knows what it is spending. The category's
  // routing rule says whether the building has a regular contractor for it.
  const handleTransfer = useCallback((iss) => {
    setTransferIssue(iss)
    // ועד1 decides, like a management company's manager: the rule picks the
    // handyman or vendor quotes (the lift goes to the building's lift company).
    const decided = decideHandling(iss)
    setTransferMode(decided === 'quotes' ? 'quotes' : decided === 'admin' ? 'admin' : iss.priority === 'urgent' ? 'urgent' : 'next_visit')
    setTransferBalance(null)
    setTransferRule(null)
    setTransferBilling(null)
    loadPunchBalance(iss.buildingId).then(setTransferBalance).catch(() => {})
    loadBuildingBilling(iss.buildingId).then(setTransferBilling).catch(() => {})
    if (iss.category) {
      supabase.from('issue_routing_rules').select('vendor_name, send_to_vendor')
        .eq('building_id', iss.buildingId).eq('category', iss.category).eq('active', true).maybeSingle()
        .then(({ data }) => {
          setTransferRule(data || null)
          if (data?.send_to_vendor && data.vendor_name) setTransferMode('contractor')
        })
    }
  }, [])

  const contractorName = transferRule?.send_to_vendor ? transferRule.vendor_name : null
  const transferPlan = serviceCfg.plans.find((p) => p.key === transferBilling?.service_plan) || null
  const transferPolicy = transferBilling?.card_exhausted_policy || 'bill_hourly'
  // Only a building that chose "block" is stopped when the card is empty;
  // otherwise the extra hours go on the monthly bill (or onto a new card).
  const noPunches = !isAdmin && transferPolicy === 'block' && transferBalance != null && transferBalance.balance < 1
  const transferBlocked = noPunches && (transferMode === 'next_visit' || transferMode === 'urgent')

  const handleConfirmTransfer = async () => {
    if (!transferIssue || transferBusy || transferBlocked) return
    setTransferBusy(true)
    try {
      const iss = transferIssue
      // Licensed trade: ועד1 asks three vendors; the committee approves the cheapest.
      if (transferMode === 'quotes') {
        const { error } = await supabase.rpc('transfer_issue', { p_issue: iss.id, p_mode: 'vendor', p_vendor: null })
        if (error) { toastError('ההעברה נכשלה'); return }
        await update(iss.id, { handler: 'management', handler_kind: 'vendor', stage: 'awaiting_quote_approval', status: 'acknowledged', handled_at: new Date().toISOString() }, { silent: true })
        const ranked = rankVendorsForIssue(iss, allVendors.filter((v) => v.membership_status === 'agreed' && waNumber(v.phone)), { building: buildingOf(iss.buildingId) })
          .slice(0, QUOTE_FANOUT).map((r) => r.vendor.id)
        const { data } = ranked.length
          ? await supabase.functions.invoke('whatsapp', { body: { action: 'job-offer', kind: 'quote', issueId: iss.id, vendorIds: ranked } })
          : { data: null }
        if (data?.sent) toast(`ועד1 מטפלת · נשלח ל-${data.sent} ספקים, ההצעה הזולה תגיע אליכם לאישור`)
        else toastError('ועד1 מטפלת, אבל לא נמצאו ספקים לשליחה — ועד1 תשלח ידנית')
        await refreshQuotes()
        setTransferIssue(null)
        return
      }
      // The lift: the building's own lift company, routed by ועד1 by hand.
      if (transferMode === 'admin') {
        const saved = await update(iss.id, { handler: 'management', handler_kind: 'contractor', stage: 'awaiting_assignment', status: 'acknowledged', handled_at: new Date().toISOString() }, { silent: true })
        if (!saved) return
        toast('ועד1 מטפלת · תעביר לחברת המעליות של הבניין')
        setTransferIssue(null)
        return
      }
      const vendor = transferMode === 'contractor' ? contractorName : null
      const { error } = await supabase.rpc('transfer_issue', { p_issue: iss.id, p_mode: transferMode, p_vendor: vendor })
      if (error) {
        toastError(String(error.message).includes('no_punches')
          ? 'הכרטיסייה נגמרה — אפשר לקנות כרטיסייה במסך "חשבון ועד1", או להעביר לספק'
          : 'ההעברה נכשלה')
        return
      }
      // Mirror what the server wrote, so the list updates without a reload.
      await update(iss.id, {
        handler: 'management', status: 'acknowledged', handled_at: new Date().toISOString(),
        handler_kind: transferMode === 'contractor' ? 'contractor' : transferMode === 'vendor' ? 'vendor' : 'handyman',
        stage: { next_visit: 'queued_for_visit', urgent: 'awaiting_assignment', contractor: 'sent_to_vendor', vendor: 'awaiting_assignment' }[transferMode],
        ...(vendor ? { vendor_name: vendor } : {}),
      }, { silent: true })
      if (transferMode === 'contractor') {
        // Server-built message, sent the way this contractor asked to be
        // reached: email for some (the elevator company), WhatsApp for others.
        const res = await notifyIssueDispatch(iss.id)
        const line = describeIssueNotified(res)
        if (res.reached.length) toast(`הועבר ל${vendor} · ${line}`)
        else toastError(`הועבר ל${vendor}, אבל ההודעה לא יצאה — ${line || 'חסרים פרטי קשר לספק'}`)
      } else {
        let msg = { next_visit: 'הועבר — יטופל בביקור הבא', urgent: 'הועבר לטיפול דחוף' }[transferMode] || 'הועבר'
        // ועד1's own handyman gets the job on WhatsApp, with "אגיע / לא יכול".
        if (transferMode === 'next_visit' || transferMode === 'urgent') {
          const { data: hm } = await supabase.functions.invoke('whatsapp', { body: { action: 'job-offer', kind: 'handyman', issueId: iss.id } })
          if (hm?.ok) msg += ' · נשלח לאיש האחזקה'
        }
        toast(msg)
      }
      setTransferIssue(null)
    } finally { setTransferBusy(false) }
  }

  // Issues nobody decided on yet → to the committee's WhatsApp, with decision
  // buttons (ועד1 תטפל / ספק דרך ועד1 / הוועד יטפל). The committee still decides.
  const [decisionBusy, setDecisionBusy] = useState(false)
  const pendingDecisionCount = useMemo(() => allIssues.filter((i) =>
    i.buildingId === selectedBuilding?.id && !i.handler && !['completed', 'resolved', 'closed', 'rejected'].includes(i.status)).length,
  [allIssues, selectedBuilding?.id])
  const sendPendingToCommittee = async () => {
    if (!selectedBuilding?.id || decisionBusy) return
    if (!window.confirm(`לשלוח לחברי הוועד בוואטסאפ ${pendingDecisionCount} פניות שממתינות להחלטה? כל פנייה נשלחת כהודעה עם שלושה כפתורי החלטה.`)) return
    setDecisionBusy(true)
    try {
      const { data } = await supabase.functions.invoke('whatsapp', { body: { action: 'issue-decision', buildingId: selectedBuilding.id } })
      if (!data?.ok) { toastError('השליחה נכשלה'); return }
      if (data.sent) toast(`נשלחו ${data.sent} הודעות להחלטת הוועד${data.skipped ? ` · ${data.skipped} לא נשלחו` : ''}`)
      else toastError(data.template === 'APPROVED' ? 'לא נמצאו חברי ועד עם נייד' : 'נוסח ההודעה עדיין ממתין לאישור של מטא. חבר ועד שכתב למספר של ועד1 ב-24 השעות האחרונות יקבל את ההודעות גם עכשיו.')
    } finally { setDecisionBusy(false) }
  }

  // Open issues this one may repeat, the same category first.
  const duplicateOptions = useMemo(() => {
    const me = closeNoFixIssue
    if (!me) return []
    return allIssues.filter((i) => i.id !== me.id && i.buildingId === me.buildingId && isOpenIssueStatus(i.status))
      .sort((a, b) => (b.category === me.category) - (a.category === me.category) || (b.ticket_no || 0) - (a.ticket_no || 0))
      .map((i) => ({ value: i.id, label: `#${i.ticket_no} ${i.title}` }))
  }, [closeNoFixIssue, allIssues])

  const handleOpenCloseNoFix = useCallback((iss) => { setCloseNoFixIssue(iss); setCloseReason(''); setDuplicateOf('') }, [])

  // Closing without treatment always carries a reason: the resident is told
  // the issue was closed, and "why" is the first thing they will ask.
  const handleCloseNoFix = async () => {
    const main = allIssues.find((i) => i.id === duplicateOf)
    if (!closeNoFixIssue || (!main && !closeReason.trim())) return
    const why = main ? { duplicate_of: main.id, close_reason: `כפולה של פנייה ${main.ticket_no || ''}`.trim() } : { close_reason: closeReason.trim() }
    // A failed save (network drop) must not be reported as "closed": the store
    // already showed the error, so keep the dialog open for another try.
    const saved = await update(closeNoFixIssue.id, { status: 'rejected', ...why }, { silent: true })
    if (!saved) return
    notifyIssueStatus(closeNoFixIssue.id, 'closed')
    toast(main ? `הפנייה אוחדה עם #${main.ticket_no}` : 'הפנייה נסגרה ללא טיפול')
    setCloseNoFixIssue(null)
    setCloseReason('')
  }

  // ── Finish and punch (management side) ─────────────────────────────────────
  const handleOpenFinish = useCallback((iss) => {
    setFinishIssue(iss)
    // One closing window for every case. Who handled it is taken from the issue
    // (the user can change it), and a price agreed in a quote arrives filled in:
    // it may have moved while the job was coordinated, so it stays editable and
    // estimated_cost keeps what was agreed. An AI estimate is never filled in.
    const won = (quotesByIssue[iss.id] || []).find((q) => q.stage === 'won' || q.status === 'accepted')
    const who = iss.handler_kind === 'handyman' && isAdmin ? 'handyman'
      : (['vendor', 'contractor'].includes(iss.handler_kind) || iss.vendor_name) ? 'vendor'
      : iss.handler === 'management' && isAdmin ? 'handyman' : 'committee'
    setFinishForm({
      who, escort: isAdmin && who === 'vendor' && won?.committee_choice === 'coordinate', hours: 1,
      offHours: isOffHours(new Date(), serviceCfg.settings), photoUrl: '', note: iss.close_reason || '',
      vendorCost: won?.amount != null ? String(won.amount) : '', agreed: won?.amount ?? null,
    })
    setFinishParts([])
    setFinishBalance(null)
    setFinishBilling(null)
    loadPunchBalance(iss.buildingId).then(setFinishBalance).catch(() => {})
    loadBuildingBilling(iss.buildingId).then(setFinishBilling).catch(() => {})
    // Everything waiting for the next visit in this building is ticked by
    // default: one call-out, one charge.
    setVisitIds(allIssues
      .filter((o) => o.id !== iss.id && o.buildingId === iss.buildingId && o.stage === 'queued_for_visit' && !isDone(o.status) && o.status !== 'completed')
      .map((o) => o.id))
  }, [serviceCfg.settings, allIssues, quotesByIssue, isAdmin])

  // Other issues in the same building that the management side holds and
  // could close on this same visit.
  const visitCandidates = useMemo(() => {
    if (!finishIssue) return []
    return allIssues.filter((o) => o.id !== finishIssue.id && o.buildingId === finishIssue.buildingId
      && o.handler === 'management' && !isDone(o.status) && o.status !== 'completed')
  }, [finishIssue, allIssues])

  // A return visit for the same fault inside the free window costs nothing.
  const finishIsFreeRevisit = useMemo(() => {
    if (visitIds.length) return false
    if (!finishIssue?.reopened_at || !finishIssue?.resolvedAt) return false
    const days = Number(serviceCfg.settings?.reopen_free_days) || 0
    return (new Date(finishIssue.reopened_at) - new Date(finishIssue.resolvedAt)) / 864e5 <= days
  }, [finishIssue, serviceCfg.settings, visitIds.length])

  // ועד1 charges only when its handyman was there: doing the job, or escorting
  // a vendor. Parts and "same visit" issues belong to those cases alone.
  const finishEscorted = finishForm.who === 'vendor' && !!finishForm.escort
  const finishWithHours = finishForm.who === 'handyman' || finishEscorted
  // Parts only when the handyman did the job: escorting a vendor, he brings none.
  const finishPartsUsed = finishForm.who === 'handyman' ? finishParts : []
  const finishPunches = finishIsFreeRevisit ? 0 : punchesFor(
    { kind: finishWithHours ? 'handyman' : 'vendor', hours: finishForm.hours, offHours: finishForm.offHours }, serviceCfg.settings)

  const handlingPct = Number(serviceCfg.settings?.parts_handling_pct ?? 10)
  const partsApprovalThreshold = Number(serviceCfg.settings?.parts_approval_threshold) || 0
  const lineTotal = (l) => partLineTotal({ qty: l.qty, unitCost: l.unitCost, handlingPct: l.source === 'receipt' ? handlingPct : 0 })
  const finishPartsTotal = finishPartsUsed.reduce((sum, l) => sum + lineTotal(l), 0)
  const finishPlan = serviceCfg.plans.find((p) => p.key === finishBilling?.service_plan) || null
  const finishPolicy = finishBilling?.card_exhausted_policy || 'bill_hourly'
  const finishCovered = finishBalance ? Math.min(Math.max(finishBalance.balance, 0), finishPunches) : finishPunches
  const finishOverflow = Math.max(0, finishPunches - finishCovered)

  const addCatalogPart = (id) => {
    const c = partsCatalog.find((x) => x.id === id)
    if (!c) return
    setFinishParts((ps) => [...ps, { key: crypto.randomUUID(), source: 'catalog', catalogId: c.id, label: c.label, qty: 1, unitCost: Number(c.price) || 0, receiptUrl: '' }])
  }
  const addReceiptPart = () =>
    setFinishParts((ps) => [...ps, { key: crypto.randomUUID(), source: 'receipt', catalogId: null, label: '', qty: 1, unitCost: '', receiptUrl: '', paidByHandyman: true }])
  const setPart = (key, patch) => setFinishParts((ps) => ps.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const removePart = (key) => setFinishParts((ps) => ps.filter((l) => l.key !== key))

  const handleFinishWork = async () => {
    if (!finishIssue || finishBusy) return
    const badPart = finishPartsUsed.find((l) => !String(l.label).trim() || l.unitCost === '' || !(Number(l.unitCost) >= 0) || !(Number(l.qty) > 0))
    if (badPart) { toastError('בכל חלק צריך שם, כמות ומחיר'); return }
    setFinishBusy(true)
    try {
      const others = finishWithHours ? visitCandidates.filter((o) => visitIds.includes(o.id)) : []
      const visitId = crypto.randomUUID()
      const isVendor = !finishWithHours
      const hours = isVendor ? null : Number(finishForm.hours) || 0
      const offHours = isVendor ? false : !!finishForm.offHours
      const baseNote = others.length
        ? `ביקור · ${others.length + 1} פניות: ${[finishIssue, ...others].map((o) => o.title).join(', ')}`
        : finishIssue.title || ''
      const note = finishEscorted ? `ליווי ספק · ${baseNote}` : baseNote

      // Hours: off the card first; what the card does not cover follows the
      // building's own choice (billed by the hour, a new card, or debt).
      let settled = null
      if (finishPunches > 0) {
        const { data, error } = await supabase.rpc('settle_visit_punches', {
          p_building: finishIssue.buildingId, p_visit: visitId, p_issue: others.length ? null : finishIssue.id,
          p_punches: finishPunches, p_hours: hours, p_off_hours: offHours, p_note: note,
        })
        if (error) { toastError('רישום השעות נכשל — הפניות לא נסגרו'); return }
        settled = data
      }

      // Parts: one line each, so the committee sees what was fitted and why.
      for (const l of finishPartsUsed) {
        const total = lineTotal(l)
        const pct = l.source === 'receipt' ? handlingPct : 0
        const label = String(l.label).trim()
        const receipt = (l.receiptUrl || '').trim() || null
        const { error: pErr } = await supabase.from('issue_parts').insert({
          issue_id: finishIssue.id, building_id: finishIssue.buildingId, visit_id: visitId,
          catalog_id: l.catalogId || null, label, qty: Number(l.qty) || 1,
          unit_cost: Number(l.unitCost) || 0, handling_pct: pct, total,
          receipt_url: receipt, created_by: profile?.id || null,
        })
        if (pErr) { toastError('רישום החלקים נכשל'); return }
        const { error: cErr } = await supabase.rpc('create_charge', {
          p_building: finishIssue.buildingId, p_type: 'parts', p_amount: total,
          p_item_key: l.source === 'receipt' ? 'part_receipt' : 'part_stock',
          p_quantity: Number(l.qty) || 1, p_unit_price: Number(l.unitCost) || 0,
          p_issue: finishIssue.id, p_visit: visitId,
          p_note: `${label}${pct ? ` (עלות + ${pct}% טיפול)` : ''}`, p_receipt: receipt,
        })
        if (cErr) { toastError('רישום החיוב על החלקים נכשל'); return }
      }

      // ועד1's own side: what the handyman is owed for this visit.
      if (finishWithHours) {
        const { error: hErr } = await supabase.rpc('log_handyman_work', {
          p_building: finishIssue.buildingId, p_issue: others.length ? null : finishIssue.id, p_visit: visitId,
          p_hours: hours, p_note: note,
          p_parts: finishPartsUsed.filter((l) => l.source === 'receipt' && l.paidByHandyman !== false).map((l) => ({
            label: String(l.label).trim(), amount: Math.round((Number(l.qty) || 1) * (Number(l.unitCost) || 0) * 100) / 100,
            receipt: (l.receiptUrl || '').trim() || null,
          })),
        })
        if (hErr) toastError('ההתחשבנות עם איש האחזקה לא נרשמה — רשמו אותה ידנית')
      }

      // ועד1's side of the record only where ועד1 held the issue or its handyman
      // was there; what the committee closed by itself stays the committee's.
      const managed = finishForm.who !== 'committee' && (finishIssue.handler === 'management' || finishWithHours)
      const savedKind = finishForm.who === 'handyman' ? 'handyman'
        : finishIssue.handler_kind === 'contractor' && !finishEscorted ? 'contractor' : 'vendor'
      // What was actually paid: the vendor's final price (or the committee's own
      // outlay) plus any part ועד1 supplied.
      const paid = finishForm.who !== 'handyman' && finishForm.vendorCost !== '' ? Number(finishForm.vendorCost) || 0 : null
      // Nothing left to pay: there is no second, book-keeping "close" step to
      // remember. Money owed keeps it open.
      const autoClose = !managed && !(paid > 0)
      const nowIso = new Date().toISOString()
      const done = managed
        ? { status: 'completed', resolvedAt: nowIso, stage: 'done_awaiting_confirmation',
            handler: 'management', handler_kind: savedKind, visit_id: visitId }
        : { status: autoClose ? 'closed' : 'completed', resolvedAt: nowIso,
            ...(finishIssue.handler ? {} : { handler: 'committee', handled_at: nowIso }) }
      const partsTotal = Math.round(finishPartsTotal * 100) / 100
      const savedIssue = await update(finishIssue.id, {
        ...done, work_hours: hours, off_hours: offHours,
        punches_charged: (Number(finishIssue.punches_charged) || 0) + finishPunches,
        parts_cost: partsTotal || null, ...(paid != null || partsTotal ? { cost: Math.round(((paid || 0) + partsTotal) * 100) / 100 } : {}),
        after_photo_url: finishForm.photoUrl.trim() || null,
        close_reason: (finishForm.note || '').trim() || null,
      }, { silent: true })
      if (!savedIssue) {
        toastError(finishPunches > 0
          ? 'השעות נרשמו, אבל הפנייה לא נשמרה כטופלה. לא לסיים שוב: יש לעדכן את הסטטוס בעריכה.'
          : 'השמירה נכשלה, הפנייה לא סומנה כטופלה')
        return
      }
      for (const o of others) await update(o.id, done, { silent: true })
      for (const o of [finishIssue, ...others]) notifyIssueStatus(o.id, 'resolved')

      const bits = [others.length ? `ביקור הסתיים · ${others.length + 1} פניות` : autoClose ? 'הפנייה טופלה ונסגרה' : 'הטיפול הסתיים']
      if (settled?.covered) bits.push(`${settled.covered} שעות מהכרטיסייה`)
      if (settled?.billed) bits.push(`${settled.billed} שעות לחיוב`)
      if (settled?.card_id) bits.push('נקנתה כרטיסייה חדשה')
      if (partsTotal) bits.push(`חלקים ₪${partsTotal}`)
      toast(bits.join(' · '))
      setFinishIssue(null)
    } finally { setFinishBusy(false) }
  }

  // Closing is the accompanying committee member's responsibility — require one.
  const handleClose = useCallback((iss) => {
    if (!iss.assigned_to) {
      toastError('יש לשייך חבר ועד מלווה לפני סגירת הפנייה — הוא האחראי לסגירה')
      return
    }
    setFinalCloseIssue(iss)
    setFinalCloseNote(iss.close_reason || '')
  }, [])
  const confirmFinalClose = async () => {
    if (!finalCloseIssue) return
    const saved = await update(finalCloseIssue.id, { status: 'closed', close_reason: finalCloseNote.trim() || null }, { silent: true })
    if (!saved) return
    toast('הפנייה נסגרה')
    setFinalCloseIssue(null)
    setFinalCloseNote('')
  }

  // Deep links from the shell (header/sidebar "קריאה חדשה", global search,
  // dashboard cards): ?new=1 opens the create form, ?open=<id> the issue.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('new') === '1' && selectedBuilding) {
      openCreate()
      setSearchParams({}, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, selectedBuilding])
  useEffect(() => {
    const id = searchParams.get('open')
    if (!id || !allIssues.length) return
    const iss = allIssues.find((i) => i.id === id)
    if (iss) setDetailIssue(iss)
    setSearchParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, allIssues])

  // Refresh detail issue from latest data
  const currentDetailIssue = useMemo(() => {
    if (!detailIssue) return null
    return allIssues.find((i) => i.id === detailIssue.id) || detailIssue
  }, [detailIssue, allIssues])

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (isLoading) return (
    <div className="p-6">
      <PageHeader icon={AlertTriangle} iconColor="purple" title="פניות" />
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--primary)] border-t-transparent" />
          <p className="text-sm text-[var(--text-muted)]">טוען נתונים...</p>
        </div>
      </div>
    </div>
  )

  const bucketCounts = STATUS_BUCKETS.reduce((m, b) => {
    m[b.key] = allIssues.filter((i) => bucketOf(i.status) === b.key).length
    return m
  }, {})
  const exportCsv = () => {
    const rows = [['פנייה', 'כותרת', 'קטגוריה', 'דירה', 'דייר', 'עדיפות', 'סטטוס', 'ספק', 'דווח', 'עלות']]
    filtered.forEach((i) => {
      const u = dir.byId[i.unitId]
      rows.push([i.ticket_no, i.title, i.category, u?.number, u?.name, PRIORITY_MAP[i.priority]?.label, statusInfo(i).label, i.vendor_name, i.reportedAt ? formatDate(i.reportedAt) : '', i.cost ?? i.estimatedCost ?? ''])
    })
    const csv = '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    Object.assign(document.createElement('a'), { href: url, download: 'takalot.csv' }).click()
    URL.revokeObjectURL(url)
  }
  const runAction = (key, iss) => {
    if (key === 'open') handleOpenDetail(iss)
    else if (key === 'finish') handleOpenFinish(iss)
    else if (key === 'ack') handleAcknowledge(iss)
    else if (key === 'quote') handleOpenQuoteDialog(iss)
    else if (key === 'vendor') handleOpenVendorAssign(iss)
    else if (key === 'sched') handleOpenSchedule(iss)
    else if (key === 'complete') handleOpenFinish(iss)
    else if (key === 'close') handleClose(iss)
  }
  const selCls = 'h-[38px] rounded-[var(--radius)] border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-[12px] text-[var(--text-primary)]'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[24px] leading-8 font-bold tracking-[-0.015em] text-[var(--text-primary)]">פניות</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--surface-container)] text-[var(--primary)] text-[12px] font-semibold num-tabular">{stats.open} פעילות</span>
          </div>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            ניהול פניות שוטפות, תיאום ספקים ואישור הצעות מחיר{selectedBuilding ? ` • ${selectedBuilding.name}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />ייצוא לאקסל</Button>
          <Link to="/issue-routing" className="h-[38px] px-3.5 rounded-[var(--radius)] border border-[var(--outline-variant)] bg-[var(--surface)] hover:bg-[var(--surface-secondary)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
            <GitBranch className="h-4 w-4" />ניתוב פניות
          </Link>
          {pendingDecisionCount > 0 && (
            <Button variant="outline" onClick={sendPendingToCommittee} disabled={decisionBusy}
              title="שולח לחברי הוועד בוואטסאפ כל פנייה שממתינה להחלטה, עם כפתורי החלטה">
              💬 {decisionBusy ? 'שולח...' : `להחלטת הוועד בוואטסאפ (${pendingDecisionCount})`}
            </Button>
          )}
          <Button variant="outline" onClick={() => setShowTemplates(true)}><FileText className="h-4 w-4" />מתבנית</Button>
          <Button onClick={openCreate}><Plus className="h-4 w-4" />פנייה חדשה</Button>
        </div>
      </div>

      {isAdmin && <Vaad1Decisions />}

      {upgradeHint?.show && (
        <div className="rounded-[var(--radius)] border border-[var(--primary)] bg-[var(--surface-hover)] p-4 text-[13px] flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <p className="min-w-0">
            <strong>העברתם לוועד1 יותר מ-3 פניות בכל אחד משלושת החודשים האחרונים</strong> ({(upgradeHint.counts || []).join(' · ')}).
            {' '}במסלול ליווי הצעות מספקים כלולות ושעת אחזקה זולה יותר — כנראה ישתלם לכם.
          </p>
          <Link to="/charges" className="shrink-0 h-[34px] px-3 rounded-[var(--radius)] bg-[var(--primary)] text-white text-[13px] font-semibold inline-flex items-center">לפרטים</Link>
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button type="button" className="text-start w-full [&>*]:h-full" onClick={() => pickTile('open')}>
        <StatCard className={tile === 'open' ? 'ring-2 ring-[var(--primary)]' : ''}
          label="פניות פתוחות" icon={ClipboardList} color="blue" value={String(stats.open)}
          note={<span className="px-2 py-0.5 rounded-full bg-[var(--surface-container)] text-[var(--primary-dark)]">{stats.inProgress} בטיפול • {stats.open - stats.inProgress} ממתינות</span>}
          progress={stats.open ? Math.round((stats.inProgress / stats.open) * 100) : 0}
        />
        </button>
        <button type="button" className="text-start w-full [&>*]:h-full" onClick={() => pickTile('urgent')}>
        <StatCard className={tile === 'urgent' ? 'ring-2 ring-[var(--primary)]' : ''}
          label="דחופות" icon={ShieldAlert} color={stats.urgent ? 'red' : 'emerald'} value={String(stats.urgent)}
          note={stats.urgent ? <span className="px-2 py-0.5 rounded-full bg-[var(--danger-light)] text-[var(--danger)]">● דורש תשומת לב מיידית</span> : null}
          sub={stats.overdue ? `${stats.overdue} באיחור` : 'אין פניות באיחור'}
        />
        </button>
        <button type="button" className="text-start w-full [&>*]:h-full" onClick={() => pickTile('quotes')}>
        <StatCard className={tile === 'quotes' ? 'ring-2 ring-[var(--primary)]' : ''}
          label="ממתינות להצעת מחיר" icon={FileText} color="amber" value={String(stats.pendingQuotes)}
          note={stats.repliedQuotes ? <span className="px-2 py-0.5 rounded-full bg-[var(--warning-light)] text-[var(--warning)]">{stats.repliedQuotes} הצעות התקבלו</span> : null}
          sub="הצעות שנשלחו לספקים וטרם נענו"
        />
        </button>
        <button type="button" className="text-start w-full [&>*]:h-full" onClick={() => pickTile('closed')}>
        <StatCard
          label="זמן סגירה ממוצע" icon={Timer} color="emerald"
          value={avgResolutionDays !== null ? `${avgResolutionDays} ימים` : '—'}
          sub={avgResolutionDays !== null ? 'מדיווח ועד סגירה' : 'אין עדיין פניות סגורות'}
        />
        </button>
      </div>

      {/* Filter card */}
      <div className="p-3 sm:p-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)] space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <TabGroup
            tabs={[
              { key: 'all', label: 'הכל', count: allIssues.length },
              ...STATUS_BUCKETS.map((b) => ({ key: b.key, label: b.label, count: bucketCounts[b.key] })),
            ]}
            activeTab={statusFilter}
            onChange={(k) => { setTile(null); setStatusFilter(k) }}
          />
          <div className="flex items-center gap-1 p-1 rounded-[var(--radius)] bg-[var(--surface-secondary)] border border-[var(--border)] self-start">
            <button onClick={() => setViewMode('list')} title="טבלה" className={`p-1.5 rounded ${viewMode === 'list' ? 'bg-[var(--surface)] text-[var(--primary)] shadow-[var(--shadow)]' : 'text-[var(--text-muted)]'}`}><LayoutList className="h-4 w-4" /></button>
            <button onClick={() => setViewMode('kanban')} title="לוח" className={`p-1.5 rounded ${viewMode === 'kanban' ? 'bg-[var(--surface)] text-[var(--primary)] shadow-[var(--shadow)]' : 'text-[var(--text-muted)]'}`}><Columns3 className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBar value={search} onChange={setSearch} placeholder="חיפוש לפי כותרת, תיאור, ספק או קטגוריה..." className="flex-1 min-w-[220px]" />
          <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={selCls} aria-label="עדיפות">
            {PRIORITY_FILTERS.map((p) => <option key={p.key} value={p.key}>{p.key === 'all' ? 'עדיפות: הכל' : `עדיפות: ${p.label}`}</option>)}
          </select>
          <select value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} className={selCls} aria-label="ספק">
            {vendorFilterOptions.map((v) => <option key={v.key} value={v.key}>{v.key === 'all' ? 'ספק: הכל' : v.label}</option>)}
          </select>
          <select value={quoteFilter} onChange={(e) => setQuoteFilter(e.target.value)} className={selCls} aria-label="הצעות מחיר">
            {QUOTE_FILTERS.map((q) => <option key={q.key} value={q.key}>{q.key === 'all' ? 'הצעות מחיר: הכל' : q.label}</option>)}
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={selCls} title="מתאריך" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={selCls} title="עד תאריך" />
        </div>
      </div>

      <div ref={listRef} className="scroll-mt-20">
        {tile && (
          <button type="button" onClick={() => setTile(null)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-container)] px-3 py-1 text-[13px] font-semibold text-[var(--primary)]">
            מוצגות: {{ open: 'פניות פתוחות', urgent: 'דחופות', quotes: 'ממתינות להצעת מחיר' }[tile]} ({filtered.length}) <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Ledger / Kanban */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title="אין פניות"
          description={search ? 'לא נמצאו תוצאות לחיפוש' : 'לא דווחו פניות'}
          actionLabel={!search ? 'פנייה חדשה' : undefined}
          onAction={!search ? openCreate : undefined}
        />
      ) : viewMode === 'list' ? (
        <>
          {/* Desktop: dense ledger */}
          <div className="hidden md:block rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between bg-[var(--surface-secondary)]/50">
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">רשימת הפניות <span className="font-medium text-[var(--text-muted)]">({filtered.length} מוצגות)</span></h2>
              <span className="text-[11px] text-[var(--text-muted)]">פתוחות תחילה, לפי עדיפות</span>
            </div>
            <div className="overflow-x-auto">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>פנייה</th><th>תיאור וקטגוריה</th><th>דירה ודייר</th><th>עדיפות</th><th>סטטוס</th><th>ספק מוקצה</th><th>מועד</th><th>פעולה הבאה</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((iss) => (
                    <IssueRow key={iss.id} iss={iss} unit={dir.byId[iss.unitId]} onOpen={handleOpenDetail} onAction={runAction} svc={svc} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {/* Mobile: cards */}
          <div className="md:hidden grid grid-cols-1 gap-3">
            {filtered.map((iss) => (
              <IssueCard
                key={iss.id}
                iss={iss}
                unit={dir.byId[iss.unitId]}
                issueQuotes={quotesByIssue[iss.id] || []}
                buildingName={null}
                accompanier={memberNameById[iss.assigned_to]}
                onOpen={handleOpenDetail}
                onAcknowledge={handleAcknowledge}
                onOpenQuoteDialog={handleOpenQuoteDialog}
                onOpenVendorAssign={handleOpenVendorAssign}
                onOpenSchedule={handleOpenSchedule}
                onOpenComplete={handleOpenFinish}
                onClose={handleClose}
                svc={svc}
                onSelfHandle={handleSelfHandle}
                onTransfer={handleTransfer}
                onCloseNoFix={handleOpenCloseNoFix}
                onFinishWork={handleOpenFinish}
              />
            ))}
          </div>
        </>
      ) : (
        /* Kanban view */
        <div className="flex gap-4 overflow-x-auto pb-4">
          {STATUS_BUCKETS.map((statusInfo) => {
            const statusKey = statusInfo.key
            const columnIssues = filtered.filter((iss) => bucketOf(iss.status) === statusKey)
            return (
              <div key={statusKey} className="min-w-[280px] max-w-[320px] flex-shrink-0">
                <div className="flex items-center justify-between gap-2 mb-3 px-3 py-2 rounded-[var(--radius)] bg-[var(--surface-secondary)] border border-[var(--border)]">
                  <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] num-tabular">{columnIssues.length}</span>
                </div>
                <div className="space-y-3">
                  {columnIssues.length === 0 ? (
                    <div className="text-center text-xs text-[var(--text-muted)] py-8 border border-dashed border-[var(--border)] rounded-[var(--radius)]">
                      אין פניות
                    </div>
                  ) : (
                    columnIssues.map((iss) => (
                      <IssueCard
                        key={iss.id}
                        iss={iss}
                        unit={dir.byId[iss.unitId]}
                        issueQuotes={quotesByIssue[iss.id] || []}
                        buildingName={null}
                        accompanier={memberNameById[iss.assigned_to]}
                        onOpen={handleOpenDetail}
                        onAcknowledge={handleAcknowledge}
                        onOpenQuoteDialog={handleOpenQuoteDialog}
                        onOpenVendorAssign={handleOpenVendorAssign}
                        onOpenSchedule={handleOpenSchedule}
                        onOpenComplete={handleOpenFinish}
                        onClose={handleClose}
                svc={svc}
                onSelfHandle={handleSelfHandle}
                onTransfer={handleTransfer}
                onCloseNoFix={handleOpenCloseNoFix}
                onFinishWork={handleOpenFinish}
                      />
                    ))
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Detail Modal */}
      <DetailModal
        open={!!currentDetailIssue}
        onOpenChange={() => setDetailIssue(null)}
        title={currentDetailIssue ? currentDetailIssue.title : ''}
        onEdit={() => openEdit(currentDetailIssue)}
      >
        {currentDetailIssue && (() => {
          const iss = currentDetailIssue
          const issueQuotes = quotesByIssue[iss.id] || []
          return (
            <>
              <DetailRow label="מספר פנייה" value={(iss.ticket_no ?? iss.ticketNo) ? `#${iss.ticket_no ?? iss.ticketNo}` : null} />
              <DetailRow label="בניין" value={buildingMap[iss.buildingId]?.name} />
              <DetailRow label="דירה" value={getUnitDisplay(iss.unitId || iss.reportedBy)} />
              <DetailRow label="קטגוריה" value={iss.category} />
              <DetailRow label="תיאור" value={iss.description} />
              {atContractor(iss) && <DetailRow label="אצל" value={iss.vendor_name} />}
              {iss.vendor_reply && <DetailRow label="תשובת הספק" value={iss.vendor_reply} />}
              {iss.photo_url && (
                <a href={iss.photo_url} target="_blank" rel="noopener noreferrer" className="block">
                  <img src={iss.photo_url} alt="תמונת התקלה" className="mt-1 max-h-48 rounded-lg border border-[var(--border)] object-cover" />
                </a>
              )}
              {/* What to do next comes first: it used to sit under every detail row, below the fold. */}
              <div className="flex flex-wrap gap-2 py-2">
                {/* One button per step. The AI analysis runs by itself when the issue opens. */}
                {(flowFor(iss, svc) === 'triage' || orphaned(iss, svc)) && (
                  <>
                    <Button size="sm" onClick={() => { handleTransfer(iss); setDetailIssue(null) }}>
                      <ArrowRight className="h-3.5 w-3.5" /> ועד1 תטפל
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => { handleSelfHandle(iss); setDetailIssue(null) }}>
                      <Wrench className="h-3.5 w-3.5" /> הוועד מטפל
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => { setDetailIssue(null); handleOpenFinish(iss) }}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> כבר טופל
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => { setDetailIssue(null); handleOpenCloseNoFix(iss) }}>
                      <X className="h-3.5 w-3.5" /> סגור ללא טיפול
                    </Button>
                  </>
                )}
                {/* A repeat or a mistake is often noticed only after it was taken. */}
                {iss.handler === 'committee' && flowFor(iss, svc) === 'legacy' && !isDone(iss.status) && (
                  <Button variant="outline" size="sm" onClick={() => { setDetailIssue(null); handleOpenCloseNoFix(iss) }}>
                    <X className="h-3.5 w-3.5" /> כפולה / ללא טיפול
                  </Button>
                )}
                {/* ועד1 coordinates the chosen vendor: the date goes to the committee and the vendor. */}
                {flowFor(iss, svc) === 'manage' && iss.handler_kind === 'vendor' && iss.vendor_name && ['awaiting_assignment', 'scheduled'].includes(iss.stage) && (
                  <Button variant={awaitingDate(iss) ? 'default' : 'outline'} size="sm" onClick={() => { setDetailIssue(null); handleOpenSchedule(iss) }}>
                    <Calendar className="h-3.5 w-3.5" /> {awaitingDate(iss) ? 'קבע מועד' : 'שנה מועד'}
                  </Button>
                )}
                {flowFor(iss, svc) === 'manage' && !inQuoteRound(iss) && (
                  <Button variant={awaitingDate(iss) ? 'outline' : 'default'} size="sm" onClick={() => { setDetailIssue(null); handleOpenFinish(iss) }}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> {iss.handler_kind === 'handyman' ? 'סיום טיפול וניקוב' : 'סיום טיפול'}
                  </Button>
                )}
                {iss.status === 'reported' && flowFor(iss, svc) === 'legacy' && (
                  <Button variant="outline" size="sm" onClick={() => handleAcknowledge(iss)}>
                    <Check className="h-3.5 w-3.5" /> אשר
                  </Button>
                )}
                {/* Also while a quote round is open: ועד1 may add another vendor to it. */}
                {isAdmin && (inQuoteRound(iss) || (flowFor(iss, svc) === 'legacy' && ['reported', 'acknowledged'].includes(iss.status))) && (
                  <Button variant="outline" size="sm" onClick={() => handleOpenQuoteDialog(iss)}>
                    <FileText className="h-3.5 w-3.5" /> בקש הצעת מחיר
                  </Button>
                )}
                {/* Direct assignment bypasses quotes: only outside the ועד1 flow. */}
                {isAdmin && !iss.vendor_name && ['reported','acknowledged','quoted','approved'].includes(iss.status) && flowFor(iss, svc) === 'legacy' && (
                  <Button variant="outline" size="sm" onClick={() => handleOpenVendorAssign(iss)}>
                    <Users className="h-3.5 w-3.5" /> קבע ספק
                  </Button>
                )}
                {iss.status === 'approved' && (
                  <Button variant="outline" size="sm" onClick={() => handleOpenSchedule(iss)}>
                    <Calendar className="h-3.5 w-3.5" /> תזמן
                  </Button>
                )}
                {['scheduled','in_progress'].includes(iss.status) && flowFor(iss, svc) === 'legacy' && (
                  <Button variant="outline" size="sm" onClick={() => { setDetailIssue(null); handleOpenFinish(iss) }}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> סמן כבוצע
                  </Button>
                )}
                {iss.status === 'completed' && (
                  <Button variant="outline" size="sm" onClick={() => handleClose(iss)}>
                    <X className="h-3.5 w-3.5" /> סגור
                  </Button>
                )}
                {isCommitteeUser && iss.handler !== 'management' && !isDone(iss.status) && !['manage', 'watch'].includes(flowFor(iss, svc)) && (
                  <VendorForwardButton key={`v-${iss.id}`} issue={iss} onForwarded={(v) => handleForwardedToVendor(iss, v)} />
                )}
                {/* Rarely needed: kept out of the way, behind "⋯". */}
                {/* Temporary: the building's management company takes its work in its own system. */}
                {isCommitteeUser && (selectedBuilding?.mgmt_forward_enabled ?? selectedBuilding?.mgmtForwardEnabled) && (
                  <MgmtForwardButton key={iss.id} issue={iss} buildingId={selectedBuilding.id} />
                )}
                {/* Opens in the flow, not as a popover: a popover got clipped by the modal's edge. */}
                {/* It sits at the bottom of a scrolling modal, so the options opened
                    below the fold; bring them into view instead of making the user scroll. */}
                <details className="basis-full"
                  onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }}>
                  <summary className="inline-block list-none cursor-pointer select-none rounded-md border border-[var(--border)] px-2.5 py-1 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]" aria-label="פעולות נוספות">⋯ עוד</summary>
                  <div className="mt-2 flex flex-wrap gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1">
                    <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-[var(--surface-hover)]" onClick={() => openEdit(iss)}>
                      <Pencil className="h-3.5 w-3.5" /> עריכה
                    </button>
                    {issueQuotes.some((q) => ['offered', 'awaiting_amount', 'visit_requested', 'awaiting_date', 'submitted'].includes(q.stage)) && (
                      <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-[var(--surface-hover)]" onClick={() => handleCloseQuotes(iss)}>
                        <X className="h-3.5 w-3.5" /> עצור את סבב ההצעות
                      </button>
                    )}
                    <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-[var(--danger)] hover:bg-[var(--surface-hover)]"
                      onClick={() => { setDetailIssue(null); setDeleteTarget(iss) }}>
                      <Trash2 className="h-3.5 w-3.5" /> מחיקה
                    </button>
                  </div>
                </details>
              </div>
              {/* The vendor's work sheet matters once a vendor is in the picture.
                  Before that it is one fold away, not the centre of the screen. */}
              {isCommitteeUser && (iss.vendor_name || ['vendor', 'contractor'].includes(iss.handler_kind) || issueQuotes.length > 0
                ? <IssueVendorDetails issue={iss} />
                : (
                  <details className="pt-1">
                    <summary className="cursor-pointer select-none text-[13px] text-[var(--text-secondary)]">פרטים ותמונות לספק</summary>
                    <IssueVendorDetails issue={iss} />
                  </details>
                ))}
              <DetailRow
                label="עדיפות"
                value={
                  <span className="inline-flex items-center gap-2">
                    <Badge variant={PRIORITY_MAP[iss.priority]?.variant}>{PRIORITY_MAP[iss.priority]?.label}</Badge>
                    {isCommitteeUser && !isDone(iss.status) && (
                      <button type="button" className="text-[12px] text-[var(--primary)] underline" onClick={() => togglePriority(iss)}>
                        {isEmergency(iss) ? 'הפוך לרגילה' : 'הפוך לדחופה'}
                      </button>
                    )}
                  </span>
                }
              />
              <DetailRow
                label="סטטוס"
                value={
                  <Badge variant={statusInfo(iss).variant}>
                    {statusInfo(iss).label}
                  </Badge>
                }
              />
              <DetailRow label="ספק" value={iss.vendor_name} />
              {/* One price line at a time: the AI's rough range until somebody has
                  named a price, then that price. Two numbers side by side read
                  as two quotes. */}
              {iss.estimatedCost != null && iss.estimatedCost !== ''
                ? <DetailRow label={issueQuotes.some((q) => q.stage === 'won' || q.status === 'accepted') ? 'מחיר שסוכם עם הספק' : 'עלות משוערת (הוזנה ידנית)'} value={`${formatCurrency(iss.estimatedCost)} לפני מע"מ`} />
                : <DetailRow label="הערכת AI (לא מחיר)" value={iss.ai_cost_estimate ? <span dir="ltr">{iss.ai_cost_estimate}</span> : null} />}
              <DetailRow label="עלות בפועל" value={iss.cost != null && iss.cost !== '' ? formatCurrency(iss.cost) : null} />
              <DetailRow label={iss.status === 'rejected' ? 'סיבת הסגירה' : 'אופן הטיפול'} value={iss.close_reason || null} />
              <details className="pt-1">
                <summary className="cursor-pointer select-none text-[13px] text-[var(--text-secondary)]">תאריכים ופרטים נוספים</summary>
              <DetailRow label="תאריך דיווח" value={iss.reportedAt ? formatDate(iss.reportedAt) : null} />
              <DetailRow label="תאריך מתוזמן" value={iss.scheduledDate ? formatDate(iss.scheduledDate) : null} />
              <DetailRow label="תאריך פתרון" value={iss.resolvedAt ? formatDate(iss.resolvedAt) : null} />
              <DetailRow label="זמן שחלף" value={iss.reportedAt ? timeAgo(iss.reportedAt) : null} />
              <DetailRow label="עמידה בזמן" value={
                iss.status !== 'completed' && iss.status !== 'closed' ? (
                  <span className={`inline-flex items-center gap-1 text-xs font-medium ${isOverdueSLA(iss) ? 'text-red-600' : 'text-green-600'}`}>
                    <Clock className="h-3 w-3" />
                    {isOverdueSLA(iss) ? 'באיחור' : 'בזמן'}
                  </span>
                ) : null
              } />
              </details>

              {/* Quote Management Panel */}
              {issueQuotes.length > 0 && (
                <div className="mt-4 pt-4 border-t border-[var(--border)]">
                  <h4 className="text-sm font-semibold text-[var(--text-primary)] mb-3">הצעות מחיר ({issueQuotes.length})</h4>
                  {(() => {
                    const a = analyzeQuotes(issueQuotes.map(q => ({ ...q, valid_until: q.validUntil, amount: q.amount })), { requireMin: 3 })
                    if (a.count === 0) return null
                    // From the WhatsApp flow the committee sees one quote; a comparison box means nothing to them.
                    if (!isAdmin && issueQuotes.some((q) => q.stage)) return null
                    return (
                      <div className="mb-3 rounded-lg bg-[var(--bg-secondary)] p-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--text-secondary)]">מומלצת (הזולה התקפה)</span>
                          <span className="font-bold text-emerald-600">{a.recommended.vendorName} · {formatCurrency(a.recommended.amount)}</span>
                        </div>
                        {a.count > 1 && <div className="flex items-center justify-between"><span className="text-[var(--text-secondary)]">פער בין הצעות</span><span className={a.spreadPct > 30 ? 'text-amber-600 font-medium' : 'text-[var(--text-muted)]'}>{a.spreadPct}%</span></div>}
                        {a.outliers.length > 0 && <p className="text-amber-600">⚠ {a.outliers.length} הצעות גבוהות ב-30%+ מהחציון</p>}
                        {a.needsMore && <p className="text-red-600">⚠ חסרות {a.missing} הצעות (מומלץ 3 לפני אישור)</p>}
                      </div>
                    )
                  })()}
                  {isAdmin && issueQuotes.some((q) => q.stage === 'submitted') && !issueQuotes.some((q) => q.recommended || q.stage === 'won') && (
                    <div className="mb-2 flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => handlePickNow(iss)}>שלח לוועד את הזולה עכשיו</Button>
                    </div>
                  )}
                  <div className="space-y-2">
                    {issueQuotes.map((q) => (
                      <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[var(--surface-hover)] text-sm">
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-medium text-[var(--text-primary)]">{q.vendorName}</p>
                          <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
                            {q.amount != null && <span>{formatCurrency(q.amount)} לפני מע"מ</span>}
                            <Badge variant={q.status === 'accepted' ? 'success' : ['rejected', 'declined', 'expired'].includes(q.status) ? 'danger' : q.stage === 'submitted' ? 'info' : 'warning'}>
                              {q.recommended && !q.committee_choice ? 'נשלחה לוועד' : (QUOTE_STAGE_LABELS[q.stage] || QUOTE_STATUS_LABELS[q.status] || q.status)}
                            </Badge>
                            {q.committee_choice && <span>{QUOTE_CHOICE_LABELS[q.committee_choice]}</span>}
                            {q.available_when && <span>{q.available_by ? 'ביצוע' : 'מועד'}: {q.available_when}</span>}
                            {q.deadline && ['offered', 'awaiting_amount', 'visit_requested'].includes(q.stage) && (
                              <span>עד {new Date(q.deadline).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                            )}
                            {q.validUntil && <span>בתוקף עד: {formatDate(q.validUntil)}</span>}
                          </div>
                        </div>
                        {q.recommended && !q.committee_choice && q.stage === 'submitted' && (
                          <div className="flex flex-wrap gap-1.5 justify-end">
                            <Button size="sm" onClick={() => handleQuoteChoice(q, 'take')} style={{ background: 'var(--primary)', color: 'white' }}>
                              <Check className="h-3 w-3" />
                              סוגרים איתו
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => handleQuoteChoice(q, 'coordinate')}>תאמו ולוו אותנו</Button>
                            <Button size="sm" variant="ghost" onClick={() => handleQuoteChoice(q, 'reject')}>לא מתאים</Button>
                          </div>
                        )}
                        {/* Quotes the committee recorded itself (not from the WhatsApp flow) are accepted directly. */}
                        {!q.stage && (q.status === 'received' || (q.status === 'pending' && q.amount != null && q.amount > 0)) && (
                          <Button size="sm" variant="outline" onClick={() => handleAcceptQuote(q)}>
                            <Check className="h-3 w-3" />
                            קבל הצעה
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </>
          )
        })()}
      </DetailModal>

      {/* Delete Confirm */}
      <DeleteConfirm
        open={!!deleteTarget}
        onOpenChange={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        itemName={deleteTarget ? (deleteTarget.title || 'פנייה') : ''}
      />

      {/* Full Issue Workflow Dialog */}
      <Dialog open={!!workflowIssue} onOpenChange={(open) => { if (!open) setWorkflowIssue(null) }}>
        <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ArrowRight className="h-5 w-5 text-[var(--primary)]" />
              תהליך טיפול — {workflowIssue?.title}
            </DialogTitle>
          </DialogHeader>

          {/* Step indicator */}
          <div className="flex items-center gap-0 mb-4">
            {['1. ניתוח', '2. ועד', '3. ספקים'].map((label, i) => (
              <div key={i} className="flex items-center flex-1">
                <div className="flex flex-col items-center flex-1">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors"
                    style={{
                      background: workflowStep > i + 1 ? 'var(--success, #22c55e)' : workflowStep === i + 1 ? 'var(--primary)' : 'var(--border)',
                      color: workflowStep >= i + 1 ? 'white' : 'var(--text-secondary)',
                    }}
                  >
                    {workflowStep > i + 1 ? '✓' : i + 1}
                  </div>
                  <span className="text-xs mt-1 text-[var(--text-secondary)]">{label.split('. ')[1]}</span>
                </div>
                {i < 2 && (
                  <div className="h-0.5 flex-1 mx-1 mb-4" style={{ background: workflowStep > i + 1 ? 'var(--success, #22c55e)' : 'var(--border)' }} />
                )}
              </div>
            ))}
          </div>

          {/* STEP 1: Analysis */}
          {workflowStep === 1 && (
            <div className="space-y-4">
              {(aiAnalysisLoading || (!aiAnalysisResult && !aiAnalysisError)) && <AiWaiting secs={aiElapsed} />}
              {aiAnalysisError && (
                <p className="text-sm text-[var(--danger)] py-4">{aiAnalysisError}</p>
              )}
              {aiAnalysisResult && (
                <>
                  <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                    <p className="text-xs font-bold text-[var(--text-secondary)]">🔍 אבחון</p>
                    <p className="text-sm text-[var(--text-primary)]">{aiAnalysisResult.diagnosis}</p>
                    {aiAnalysisResult.scope && <p className="text-xs text-[var(--text-secondary)]">היקף: {aiAnalysisResult.scope}</p>}
                  </div>
                  {aiAnalysisResult.risks && (
                    <div className="rounded-xl bg-red-50 border border-red-200 p-3">
                      <p className="text-xs font-bold text-red-700">⚠️ סיכון</p>
                      <p className="text-sm text-red-800">{aiAnalysisResult.risks}</p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {aiAnalysisResult.recommended_vendor_category && (
                      <Badge variant="info">{aiAnalysisResult.recommended_vendor_category}</Badge>
                    )}
                    {aiAnalysisResult.estimated_cost_range && (
                      <Badge variant="warning">עלות: {aiAnalysisResult.estimated_cost_range}</Badge>
                    )}
                  </div>
                  {aiAnalysisResult.recommended_search_terms && (
                    <p className="text-xs text-[var(--text-secondary)] bg-[var(--surface-hover)] rounded-lg px-3 py-1.5">
                      🔍 מונחי חיפוש: {aiAnalysisResult.recommended_search_terms}
                    </p>
                  )}
                  <div className="flex gap-2 pt-2">
                    <Button onClick={() => { markSentToCommittee(workflowIssue); setWorkflowStep(2) }} disabled={!workflowIssue}>
                      המשך — הגשה לוועד
                      <ArrowRight className="h-4 w-4 mr-1" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 2: Committee */}
          {workflowStep === 2 && workflowIssue && (() => {
            const msg = buildCommitteeMessage(workflowIssue, aiAnalysisResult)
            return (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                  <p className="text-sm font-bold text-[var(--text-primary)] mb-2">📨 הודעה לוועד הבית</p>
                  <pre className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed bg-[var(--surface-hover)] rounded-lg p-3 text-sm">{msg}</pre>
                  <Button size="sm" variant="ghost" onClick={() => copyToClipboard(msg, 'committee_msg')}>
                    {copiedField === 'committee_msg' ? <><CheckCheck className="h-3.5 w-3.5 text-green-600 ml-1" />הועתק</> : <><Copy className="h-3.5 w-3.5 ml-1" />העתק הודעה</>}
                  </Button>
                </div>

                {/* Committee members with WhatsApp buttons */}
                {committeeMembers.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">חברי ועד הבניין ({committeeMembers.length})</p>
                    {committeeMembers.map((m) => {
                      const profile = m.profiles
                      const name = profile ? [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.email : m.user_id
                      const phone = profile?.phone || ''
                      return (
                        <div key={m.id} className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--border)]">
                          <div>
                            <p className="text-sm font-medium text-[var(--text-primary)]">{name}</p>
                            <p className="text-xs text-[var(--text-secondary)]">{m.role === 'committee_chair' ? 'יו"ר ועד' : m.role === 'committee' ? 'חבר ועד' : 'מנהל'}{phone ? ` · ${phone}` : ''}</p>
                          </div>
                          {phone ? (
                            <a href={buildContactLink(phone, msg)} target="_blank" rel="noopener noreferrer">
                              <Button size="sm" variant="outline">{isWhatsappable(phone) ? '💬 שלח WhatsApp' : '📞 התקשר'}</Button>
                            </a>
                          ) : (
                            <span className="text-xs text-[var(--text-secondary)]">אין טלפון</span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--text-secondary)]">לא הוגדרו חברי ועד לבניין זה. ניתן להוסיף בהגדרות מערכת.</p>
                )}

                {/* Accompanying committee member — owns the issue and is the
                    one responsible for closing it. */}
                <div className="pt-2 border-t border-[var(--border)]">
                  <label className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5">
                    חבר ועד מלווה (אחראי לטיפול ולסגירה)
                  </label>
                  <select
                    value={workflowIssue.assigned_to || ''}
                    onChange={(e) => assignAccompanier(workflowIssue, e.target.value)}
                    className="w-full h-10 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-light)]/25"
                  >
                    <option value="">— בחר חבר ועד מלווה —</option>
                    {committeeMembers.map((m) => {
                      const p = m.profiles
                      const name = p ? [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email : m.user_id
                      return <option key={m.user_id} value={m.user_id}>{name}</option>
                    })}
                  </select>
                  {!workflowIssue.assigned_to && (
                    <p className="text-xs text-amber-600 mt-1">חובה לשייך מלווה — הוא האחראי לסגירת הפנייה.</p>
                  )}
                </div>

                {/* Decision buttons */}
                <div className="pt-2 border-t border-[var(--border)]">
                  <p className="text-sm font-semibold text-[var(--text-primary)] mb-3">החלטת ועד:</p>
                  <div className="flex gap-3">
                    <Button onClick={() => { approveForQuotes(workflowIssue) }} className="gap-1.5">
                      <CheckCheck className="h-4 w-4" />
                      אשר — קבל הצעות מחיר
                    </Button>
                    <Button
                      variant="destructive"
                      onClick={() => closeByCommittee(workflowIssue)}
                    >
                      דחה — לא לטיפול
                    </Button>
                  </div>
                </div>
              </div>
            )
          })()}

          {/* STEP 3: Vendors */}
          {workflowStep === 3 && workflowIssue && (() => {
            const building = buildingMap[workflowIssue.buildingId]
            // The agent's category (set automatically on every issue, or when the
            // committee runs analysis) is the primary signal; fall back to the
            // manual category.
            const category = aiAnalysisResult?.recommended_vendor_category
              || workflowIssue.ai_category || workflowIssue.category || ''

            // Prefer an EXACT category match (clean + relevant) — the agent
            // already disambiguated. Only fall back to fuzzy synonym ranking when
            // no exact-category vendor exists.
            const exact = category
              ? allVendors
                  .filter((v) => !v.is_blacklisted && v.category === category)
                  .map((v) => ({ v, km: vendorDistanceKm(v, buildingOf(workflowIssue.building_id)) }))
                  // Preferred first, then distance bands (≤7, ≤20, ≤40, beyond), then rating.
                  .sort((a, b) => {
                    const band = (km) => (km == null ? 3 : km <= 7 ? 0 : km <= 20 ? 1 : km <= 40 ? 2 : 4)
                    return ((b.v.preferred ? 1 : 0) - (a.v.preferred ? 1 : 0)) || (band(a.km) - band(b.km)) || ((Number(b.v.rating) || 0) - (Number(a.v.rating) || 0))
                  })
                  .map((x) => x.v)
              : []
            const matchedVendors = exact.length > 0
              ? exact.slice(0, 8)
              : rankVendorsForIssue({
                  category,
                  ai_search_terms: aiAnalysisResult?.recommended_search_terms || workflowIssue.ai_search_terms,
                  title: workflowIssue.title,
                  description: workflowIssue.description,
                  priority: workflowIssue.priority,
                }, allVendors, { building: buildingOf(workflowIssue.building_id) }).map((r) => r.vendor).slice(0, 8)

            return (
              <div className="space-y-4">
                {/* Summary */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      ספקים מתאימים — {category || 'כללי'}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {matchedVendors.length} ספקים ממאגר הבניין · שלח למומלץ או לכולם
                    </p>
                  </div>
                  {matchedVendors.some((v) => v.membership_status === 'agreed') && (
                    <Button size="sm" onClick={() => sendQuoteToAll(matchedVendors, workflowIssue, building)} disabled={quoteBulk.running} className="shrink-0">
                      {quoteBulk.running ? `שולח ${quoteBulk.done}/${quoteBulk.total}...` : '📨 שלח לכל המומלצים'}
                    </Button>
                  )}
                </div>

                {matchedVendors.length === 0 && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                    לא נמצא ספק תואם במאגר לקטגוריה "{category || 'כללי'}". הוסף ספק חדש במסך
                    "ספקים" — כל הפניות מנותבות למאגר הספקים של הבניין ללא חיפוש ברשת.
                  </div>
                )}

                {/* DB vendors */}
                {matchedVendors.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wide">ממאגר הספקים</p>
                    {matchedVendors.map((v, idx) => {
                      const quoteMsg = buildVendorQuoteMessage(workflowIssue, v, building)
                      // Only vendors who confirmed cooperation ("agreed") may
                      // receive call requests.
                      const approved = v.membership_status === 'agreed'
                      return (
                        <div key={v.id} className={`rounded-lg border p-3 space-y-2 ${idx === 0 ? 'border-[var(--primary)] bg-[var(--primary-bg)]/30' : 'border-[var(--border)]'} ${approved ? '' : 'opacity-70'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-sm text-[var(--text-primary)] truncate">
                                {idx === 0 && <span className="text-[10px] font-bold text-[var(--primary)] ml-1">★ מומלץ</span>}
                                {v.name}
                              </p>
                              <p className="text-xs text-[var(--text-secondary)]">{v.category}{v.rating ? ` · ⭐ ${v.rating}${v.review_count ? ` (${v.review_count})` : ''}` : ''}{(() => { const km = formatKm(vendorDistanceKm(v, building)); return km ? ` · 📍 ${km}` : '' })()}{v.phone ? ` · ${v.phone}` : ''}</p>
                            </div>
                            <div className="flex gap-1.5 shrink-0 items-center">
                              {approved ? (
                                <>
                                  <Button size="sm" variant="ghost" onClick={() => copyToClipboard(quoteMsg, `vendor_${v.id}`)}>
                                    {quoteRequestCopied === `vendor_${v.id}` || copiedField === `vendor_${v.id}` ? <CheckCheck className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                                  </Button>
                                  {workflowIssue?.photo_url && (
                                    <Button size="sm" variant="outline" onClick={() => shareQuoteWithPhoto(workflowIssue, v, building)}>📷 שלח עם תמונה</Button>
                                  )}
                                  {v.phone && (
                                    <Button size="sm" variant="outline" onClick={() => handleVendorSend(v, quoteMsg, workflowIssue, building)}>
                                      {isWhatsappable(v.phone) ? '💬 שלח' : '📞 התקשר'}
                                    </Button>
                                  )}
                                </>
                              ) : (
                                <span className="text-[11px] text-amber-600 font-medium whitespace-nowrap">טרם אישר הצטרפות — אשר במסך ספקים</span>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}


                {/* Supervisor (מפקח) — optional, from the separate supervisors list */}
                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] cursor-pointer">
                    <input type="checkbox" checked={!!workflowIssue.needs_supervisor}
                      onChange={(e) => setWorkflowField(workflowIssue, 'needs_supervisor', e.target.checked)}
                      className="h-4 w-4 rounded accent-[var(--primary)]" />
                    נדרש מפקח לליווי העבודה
                  </label>
                  {workflowIssue.needs_supervisor && (
                    supervisors.length === 0 ? (
                      <p className="text-xs text-amber-600">אין מפקחים ברשימה — הוסף במסך "מפקחים".</p>
                    ) : (
                      <select
                        value={workflowIssue.supervisor_id || ''}
                        onChange={(e) => setWorkflowField(workflowIssue, 'supervisor_id', e.target.value || null)}
                        className="w-full h-10 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-light)]/25"
                      >
                        <option value="">— בחר מפקח מהרשימה —</option>
                        {supervisors.filter((s) => s.is_active !== false).map((s) => (
                          <option key={s.id} value={s.id}>{s.name}{s.specialty ? ` · ${s.specialty}` : ''}</option>
                        ))}
                      </select>
                    )
                  )}
                </div>

                <div className="pt-2 border-t border-[var(--border)]">
                  <Button
                    onClick={() => { update(workflowIssue.id, { status: 'quoted' }); setWorkflowIssue(null) }}
                    disabled={matchedVendors.length < 1}
                  >
                    סיים — המשך למעקב הצעות
                  </Button>
                </div>
              </div>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* AI Issue Analysis Dialog */}
      <Dialog open={!!aiAnalysisIssue} onOpenChange={(open) => { if (!open) setAiAnalysisIssue(null) }}>
        <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[var(--primary)]" />
              ניתוח תקלה — {aiAnalysisIssue?.title}
            </DialogTitle>
          </DialogHeader>

          {aiAnalysisLoading && <AiWaiting secs={aiElapsed} />}

          {aiAnalysisError && (
            <div className="py-4">
              <p className="text-sm text-[var(--danger)]">שגיאה: {aiAnalysisError}</p>
            </div>
          )}

          {aiAnalysisResult && (
            <div className="space-y-5 py-2">

              {/* Diagnosis */}
              <div className="rounded-xl border border-[var(--border)] p-4 space-y-1">
                <h4 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  🔍 אבחון מקצועי
                </h4>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{aiAnalysisResult.diagnosis}</p>
                {aiAnalysisResult.scope && (
                  <p className="text-sm text-[var(--text-secondary)]"><span className="font-medium text-[var(--text-primary)]">היקף עבודה:</span> {aiAnalysisResult.scope}</p>
                )}
              </div>

              {/* Risks + Urgency */}
              {(aiAnalysisResult.risks || aiAnalysisResult.urgency_reasoning) && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-4 space-y-1">
                  <h4 className="text-sm font-bold text-red-700">⚠️ סיכונים ודחיפות</h4>
                  {aiAnalysisResult.risks && (
                    <p className="text-sm text-red-800">{aiAnalysisResult.risks}</p>
                  )}
                  {aiAnalysisResult.urgency_reasoning && (
                    <p className="text-xs text-red-600 mt-1">{aiAnalysisResult.urgency_reasoning}</p>
                  )}
                </div>
              )}

              {/* Vendor recommendation */}
              <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[var(--text-primary)]">🔧 המלצת ספק</h4>
                <div className="flex flex-wrap gap-2 items-center">
                  <Badge variant="info">{aiAnalysisResult.recommended_vendor_category}</Badge>
                  {aiAnalysisResult.recommended_vendor_name && (
                    <Badge variant="success">{aiAnalysisResult.recommended_vendor_name}</Badge>
                  )}
                  {aiAnalysisResult.estimated_cost_range && (
                    <Badge variant="warning">עלות משוערת: {aiAnalysisResult.estimated_cost_range}</Badge>
                  )}
                </div>
                {aiAnalysisResult.recommended_vendor_reason && (
                  <p className="text-xs text-[var(--text-secondary)]">{aiAnalysisResult.recommended_vendor_reason}</p>
                )}
              </div>

              {/* Action steps */}
              {aiAnalysisResult.action_steps?.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                  <h4 className="text-sm font-bold text-[var(--text-primary)]">📋 צעדים לביצוע</h4>
                  <ol className="space-y-1 mr-1">
                    {aiAnalysisResult.action_steps.map((step, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm text-[var(--text-secondary)]">
                        <span className="shrink-0 w-5 h-5 rounded-full bg-[var(--primary)] text-white text-xs flex items-center justify-center mt-0.5">
                          {i + 1}
                        </span>
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Vendor message */}
              {aiAnalysisResult.vendor_message && (
                <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[var(--text-primary)]">💬 הודעה לספק</h4>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => copyToClipboard(aiAnalysisResult.vendor_message, 'vendor')}
                    >
                      {copiedField === 'vendor'
                        ? <><CheckCheck className="h-3.5 w-3.5 text-green-600" /> הועתק</>
                        : <><Copy className="h-3.5 w-3.5" /> העתק</>
                      }
                    </Button>
                  </div>
                  <pre className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed bg-[var(--surface-hover)] rounded-lg p-3">
                    {aiAnalysisResult.vendor_message}
                  </pre>
                </div>
              )}

              {/* Committee summary */}
              {aiAnalysisResult.committee_summary && (
                <div className="rounded-xl border border-[var(--border)] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[var(--text-primary)]">📝 סיכום לועד הבית</h4>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => copyToClipboard(aiAnalysisResult.committee_summary, 'committee')}
                    >
                      {copiedField === 'committee'
                        ? <><CheckCheck className="h-3.5 w-3.5 text-green-600" /> הועתק</>
                        : <><Copy className="h-3.5 w-3.5" /> העתק</>
                      }
                    </Button>
                  </div>
                  <pre className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed bg-[var(--surface-hover)] rounded-lg p-3">
                    {aiAnalysisResult.committee_summary}
                  </pre>
                </div>
              )}

            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Template Picker Dialog */}
      <Dialog open={showTemplates} onOpenChange={setShowTemplates}>
        <DialogContent className="w-full max-w-md">
          <DialogHeader>
            <DialogTitle>יצירה מתבנית</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {ISSUE_TEMPLATES.map((tpl) => (
              <Button
                key={tpl.label}
                variant="outline"
                className="h-auto py-3 flex-col items-start text-right"
                onClick={() => openCreateFromTemplate(tpl)}
              >
                <span className="text-sm font-medium">{tpl.label}</span>
                <span className="text-xs text-[var(--text-muted)]">
                  {tpl.category} - {PRIORITY_MAP[tpl.priority]?.label}
                </span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Request Quote Dialog */}
      <Dialog open={!!quoteDialogIssue} onOpenChange={() => setQuoteDialogIssue(null)}>
        <DialogContent className="w-full max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>בקשת הצעת מחיר</DialogTitle>
          </DialogHeader>
          {quoteDialogIssue && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                פנייה: {quoteDialogIssue.title}
              </p>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-[var(--text-secondary)]">בחר ספקים</label>
                {quoteVendors.fallback && (
                  <p className="text-xs text-[var(--warning, #b45309)]">
                    אין ספק שתחום העיסוק שלו מתאים ל„{quoteDialogIssue.category}” — מוצגים כל הספקים.
                  </p>
                )}
                <div className="space-y-2 max-h-48 overflow-y-auto border border-[var(--border)] rounded-lg p-2">
                  {quoteVendors.list.map((v) => (
                    <label key={v.id} className="flex items-start gap-2 text-sm cursor-pointer hover:bg-[var(--surface-hover)] p-1 rounded min-w-0 break-words [overflow-wrap:anywhere]">
                      <input
                        type="checkbox"
                        checked={quoteSelectedVendors.includes(v.name)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setQuoteSelectedVendors((prev) => [...prev, v.name])
                          } else {
                            setQuoteSelectedVendors((prev) => prev.filter((n) => n !== v.name))
                          }
                        }}
                        className="rounded mt-1 shrink-0"
                      />
                      <span className="text-[var(--text-primary)] min-w-0">{v.name}</span>
                      {v.category && <span className="text-xs text-[var(--text-muted)]">({v.category})</span>}
                      {v.membership_status !== 'agreed' && (
                        <span className="text-[10px] text-[var(--text-muted)]">· טרם אישר הצטרפות</span>
                      )}
                    </label>
                  ))}
                  {quoteVendors.list.length === 0 && (
                    <p className="text-xs text-[var(--text-muted)] text-center py-2">אין ספקים במאגר</p>
                  )}
                </div>
              </div>
              <FormTextarea
                label="תיאור לבקשה"
                value={quoteDescription}
                onChange={(e) => setQuoteDescription(e.target.value)}
              />
              <div className="flex flex-wrap gap-2 pt-2">
                <Button onClick={() => handleSendQuoteRequests(true)} disabled={quoteSelectedVendors.length === 0}>
                  <Send className="h-4 w-4" />
                  רשום ושלח ({quoteSelectedVendors.length})
                </Button>
                {/* Recording without contacting anyone is a real workflow — the
                    committee often calls a vendor itself, or asks in person,
                    and only wants the quote tracked. It must be its own button,
                    not "cancel the confirmation". */}
                <Button variant="outline" onClick={() => handleSendQuoteRequests(false)} disabled={quoteSelectedVendors.length === 0}>
                  רשום בלבד
                </Button>
                <Button variant="ghost" onClick={() => setQuoteDialogIssue(null)}>
                  ביטול
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Assign Vendor Dialog */}
      <Dialog open={!!vendorAssignIssue} onOpenChange={() => setVendorAssignIssue(null)}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader>
            <DialogTitle>קבע ספק</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <FormSelect
              label="בחר ספק"
              value={selectedVendorName}
              onChange={(e) => setSelectedVendorName(e.target.value)}
              options={allVendors.map((v) => ({ value: v.name, label: `${v.name} (${v.category || ''})` }))}
              placeholder="בחר ספק"
            />
            <div className="flex gap-3">
              <Button onClick={handleAssignVendor} disabled={!selectedVendorName}>
                קבע
              </Button>
              <Button variant="outline" onClick={() => setVendorAssignIssue(null)}>
                ביטול
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Schedule Dialog */}
      <Dialog open={!!scheduleDialogIssue} onOpenChange={() => setScheduleDialogIssue(null)}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader>
            <DialogTitle>תזמון עבודה</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <FormField
              label="תאריך מתוזמן"
              type="date"
              value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)}
              required
            />
            {scheduleDialogIssue?.handler === 'management' && scheduleDialogIssue?.handler_kind === 'vendor' && scheduleDialogIssue?.vendor_name && (
              <p className="text-[12px] text-[var(--text-secondary)]">
                עם השמירה, הוועד ו{scheduleDialogIssue.vendor_name} יקבלו את המועד בוואטסאפ. לקבוע רק אחרי שתיאמת עם הספק.
              </p>
            )}
            <div className="flex gap-3">
              <Button onClick={handleSchedule} disabled={!scheduleDate}>
                <Calendar className="h-4 w-4" />
                תזמן
              </Button>
              <Button variant="outline" onClick={() => setScheduleDialogIssue(null)}>
                ביטול
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Close without treatment — reason is mandatory */}
      <Dialog open={!!closeNoFixIssue} onOpenChange={(o) => { if (!o) setCloseNoFixIssue(null) }}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader>
            <DialogTitle>סגירה ללא טיפול או כפולה</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">{closeNoFixIssue?.title}</p>
            {duplicateOptions.length > 0 && (
              <FormSelect
                label="כפולה של פנייה פתוחה?"
                value={duplicateOf}
                onChange={(e) => setDuplicateOf(e.target.value)}
                options={[{ value: '', label: 'לא כפולה' }, ...duplicateOptions]}
              />
            )}
            {!duplicateOf && (
              <FormTextarea
                label="סיבת הסגירה (חובה)"
                value={closeReason}
                onChange={(e) => setCloseReason(e.target.value)}
                rows={3}
              />
            )}
            <p className="text-xs text-[var(--text-muted)]">{duplicateOf ? 'הדייר יקבל הודעה שהפניות אוחדו, ועדכון כשהטיפול יסתיים.' : 'הדייר שדיווח יקבל הודעה שהפנייה נסגרה.'}</p>
            <div className="flex gap-3">
              <Button onClick={handleCloseNoFix} disabled={!duplicateOf && !closeReason.trim()}>
                <X className="h-4 w-4" />
                {duplicateOf ? 'איחוד הפניות' : 'סגור ללא טיפול'}
              </Button>
              <Button variant="outline" onClick={() => setCloseNoFixIssue(null)}>
                ביטול
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Transfer to management: urgent or next visit, with the balance and rules in view */}
      <Dialog open={!!transferIssue} onOpenChange={(o) => { if (!o) setTransferIssue(null) }}>
        <DialogContent className="w-full max-w-md">
          <DialogHeader>
            <DialogTitle>ועד1 תטפל</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm font-semibold">{transferIssue?.title}</p>
            {(() => {
              const quotesOff = transferMode === 'quotes' && transferPlan && !transferPlan.includes_auto_quotes
              const hour = Number(transferPlan?.hour_price) || 0
              const what = {
                contractor: { t: `נעביר ל${contractorName}, הספק הקבוע של הבניין`, c: 'ללא חיוב מאיתנו.' },
                next_visit: { t: 'איש האחזקה שלנו יגיע בביקור הבא', c: `שעה מהכרטיסייה (יתרה: ${transferBalance == null ? '…' : transferBalance.balance})${hour ? `, או ₪${hour} לפני מע"מ לשעה` : ''}.` },
                urgent: { t: 'איש האחזקה שלנו יגיע בהקדם', c: `ביקור נפרד, לפחות שעה. שעה מהכרטיסייה${hour ? `, או ₪${hour} לפני מע"מ לשעה` : ''}.` },
                quotes: { t: 'זו עבודה לספק מוסמך: נבקש הצעות מ-3 ספקים', c: 'תקבלו את ההצעה הזולה מספק שיכול לבצע בזמן, לאישורכם. שום דבר לא מוזמן בלי אישור.' },
                admin: { t: 'נעביר לחברת המעליות של הבניין', c: 'לפי ההסכם של הבניין איתה.' },
              }[transferMode]
              if (quotesOff) {
                return (
                  <div className="rounded-lg border border-[var(--border)] p-3 text-[13px] space-y-1">
                    <p className="font-semibold">התקלה דורשת ספק מוסמך</p>
                    <p className="text-[var(--text-secondary)]">בקשת הצעות מספקים כלולה במסלול ליווי. במסלול שלכם פונים לספק בעצמכם — יש ספקים מאושרים מהמאגר במסך הספקים.</p>
                  </div>
                )
              }
              return what ? (
                <div className="rounded-lg border-2 border-[var(--primary)] bg-[var(--surface-hover)] p-3 text-[13px] space-y-1">
                  <p className="font-semibold text-[var(--text-primary)]">מה יקרה: {what.t}</p>
                  <p className="text-[var(--text-secondary)]">{noPunches && ['next_visit', 'urgent'].includes(transferMode) ? 'הכרטיסייה נגמרה, והוועד בחר לעצור עד קניית כרטיסייה. אפשר לקנות כרטיסייה במסך "חשבון ועד1".' : what.c}</p>
                </div>
              ) : null
            })()}
            {/* ועד1 itself can override the rule. */}
            {isAdmin && (
            <div className="space-y-2" role="radiogroup">
              <p className="text-[12px] font-semibold text-[var(--text-muted)]">ועד1 — לשנות את ההחלטה:</p>
              {[
                contractorName && { key: 'contractor', title: `הספק הקבוע: ${contractorName}`, sub: 'ללא חיוב.' },
                { key: 'next_visit', title: 'איש אחזקה — בביקור הבא', sub: `עם שאר הפניות הממתינות, עד ${Number(serviceCfg.settings?.batch_max_days) || 7} ימים.` },
                { key: 'urgent', title: 'איש אחזקה — דחוף', sub: 'ביקור נפרד בהקדם, לפחות שעה.' },
                { key: 'quotes', title: 'הצעות מספקים', sub: '3 ספקים מתאימים; הוועד מקבל את הזולה לאישור.' },
                { key: 'admin', title: 'חברת המעליות / ידני', sub: 'ועד1 מעבירה בעצמה.' },
              ].filter(Boolean).map((o) => {
                return (
                  <label key={o.key} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${transferMode === o.key ? 'border-[var(--primary)]' : 'border-[var(--border)]'}`}>
                    <input type="radio" name="transfer-mode" className="mt-1 accent-[var(--primary)]"
                      checked={transferMode === o.key} onChange={() => setTransferMode(o.key)} />
                    <span><span className="font-semibold text-sm">{o.title}</span>
                      <span className="block text-[12px] text-[var(--text-secondary)]">{o.sub}</span></span>
                  </label>
                )
              })}
            </div>
            )}
            <details className="text-[12px] text-[var(--text-secondary)]">
              <summary className="cursor-pointer font-semibold">איך מחושב החיוב</summary>
              <ul className="mt-2 list-disc pr-4 space-y-1">
                {punchRules(serviceCfg.settings, transferPlan, transferPolicy).map((r) => <li key={r}>{r}</li>)}
              </ul>
            </details>
            <div className="flex flex-wrap gap-2">
              {transferMode === 'quotes' && transferPlan && !transferPlan.includes_auto_quotes && !isAdmin ? (
                <Button onClick={() => { const iss = transferIssue; setTransferIssue(null); handleSelfHandle(iss) }}>
                  <Wrench className="h-4 w-4" />נטפל בעצמנו
                </Button>
              ) : (
                <Button onClick={handleConfirmTransfer} disabled={transferBusy || transferBlocked}>
                  <Check className="h-4 w-4" />{transferBusy ? 'רגע…' : 'אישור — ועד1 תטפל'}
                </Button>
              )}
              <Button variant="outline" onClick={() => setTransferIssue(null)}>ביטול</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Finish and punch (management side) */}
      <Dialog open={!!finishIssue} onOpenChange={(o) => { if (!o) setFinishIssue(null) }}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader>
            <DialogTitle>סיום הטיפול בפנייה</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm font-semibold">{finishIssue?.title}</p>
            {finishWithHours && visitCandidates.length > 0 && (
              <div className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                <p className="text-[13px] font-semibold">טופלו באותו ביקור:</p>
                {visitCandidates.map((o) => (
                  <label key={o.id} className="flex items-center gap-2 cursor-pointer text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={visitIds.includes(o.id)}
                      onChange={(e) => setVisitIds((ids) => e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id))} />
                    <span className="truncate">{o.title}</span>
                    {o.stage === 'queued_for_visit' && <span className="text-[11px] text-[var(--text-muted)] shrink-0">ממתין לביקור</span>}
                  </label>
                ))}
              </div>
            )}
            {/* Who handled it comes from the issue; the fields below follow it. */}
            <div className="space-y-1.5">
              <p className="text-[13px] font-semibold">טופל על ידי</p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { value: 'vendor', label: finishIssue?.vendor_name ? `ספק: ${finishIssue.vendor_name}` : 'ספק חיצוני' },
                  ...(isAdmin ? [{ value: 'handyman', label: 'איש האחזקה של ועד1' }] : []),
                  { value: 'committee', label: 'הוועד בעצמו' },
                ].map((o) => (
                  <button key={o.value} type="button" aria-pressed={finishForm.who === o.value}
                    onClick={() => setFinishForm((f) => ({ ...f, who: o.value }))}
                    className={`rounded-lg border px-3 py-1.5 text-sm ${finishForm.who === o.value ? 'border-[var(--primary)] bg-[var(--primary)] text-white font-semibold' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'}`}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            {finishForm.who !== 'handyman' && (
              <div className="space-y-1">
                <FormField
                  label={finishForm.who === 'vendor' ? 'מחיר סופי לספק, כולל חלקים (לפני מע"מ, לא חובה)' : 'עלות, אם הייתה (לפני מע"מ, לא חובה)'}
                  type="number"
                  value={finishForm.vendorCost}
                  onChange={(e) => setFinishForm((f) => ({ ...f, vendorCost: e.target.value }))}
                />
                {finishForm.who === 'vendor' && finishForm.agreed != null && (
                  <p className="text-[12px] text-[var(--text-muted)]">סוכם בהצעת המחיר: {formatCurrency(finishForm.agreed)}. אם המחיר השתנה בתיאום, מעדכנים כאן.</p>
                )}
              </div>
            )}
            {finishForm.who === 'vendor' && isAdmin && (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] p-2 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--primary)]" checked={!!finishForm.escort}
                  onChange={(e) => setFinishForm((f) => ({ ...f, escort: e.target.checked }))} />
                <span>
                  <span className="block font-medium">איש האחזקה של ועד1 ליווה את הספק</span>
                  <span className="block text-[12px] text-[var(--text-muted)]">שעות הליווי יורדות מהכרטיסייה של הבניין.</span>
                </span>
              </label>
            )}
            {finishWithHours && (
              <>
                <FormField
                  label={finishEscorted ? 'שעות הליווי של איש האחזקה' : visitIds.length ? 'סה״כ שעות בביקור (כל הפניות יחד)' : 'שעות עבודה'}
                  type="number"
                  value={finishForm.hours}
                  onChange={(e) => setFinishForm((f) => ({ ...f, hours: e.target.value }))}
                />
                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={finishForm.offHours}
                    onChange={(e) => setFinishForm((f) => ({ ...f, offHours: e.target.checked }))} />
                  בוצע מחוץ לשעות הפעילות (שעות כפולות)
                </label>
              </>
            )}
            {finishForm.who === 'handyman' && (
            <div className="rounded-lg border border-[var(--border)] p-3 space-y-2">
              <p className="text-[13px] font-semibold">חלקים שאיש האחזקה הביא</p>
              {finishParts.map((l) => (
                <div key={l.key} className="rounded-md bg-[var(--surface-secondary)] p-2 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <input className="flex-1 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[13px]"
                      placeholder="שם החלק" value={l.label} readOnly={l.source === 'catalog'}
                      onChange={(e) => setPart(l.key, { label: e.target.value })} />
                    <button type="button" onClick={() => removePart(l.key)} className="text-[var(--text-muted)] hover:text-[var(--danger)]" aria-label="הסרת חלק"><X className="h-4 w-4" /></button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-[var(--text-muted)]">כמות
                      <input type="number" min="1" dir="ltr" className="mt-0.5 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[13px]"
                        value={l.qty} onChange={(e) => setPart(l.key, { qty: e.target.value })} />
                    </label>
                    <label className="text-[11px] text-[var(--text-muted)]">{l.source === 'catalog' ? 'מחיר ליחידה (מחירון)' : 'עלות לפי קבלה, ליחידה'}
                      <input type="number" min="0" dir="ltr" className="mt-0.5 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[13px]"
                        value={l.unitCost} readOnly={l.source === 'catalog'} onChange={(e) => setPart(l.key, { unitCost: e.target.value })} />
                    </label>
                  </div>
                  {l.source === 'receipt' && (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] text-[var(--text-muted)]">תמונת הקבלה
                        <input type="file" accept="image/*,application/pdf" className="mt-0.5 block w-full text-[12px]"
                          onChange={(e) => uploadFinishFile(e.target.files?.[0], l.key, 'receipts', (url) => setPart(l.key, { receiptUrl: url }))} />
                      </label>
                      {finishUploading === l.key && <p className="text-[11px] text-[var(--text-muted)]">מעלה...</p>}
                      {l.receiptUrl && <a href={l.receiptUrl} target="_blank" rel="noreferrer" className="text-[12px] text-[var(--primary)]">הקבלה הועלתה — לצפייה</a>}
                      {finishWithHours && (
                        <label className="flex items-center gap-2 text-[12px]">
                          <input type="checkbox" className="accent-[var(--primary)]" checked={l.paidByHandyman !== false}
                            onChange={(e) => setPart(l.key, { paidByHandyman: e.target.checked })} />
                          איש האחזקה שילם על החלק (יוחזר לו לפי הקבלה)
                        </label>
                      )}
                    </div>
                  )}
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    לחיוב: ₪{lineTotal(l)}{l.source === 'receipt' && handlingPct ? ` (כולל ${handlingPct}% טיפול)` : ''}
                    {l.source === 'receipt' && partsApprovalThreshold && lineTotal(l) > partsApprovalThreshold ? ` · מעל ₪${partsApprovalThreshold} — דרוש אישור הוועד` : ''}
                  </p>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {partsCatalog.length > 0 && (
                  <select className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[13px]" value=""
                    onChange={(e) => addCatalogPart(e.target.value)}>
                    <option value="">+ פריט מהמלאי</option>
                    {partsCatalog.map((c) => <option key={c.id} value={c.id}>{c.label} · ₪{Number(c.price)}</option>)}
                  </select>
                )}
                <Button type="button" variant="outline" size="sm" onClick={addReceiptPart}><Plus className="h-4 w-4" />חלק לפי קבלה</Button>
              </div>
            </div>
            )}
            <div className="space-y-1">
              <label className="block text-[13px] font-semibold">תמונת סיום (לא חובה)
                <input type="file" accept="image/*" className="mt-1 block w-full text-[12px] font-normal"
                  onChange={(e) => uploadFinishFile(e.target.files?.[0], 'after', 'after', (url) => setFinishForm((f) => ({ ...f, photoUrl: url })))} />
              </label>
              {finishUploading === 'after' && <p className="text-[11px] text-[var(--text-muted)]">מעלה...</p>}
              {finishForm.photoUrl && <a href={finishForm.photoUrl} target="_blank" rel="noreferrer" className="text-[12px] text-[var(--primary)]">התמונה הועלתה — לצפייה</a>}
            </div>
            <FormTextarea
              label="מה נעשה (לא חובה, נשלח לדייר)"
              value={finishForm.note || ''}
              onChange={(e) => setFinishForm((f) => ({ ...f, note: e.target.value }))}
              rows={2}
            />
            <div className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm space-y-1">
              <p className="font-bold">חיוב ועד1: {finishIsFreeRevisit && finishWithHours ? 'ביקור חוזר, ללא חיוב שעות' : finishPunches ? `${finishPunches} שעות` : 'ללא'}
                {visitIds.length > 0 && !finishIsFreeRevisit ? ` על ${visitIds.length + 1} פניות` : ''}</p>
              {finishWithHours && !finishIsFreeRevisit && (
                <p className="text-[12px] text-[var(--text-muted)]">מינימום {Number(serviceCfg.settings?.visit_min_punches) || 1} שעה לביקור · כל שעה שמתחילה נספרת{finishForm.offHours ? ` · פי ${Number(serviceCfg.settings?.off_hours_multiplier) || 2} מחוץ לשעות` : ''}</p>
              )}
              {finishBalance && finishPunches > 0 && (
                <p className="text-[var(--text-secondary)]">
                  מהכרטיסייה: {finishCovered} (יתרה {finishBalance.balance})
                  {finishOverflow > 0 && (finishPolicy === 'bill_hourly'
                    ? ` · ${finishOverflow} שעות לחיוב, ₪${finishOverflow * (Number(finishPlan?.hour_price) || 0)}`
                    : finishPolicy === 'auto_renew' ? ' · תירכש כרטיסייה חדשה אוטומטית' : ` · ${finishOverflow} שעות בחוב, יקוזזו מהכרטיסייה הבאה`)}
                </p>
              )}
              {finishPartsTotal > 0 && <p className="text-[var(--text-secondary)]">חלקים: ₪{Math.round(finishPartsTotal * 100) / 100}</p>}
            </div>
            <div className="flex gap-3">
              <Button onClick={handleFinishWork} disabled={finishBusy || !!finishUploading}>
                <CheckCircle2 className="h-4 w-4" />
                {finishBusy ? 'שומר...' : 'סיום טיפול'}
              </Button>
              <Button variant="outline" onClick={() => setFinishIssue(null)}>
                ביטול
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Final close: the same optional note as every other way of closing. */}
      <Dialog open={!!finalCloseIssue} onOpenChange={() => setFinalCloseIssue(null)}>
        <DialogContent className="w-full max-w-sm">
          <DialogHeader>
            <DialogTitle>סגירת הפנייה</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <FormTextarea
              label="אופן הטיפול או סיבת הסגירה (לא חובה)"
              value={finalCloseNote}
              onChange={(e) => setFinalCloseNote(e.target.value)}
              rows={3}
            />
            <div className="flex gap-3">
              <Button onClick={confirmFinalClose}>
                <X className="h-4 w-4" />
                סגור
              </Button>
              <Button variant="outline" onClick={() => setFinalCloseIssue(null)}>
                ביטול
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>


      {/* Create/Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="w-full max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? 'עריכת פנייה' : 'פנייה חדשה'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormSelect
              label="בניין *"
              value={form.buildingId}
              onChange={setField('buildingId')}
              options={buildingOptions}
              placeholder="בחר בניין"
              error={formErrors.buildingId}
            />
            <FormSelect
              label="דירה"
              value={form.unitId}
              onChange={setField('unitId')}
              options={formUnitOptions}
              placeholder="בחר דירה"
            />
            <FormField
              label="כותרת *"
              value={form.title}
              onChange={setField('title')}
              error={formErrors.title}
            />
            <FormTextarea
              label="תיאור"
              value={form.description}
              onChange={setField('description')}
            />

            {/* Photo — committee can add / replace / delete before requesting a quote */}
            <div className="space-y-2">
              <label className="block text-sm font-medium text-[var(--text-secondary)]">תמונת התקלה</label>
              {form.photo_url && (
                <img src={form.photo_url} alt="תמונת התקלה" className="max-h-44 rounded-lg border border-[var(--border)] object-cover" />
              )}
              <div className="flex flex-wrap gap-2">
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" capture="environment" className="hidden"
                    onChange={(e) => { uploadIssuePhoto(e.target.files?.[0]); e.target.value = '' }} />
                  <span className="inline-flex items-center gap-1 text-sm px-3 py-2 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)]">
                    📷 {form.photo_url ? 'צלם מחדש' : 'צלם תמונה'}
                  </span>
                </label>
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => { uploadIssuePhoto(e.target.files?.[0]); e.target.value = '' }} />
                  <span className="inline-flex items-center gap-1 text-sm px-3 py-2 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)]">
                    🖼️ {form.photo_url ? 'החלף מהגלריה' : 'הוסף מהגלריה'}
                  </span>
                </label>
                {form.photo_url && (
                  <button type="button" onClick={() => setForm((p) => ({ ...p, photo_url: '' }))}
                    className="inline-flex items-center gap-1 text-sm px-3 py-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50">
                    🗑️ מחק תמונה
                  </button>
                )}
              </div>
              {photoUploading && <p className="text-xs text-[var(--text-muted)]">מעלה תמונה...</p>}
            </div>

            <FormSelect
              label="קטגוריה"
              value={form.category}
              onChange={setField('category')}
              options={CATEGORY_OPTIONS}
              placeholder="בחר קטגוריה"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormSelect
                label="עדיפות *"
                value={form.priority}
                onChange={setField('priority')}
                options={PRIORITY_OPTIONS}
                error={formErrors.priority}
              />
              {editingId && <FormSelect
                label="סטטוס"
                value={bucketOf(form.status)}
                onChange={(e) => {
                  const bucket = e?.target?.value ?? e
                  setForm((p) => (
                    // Picking the bucket the issue is already in must change
                    // nothing. The selector shows a bucket but stores one
                    // representative fine status, so re-selecting "בטיפול" on a
                    // scheduled issue used to rewrite it to in_progress and
                    // quietly lose the scheduled date.
                    bucketOf(p.status) === bucket
                      ? p
                      : { ...p, status: BUCKET_TO_STATUS[bucket] || 'reported' }
                  ))
                }}
                options={STATUS_OPTIONS}
              />}
            </div>
            {editingId && (<>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="תאריך דיווח"
                type="date"
                value={form.reportedAt}
                onChange={setField('reportedAt')}
              />
              <FormField
                label="תאריך מתוזמן"
                type="date"
                value={form.scheduledDate}
                onChange={setField('scheduledDate')}
              />
            </div>
            <FormField
              label="תאריך פתרון"
              type="date"
              value={form.resolvedAt}
              onChange={setField('resolvedAt')}
            />
            </>)}
            {emergencyVendor && emergencyVendor.phone && (
              <a href={`tel:${emergencyVendor.phone}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 hover:bg-red-100 transition-colors">
                <span className="flex items-center gap-2 text-sm font-bold text-red-700">
                  🚨 הזעקת חירום — {emergencyVendor.name}
                </span>
                <span className="text-xs text-red-600">{emergencyVendor.phone} ›</span>
              </a>
            )}
            {isAdmin && editingId && suggestedVendors.length > 0 && (
              <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-3">
                <p className="text-xs font-semibold text-blue-700 mb-2">ספקים מומלצים לפנייה זו</p>
                <div className="space-y-1.5">
                  {suggestedVendors.map(({ vendor, reasons, warnings }) => (
                    <button
                      key={vendor.id} type="button"
                      onClick={() => setField('vendor_name')(vendor.name)}
                      className={`w-full text-right flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${form.vendor_name === vendor.name ? 'bg-blue-600 text-white' : 'bg-white hover:bg-blue-100 text-slate-700 border border-slate-200'}`}
                    >
                      <span className="font-medium truncate">{vendor.name}</span>
                      <span className={`text-[10px] truncate ${form.vendor_name === vendor.name ? 'text-blue-100' : 'text-slate-400'}`}>
                        {reasons.join(' · ')}{warnings.length ? ` · ⚠ ${warnings.join(', ')}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {editingId && (<>
            <FormSelect
              label="חבר ועד מלווה (אחראי לסגירה)"
              value={form.assigned_to}
              onChange={setField('assigned_to')}
              options={memberOptions}
              placeholder="שייך חבר ועד מלווה"
            />
            {isAdmin && <FormSelect
              label="ספק"
              value={form.vendor_name}
              onChange={setField('vendor_name')}
              options={vendorOptions}
              placeholder="בחר ספק"
            />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="עלות משוערת"
                type="number"
                value={form.estimatedCost}
                onChange={setField('estimatedCost')}
              />
              <FormField
                label="עלות בפועל"
                type="number"
                value={form.cost}
                onChange={setField('cost')}
              />
            </div>
            </>)}
            <div className="flex gap-3 pt-2">
              <Button type="submit" disabled={isSaving}>{isSaving ? 'שומר...' : editingId ? 'שמור שינויים' : 'צור פנייה'}</Button>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                ביטול
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default Issues
