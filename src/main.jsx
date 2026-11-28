import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom'
import { parseJoinCode, saveJoinCode } from '@/lib/joinLink'
import * as Sentry from '@sentry/react'
import { initTheme } from '@/lib/theme'
import { initTextSize } from '@/lib/textSize'
import { capturePollFromUrl } from '@/lib/polls'
import { installGlobalErrorLog } from '@/lib/errorLog'
import { startVersionWatch } from '@/lib/appVersion'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'

capturePollFromUrl()

// Apply the saved theme before anything renders (no flash of wrong theme).
initTheme()
// Same for the chosen text size — a resident who needs 1.3x should never see
// the small version first.
initTextSize()

// Error monitoring — inert until VITE_SENTRY_DSN is set (add it in Vercel env).
if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1,
  })
}

// Crashes and failed loads go to public.client_errors (see lib/errorLog.js).
installGlobalErrorLog()
// Notice a new deploy in the background so moving between screens never hits
// a chunk that no longer exists (see lib/appVersion.js).
startVersionWatch()
// No vite:preloadError handler here: preventDefault() there makes the failed
// import() resolve to undefined, and React.lazy then crashes on `.default`
// before the reload lands. The rejected import reaches ErrorBoundary, which
// shows "מעדכן לגרסה חדשה" and reloads.

import { AuthProvider } from '@/hooks/useAuth'
import { ConfirmProvider } from '@/components/ui/confirm'
import { BuildingProvider } from '@/hooks/useStore'
import { AuthGuard } from '@/components/layout/AuthGuard'
import { Layout } from '@/components/layout/Layout'
import Login from '@/pages/Login'
import NotFound from '@/pages/NotFound'

// Lazy-load all page components for code splitting
const Dashboard        = lazy(() => import('@/pages/Dashboard'))
const Messaging        = lazy(() => import('@/pages/Messaging'))
const Buildings        = lazy(() => import('@/pages/Buildings'))
const Units            = lazy(() => import('@/pages/Units'))
const Residents        = lazy(() => import('@/pages/Residents'))
const Payments         = lazy(() => import('@/pages/Payments'))
const Expenses         = lazy(() => import('@/pages/Expenses'))
const VendorRules      = lazy(() => import('@/pages/VendorRules'))
const Issues           = lazy(() => import('@/pages/Issues'))
const Vendors          = lazy(() => import('@/pages/Vendors'))
const Supervisors      = lazy(() => import('@/pages/Supervisors'))
const Billing          = lazy(() => import('@/pages/Billing'))
const Compliance       = lazy(() => import('@/pages/Compliance'))
const RecurringTasks   = lazy(() => import('@/pages/RecurringTasks'))
const BuildingAgent    = lazy(() => import('@/pages/BuildingAgent'))
const BuildingAssets   = lazy(() => import('@/pages/BuildingAssets'))
const Announcements    = lazy(() => import('@/pages/Announcements'))
const Documents        = lazy(() => import('@/pages/Documents'))
const Reports          = lazy(() => import('@/pages/Reports'))
const SmartAgents      = lazy(() => import('@/pages/SmartAgents'))
const VendorFinder     = lazy(() => import('@/pages/VendorFinder'))
const AdminSettings    = lazy(() => import('@/pages/AdminSettings'))
const WorkOrders       = lazy(() => import('@/pages/WorkOrders'))
const BankSettings     = lazy(() => import('@/pages/BankSettings'))
const BankTransactions = lazy(() => import('@/pages/BankTransactions'))
const BankIncome       = lazy(() => import('@/pages/BankIncome'))
const Balance          = lazy(() => import('@/pages/Balance'))
const ExpenseAnalysis  = lazy(() => import('@/pages/ExpenseAnalysis'))
const CollectionCases  = lazy(() => import('@/pages/CollectionCases'))
const RoomBooking      = lazy(() => import('@/pages/RoomBooking'))
const IssueRouting     = lazy(() => import('@/pages/IssueRouting'))
const ServicePlans     = lazy(() => import('@/pages/ServicePlans'))
const Charges          = lazy(() => import('@/pages/Charges'))
const Polls            = lazy(() => import('@/pages/Polls'))
const IssueBrief       = lazy(() => import('@/pages/IssueBrief'))
const StatementView    = lazy(() => import('@/pages/StatementView'))

// Shared page loading fallback
function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[400px]">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--primary)] border-t-transparent" />
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>טוען...</p>
      </div>
    </div>
  )
}

import './index.css'

