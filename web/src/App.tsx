import { useEffect } from 'react'
import { Route, Routes } from 'react-router-dom'
import { TopPanel } from './components/TopPanel'
import { RightPanel } from './components/RightPanel'
import { AddAccountModal } from './components/AddAccountModal'
import { AuthModal } from './components/AuthModal'
// StatusStrip footer removed — its scheduler/cache health moved into the top
// command bar (TopStatus).
import { ConsentGate } from './components/ConsentGate'
import { LegalModal } from './components/LegalModal'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ApiHealthBanner } from './components/ApiHealthBanner'
import { DeactivatedBanner } from './components/DeactivatedBanner'
import { Home } from './pages/Home'
import { Discovery } from './pages/Discovery'
import { Engage } from './pages/Engage'
import { Login } from './pages/Login'
import { Profile } from './pages/Profile'
import { Notifications } from './pages/Notifications'
import { FeedView } from './pages/FeedView'
import { ThreadView } from './pages/ThreadView'
import { Calendar } from './pages/Calendar'
import { Schedule } from './pages/Schedule'
import {
  RemoteAdvancedPage,
  ensureAdvancedInit,
} from './advanced/RemoteAdvanced'
import { TabsSearch } from './pages/TabsSearch'
import { FailureLog } from './pages/FailureLog'
import { Settings } from './pages/Settings'
import { startScheduler } from './scheduler/runner'
import { hydrateAllAccounts } from './api/hydrateAccounts'
import { useAuth } from './store/auth'
import { useGallerySync } from './store/gallerySync'
import { useIsMobile } from './hooks/useIsMobile'
import { MobileShell } from './components/mobile/MobileShell'

export default function App() {
  // Start scheduler + hydrate every account's profile on boot so the
  // acting-as swatches show real avatars instead of gradient blocks.
  useEffect(() => {
    const stop = startScheduler()
    // Load the advanced module (if configured) so it can register its
    // scheduler tick — auto-follow + AI campaigns live entirely there.
    ensureAdvancedInit((to) => {
      window.history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    void hydrateAllAccounts()
    void useAuth.getState().init()
    return () => {
      stop()
    }
  }, [])

  // Seed the gallery registry from notifications + activity (replaces the
  // old manual "watching" flow).
  useGallerySync()

  const isMobile = useIsMobile()

  // Shared routed content — rendered inside either the desktop shell or the
  // portrait MobileShell. Same pages, same data; only the chrome differs.
  const routes = (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/discovery" element={<Discovery />} />
        <Route path="/engage" element={<Engage />} />
        <Route path="/login" element={<Login />} />
        <Route path="/profile/:handle" element={<Profile />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/post/:handle/:rkey" element={<ThreadView />} />
        <Route path="/feed/:encoded" element={<FeedView />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/schedule" element={<Schedule />} />
        <Route path="/auto-follow" element={<RemoteAdvancedPage view="auto-follow" />} />
        <Route path="/ai-campaigns" element={<RemoteAdvancedPage view="ai-campaigns" />} />
        <Route path="/tabs-search" element={<TabsSearch />} />
        <Route path="/failure-log" element={<FailureLog />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/admin" element={<RemoteAdvancedPage view="admin" />} />
        {/* Legal/FAQ docs render the app behind a LegalModal popup. */}
        <Route path="/tos" element={<Home />} />
        <Route path="/terms" element={<Home />} />
        <Route path="/privacy" element={<Home />} />
        <Route path="/faq" element={<Home />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </ErrorBoundary>
  )

  return (
    <>
      {isMobile ? (
        <MobileShell>{routes}</MobileShell>
      ) : (
        <div className="flex h-screen w-screen flex-col overflow-hidden">
          <TopPanel />
          <DeactivatedBanner />
          <ApiHealthBanner />
          <div className="flex min-h-0 flex-1">
            <div className="surface-app min-h-0 min-w-0 flex-1 overflow-y-auto">
              {routes}
            </div>
            <RightPanel />
          </div>
        </div>
      )}
      <AddAccountModal />
      <AuthModal />
      <ConsentGate />
      <LegalModal />
    </>
  )
}