// A building's own link. Remembers which building, then goes through the
// ordinary entrance: sign-in if needed, and from there to the apartment list.
function JoinLink() {
  const { code } = useParams()
  saveJoinCode(parseJoinCode(code))
  return <Navigate to="/" replace />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary full>
    <BrowserRouter>
      <AuthProvider>
        <ConfirmProvider>
        <Routes>
          {/* Public route */}
          <Route path="/login" element={<Login />} />
          <Route path="/b/:code" element={<JoinLink />} />
          <Route path="/brief/:token" element={<Suspense fallback={<PageLoader />}><IssueBrief /></Suspense>} />
          <Route path="/statement/:token" element={<Suspense fallback={<PageLoader />}><StatementView /></Suspense>} />

          {/* Protected routes */}
          <Route element={<AuthGuard />}>
            <Route element={<BuildingProvider><Layout /></BuildingProvider>}>
              <Route index element={<Suspense fallback={<PageLoader />}><Dashboard /></Suspense>} />
              <Route path="buildings" element={<Suspense fallback={<PageLoader />}><Buildings /></Suspense>} />
              <Route path="units" element={<Suspense fallback={<PageLoader />}><Units /></Suspense>} />
              <Route path="residents" element={<Suspense fallback={<PageLoader />}><Residents /></Suspense>} />
              <Route path="payments" element={<Suspense fallback={<PageLoader />}><Payments /></Suspense>} />
              <Route path="expenses" element={<Suspense fallback={<PageLoader />}><Expenses /></Suspense>} />
              <Route path="vendor-rules" element={<Suspense fallback={<PageLoader />}><VendorRules /></Suspense>} />
              <Route path="issues" element={<Suspense fallback={<PageLoader />}><Issues /></Suspense>} />
              <Route path="issue-routing" element={<Suspense fallback={<PageLoader />}><IssueRouting /></Suspense>} />
              <Route path="service-plans" element={<Suspense fallback={<PageLoader />}><ServicePlans /></Suspense>} />
              <Route path="charges" element={<Suspense fallback={<PageLoader />}><Charges /></Suspense>} />
              <Route path="polls" element={<Suspense fallback={<PageLoader />}><Polls /></Suspense>} />
              <Route path="vendors" element={<Suspense fallback={<PageLoader />}><Vendors /></Suspense>} />
              <Route path="supervisors" element={<Suspense fallback={<PageLoader />}><Supervisors /></Suspense>} />
              <Route path="billing" element={<Suspense fallback={<PageLoader />}><Billing /></Suspense>} />
              <Route path="compliance" element={<Suspense fallback={<PageLoader />}><Compliance /></Suspense>} />
              <Route path="recurring-tasks" element={<Suspense fallback={<PageLoader />}><RecurringTasks /></Suspense>} />
              <Route path="building-assets" element={<Suspense fallback={<PageLoader />}><BuildingAssets /></Suspense>} />
              <Route path="messaging" element={<Suspense fallback={<PageLoader />}><Messaging /></Suspense>} />
              <Route path="announcements" element={<Suspense fallback={<PageLoader />}><Announcements /></Suspense>} />
              <Route path="documents" element={<Suspense fallback={<PageLoader />}><Documents /></Suspense>} />
              <Route path="reports" element={<Suspense fallback={<PageLoader />}><Reports /></Suspense>} />
              <Route path="vendor-finder" element={<Suspense fallback={<PageLoader />}><VendorFinder /></Suspense>} />
              <Route path="smart-agents" element={<Suspense fallback={<PageLoader />}><SmartAgents /></Suspense>} />
              <Route path="building-agent" element={<Suspense fallback={<PageLoader />}><BuildingAgent /></Suspense>} />
              <Route path="work-orders" element={<Suspense fallback={<PageLoader />}><WorkOrders /></Suspense>} />
              <Route path="bank-settings" element={<Suspense fallback={<PageLoader />}><BankSettings /></Suspense>} />
              <Route path="bank-transactions" element={<Suspense fallback={<PageLoader />}><BankTransactions /></Suspense>} />
              <Route path="income" element={<Suspense fallback={<PageLoader />}><BankIncome /></Suspense>} />
              <Route path="balance" element={<Suspense fallback={<PageLoader />}><Balance /></Suspense>} />
              <Route path="expense-analysis" element={<Suspense fallback={<PageLoader />}><ExpenseAnalysis /></Suspense>} />
              <Route path="collection-cases" element={<Suspense fallback={<PageLoader />}><CollectionCases /></Suspense>} />
              <Route path="room-booking" element={<Suspense fallback={<PageLoader />}><RoomBooking /></Suspense>} />
              <Route path="admin" element={<Suspense fallback={<PageLoader />}><AdminSettings /></Suspense>} />
            </Route>
          </Route>

          {/* 404 catch-all */}
          <Route path="*" element={<NotFound />} />
        </Routes>
        </ConfirmProvider>
      </AuthProvider>
    </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
