import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { api } from '../api/client'
import { useUI, type HomeTab, type PanelBody } from '../store/ui'
import { useAccounts } from '../store/accounts'
import { useTabs } from '../store/tabs'
import { useActivityState } from '../store/activityState'
import { useAuth } from '../store/auth'
import { useGalleryPrefs } from '../store/galleryPrefs'
import { buildCacheExport } from '../api/cacheExport'
import {
  countRecentFailures,
  listAllProfiles,
  type CachedProfileRow,
} from '../cache/db'
import { ActivityFeed } from './ActivityFeed'
import { PinnedFeeds } from './PinnedFeeds'
import { RemoteAdvanced } from '../advanced/RemoteAdvanced'
import { HelmMark, Wordmark } from './Brand'
import { SearchIcon, BellIcon, WarningIcon, GithubIcon } from './Icons'
import { UnlockGate } from './UnlockGate'
import { TopStatus } from './TopStatus'
import pkg from '../../package.json'

// Command-bar destinations. follows / blocks live under a profile (the
// /profile/:handle page has them); saved is redundant — both off the bar.
const GO_TABS: { key: HomeTab; label: string }[] = [
  { key: 'ai', label: 'AI feed' },
  { key: 'feed', label: 'feed' },
  { key: 'activity', label: 'gallery' },
  { key: 'discovery', label: 'discovery' },
  { key: 'profile', label: 'profile' },
]

// Row B "tools" — swap a widget into the contextual body (Row C).
// Bar keeps only accounts + activity. 'pinned' moved under the feed view's
// "sources"; AI + affinity moved into the ⚙ settings panel as collapsible
// sections.
const TOOL_TABS: { key: PanelBody; label: string }[] = [
  { key: 'accounts', label: 'accounts' },
  { key: 'automation', label: 'advanced' },
  { key: 'activity', label: 'activity' },
]

// Secondary routes that used to live on the AccountRail nav.
const ROUTES: { to: string; label: string }[] = [
  { to: '/calendar', label: 'calendar' },
  { to: '/schedule', label: 'schedule' },
  { to: '/engage', label: 'engage' },
  { to: '/tabs-search', label: 'search tabs' },
  { to: '/failure-log', label: 'failure log' },
  { to: '/settings', label: 'settings' },
  { to: '/login', label: '＋ add account' },
]

const SWATCH = [
  '#2f6df0',
  '#e0533d',
  '#22a06b',
  '#b455e0',
  '#e0a13d',
  '#38bdf8',
]

interface ActorHit {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

// Active destination = blue-grey selection block + cyan font/edge (cyan
// is reserved for text/brand, never the fill — README §2 / §9.4).
const ACTIVE_TAB = 'block-active font-semibold'
const IDLE_TAB = 'text-ink-200 hover:bg-white/5'

/**
 * The single contextual top panel — replaces the old AccountRail (left),
 * RightPanel (right), ExploreBar, and TopBar. Three rows:
 *   A: helm · unified search · acting-as accounts · alerts · gear · fullscreen
 *   B: destination tabs (go: feed/gallery/… · tools: activity/pinned/AI/affinity)
 *   C: contextual body that swaps — profiles (helm), settings (gear), or a tool
 * The feed never moves; only Row C swaps.
 */
export function TopPanel() {
  const navigate = useNavigate()
  const loc = useLocation()
  const homeTab = useUI((s) => s.homeTab)
  const setHomeTab = useUI((s) => s.setHomeTab)
  const contentCollapsed = useUI((s) => s.contentCollapsed)
  const setContentCollapsed = useUI((s) => s.setContentCollapsed)
  const toggleContentCollapsed = useUI((s) => s.toggleContentCollapsed)
  const panel = useUI((s) => s.panel)
  const setPanel = useUI((s) => s.setPanel)
  const togglePanel = useUI((s) => s.togglePanel)
  const setAddAccountOpen = useUI((s) => s.setAddAccountOpen)
  const activityUnseen = useUI((s) => s.activityUnseen)

  const accounts = useAccounts((s) => s.accounts)
  const activeId = useAccounts((s) => s.activeId)
  const setActive = useAccounts((s) => s.setActive)
  const activeAcc = accounts.find((a) => a.id === activeId)

  const tabs = useTabs((s) => s.tabs)
  // Explicit search pick re-adds (and un-dismisses) — the way to bring a
  // removed user back into the gallery + activity.
  const addTab = useTabs((s) => s.open)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const toggleActivityTab = useActivityState((s) => s.toggleTab)
  const selectAllTabs = useActivityState((s) => s.selectAllTabs)
  const isIncluded = (handle: string) =>
    !excludedTabs.includes(handle.toLowerCase())

  const blurAdult = useUI((s) => s.blurAdult)
  const toggleBlurAdult = useUI((s) => s.toggleBlurAdult)

  // ── account search (handle typeahead → opens the profile) ──
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ActorHit[]>([])
  const [searching, setSearching] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!q.trim()) {
      setHits([])
      return
    }
    debounceRef.current = setTimeout(() => {
      setSearching(true)
      // Public read — hit the AppView directly so an expired/flagged
      // active session can't empty the dropdown.
      void api
        .appView<{ actors?: ActorHit[] }>({
          path: `app.bsky.actor.searchActorsTypeahead?q=${encodeURIComponent(
            q.trim().replace(/^@+/, ''),
          )}&limit=8`,
        })
        .then((r) => setHits(r.actors ?? []))
        .catch(() => setHits([]))
        .finally(() => setSearching(false))
    }, 200)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [q])

  function pickActor(a: ActorHit) {
    // Explicit pick = bring them into the gallery (and un-dismiss if they'd
    // been removed). Cache is untouched, so prior posts show immediately.
    addTab({
      handle: a.handle,
      did: a.did,
      displayName: a.displayName ?? null,
      avatar: a.avatar ?? null,
    })
    setQ('')
    setHits([])
    navigate(`/profile/${encodeURIComponent(a.handle)}`)
  }

  function onSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!q.trim()) return
    if (hits[0]) pickActor(hits[0])
  }

  // ── notifications unread badge ──
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!activeAcc) {
      setUnread(0)
      return
    }
    let mounted = true
    const tick = async () => {
      try {
        const r = await api.xrpc<{ count?: number }>({
          accountId: activeAcc.id,
          method: 'GET',
          path: 'app.bsky.notification.getUnreadCount',
        })
        if (mounted) setUnread(r.count ?? 0)
      } catch {
        /* ignore — bell just stays at last value */
      }
    }
    void tick()
    const id = setInterval(tick, 60_000)
    return () => {
      mounted = false
      clearInterval(id)
    }
  }, [activeAcc?.id])

  // ── failures (last 5 min) ──
  const [failures, setFailures] = useState(0)
  useEffect(() => {
    let mounted = true
    const tick = async () => {
      try {
        const n = await countRecentFailures(Date.now() - 5 * 60_000)
        if (mounted) setFailures(n)
      } catch {
        /* ignore */
      }
    }
    void tick()
    const id = setInterval(tick, 10_000)
    return () => {
      mounted = false
      clearInterval(id)
    }
  }, [])

  // (cache export now lives in SettingsBody — the ⚙ "data & logs" section.)

  // ── fullscreen ──
  const [isFs, setIsFs] = useState(false)
  useEffect(() => {
    const onChange = () => setIsFs(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.()
  }

  function goTab(key: HomeTab) {
    // Second click on the already-active destination collapses (hides)
    // its view; click again (or pick another tab) to reopen.
    if (loc.pathname === '/' && panel === 'content' && homeTab === key) {
      toggleContentCollapsed()
      return
    }
    setContentCollapsed(false)
    setHomeTab(key)
    setPanel('content')
    if (loc.pathname !== '/') navigate('/')
  }

  const onHome = loc.pathname === '/'

  return (
    <div className="surface-bar relative z-30 shrink-0">
      {/* ── one command bar (Shell B): helm · view tabs · compose/ops ·
            search · tools · account · gear · fullscreen ── */}
      <div className="flex h-11 items-stretch">
        {/* helm + wordmark — opens the consolidated accounts hub */}
        <button
          type="button"
          onClick={() => togglePanel('accounts')}
          className="flex shrink-0 items-center gap-1.5 px-3"
          style={{ background: panel === 'accounts' ? '#16294d' : '#102341' }}
          title="accounts · automation · groups · settings"
        >
          <HelmMark size={20} className="shrink-0" />
          <Wordmark className="text-sm" />
          <span className="text-[10px] text-ink-400">
            {panel === 'accounts' ? '▾' : '▸'}
          </span>
        </button>

        {/* public source repo — overlaid right after the wordmark, same
            slab colour so it reads as part of the lockup. */}
        <a
          href="https://github.com/sdn3rd/BlueHelm"
          target="_blank"
          rel="noopener noreferrer"
          title="BlueHelm source on GitHub"
          className="flex shrink-0 items-center px-2 text-ink-400 transition hover:text-white"
          style={{ background: panel === 'accounts' ? '#16294d' : '#102341' }}
        >
          <GithubIcon size={16} />
        </a>

        {/* search (fills) */}
        <form
          onSubmit={onSearchSubmit}
          className="relative flex min-w-[140px] flex-1 items-center gap-2 px-3"
          style={{ background: '#0a1426' }}
        >
          <SearchIcon size={14} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="search handles, tabs…"
            className="h-full min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-ink-500"
          />
          {hits.length > 0 || searching ? (
            <div className="absolute inset-x-0 top-full z-40 max-h-72 overflow-y-auto border border-white/10 bg-ink-900/95 p-1 shadow-xl">
              {searching && hits.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-ink-400">searching…</div>
              ) : null}
              {hits.map((r) => (
                <button
                  type="button"
                  key={r.did}
                  onClick={() => pickActor(r)}
                  className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-white/10"
                >
                  {r.avatar ? (
                    <img
                      src={r.avatar}
                      alt=""
                      className="h-6 w-6 object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="h-6 w-6 bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    <span className="text-white">
                      {r.displayName ?? '@' + r.handle}
                    </span>
                    <span className="block truncate text-[10px] text-ink-400">
                      @{r.handle}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </form>

        {/* destination (view) tabs — pushed to the right; scrolls internally
            so the bar itself doesn't clip the search / ops dropdowns. */}
        <div
          className="no-scrollbar flex min-w-0 items-stretch overflow-x-auto"
          style={{ background: '#0c1730' }}
        >
          {GO_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => goTab(t.key)}
              className={clsx(
                'flex items-center whitespace-nowrap px-2.5 text-[12px]',
                onHome && panel === 'content' && homeTab === t.key
                  ? ACTIVE_TAB
                  : IDLE_TAB,
              )}
              title={
                onHome && panel === 'content' && homeTab === t.key
                  ? contentCollapsed
                    ? `show ${t.label} controls`
                    : `hide ${t.label} controls`
                  : t.label
              }
            >
              {t.label}
            </button>
          ))}
          {/* scheduler is just another destination — same tab styling —
              that routes to the calendar with a compose window over it. */}
          <button
            type="button"
            onClick={() => navigate('/calendar?compose=1')}
            className={clsx(
              'flex items-center whitespace-nowrap px-2.5 text-[12px]',
              loc.pathname === '/calendar' ? ACTIVE_TAB : IDLE_TAB,
            )}
            title="scheduler — opens the calendar with a compose window; cancel to pick a different day"
          >
            scheduler
          </button>
        </div>

        {/* tools */}
        <div className="flex shrink-0 items-stretch">
          {TOOL_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => togglePanel(t.key)}
              className={clsx(
                'relative flex items-center whitespace-nowrap px-2 text-[11px]',
                panel === t.key ? ACTIVE_TAB : IDLE_TAB,
              )}
            >
              {t.label}
              {t.key === 'activity' && activityUnseen > 0 ? (
                <span className="ml-1 bg-rose-500 px-1 text-[8px] font-bold text-white">
                  {activityUnseen > 9 ? '9+' : activityUnseen}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {/* scheduler + cache health (was the bottom status strip) */}
        <TopStatus />

        {/* alerts — notifications + new gallery activity, unified */}
        {(() => {
          const alerts = unread + activityUnseen
          return (
            <button
              type="button"
              onClick={() => navigate('/notifications')}
              className="relative grid w-9 shrink-0 place-items-center text-base text-ink-200 hover:bg-white/5"
              title={
                alerts > 0
                  ? `${unread} notification${unread === 1 ? '' : 's'} · ${activityUnseen} new in gallery`
                  : 'alerts'
              }
            >
              <BellIcon size={17} />
              {alerts > 0 ? (
                <span className="absolute right-0.5 top-0.5 bg-rose-500 px-1 text-[8px] font-bold leading-tight text-white">
                  {alerts > 99 ? '99+' : alerts}
                </span>
              ) : null}
            </button>
          )
        })()}

        {/* failures */}
        {failures > 0 ? (
          <Link
            to="/failure-log"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap px-2 text-[11px] font-bold text-rose-100 hover:bg-rose-500/15"
            title="failures in the last 5 minutes"
          >
            <WarningIcon size={13} /> {failures}
          </Link>
        ) : null}

        {/* acting-as account swatches + handle */}
        <div className="flex shrink-0 items-center gap-1.5 border-l border-white/5 px-2">
          {accounts.map((a, i) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setActive(a.id)}
              title={`@${a.handle}${a.id === activeId ? ' (active)' : ''}`}
              className="grid h-[20px] w-[20px] place-items-center overflow-hidden rounded-full text-[9px] font-bold text-white"
              style={{
                background: SWATCH[i % SWATCH.length],
                outline: a.id === activeId ? '2px solid #cbd5e1' : 'none',
                opacity: a.id === activeId ? 1 : 0.5,
              }}
            >
              {a.avatar ? (
                <img
                  src={a.avatar}
                  alt=""
                  className="h-full w-full rounded-full object-cover"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none'
                  }}
                />
              ) : (
                a.handle.slice(0, 1).toUpperCase()
              )}
            </button>
          ))}
          {activeAcc ? (
            <span className="ml-1 hidden text-[11px] font-semibold text-white md:inline">
              @{activeAcc.handle}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setAddAccountOpen(true)}
              className="ml-1 text-[11px] text-ink-200 hover:text-white"
            >
              ＋ add account
            </button>
          )}
        </div>

        {/* gear · fullscreen */}
        <button
          type="button"
          onClick={() => togglePanel('settings')}
          className={clsx(
            'grid w-9 shrink-0 place-items-center text-base',
            panel === 'settings' ? ACTIVE_TAB : 'text-ink-200 hover:bg-white/5',
          )}
          title="settings"
        >
          ⚙
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="grid w-9 shrink-0 place-items-center text-ink-200 hover:bg-white/5"
          title="fullscreen"
        >
          {isFs ? '⤡' : '⤢'}
        </button>
      </div>

      {/* Contextual bodies (helm/profiles · gear/settings · tools) now live
          in the collapsible RightPanel on the right edge — see RightPanel.tsx.
          The scheduler button routes to /calendar (compose floats over the
          grid) so cancelling drops the operator into day-picking. */}
    </div>
  )
}

export function AccountsBody({
  accounts,
  activeId,
  setActive,
  tabs,
  isIncluded,
  toggleActivityTab,
  selectAllTabs,
  excludedCount,
  closeTab,
  navigate,
}: {
  accounts: { id: string; handle: string; avatar: string | null }[]
  activeId: string | null
  setActive: (id: string) => void
  tabs: { handle: string; avatar?: string | null }[]
  isIncluded: (h: string) => boolean
  toggleActivityTab: (h: string) => void
  selectAllTabs: () => void
  excludedCount: number
  closeTab: (h: string) => void
  navigate: (to: string) => void
}) {
  const activeHandle = accounts.find((a) => a.id === activeId)?.handle
  const setPanel = useUI((s) => s.setPanel)
  const blurAdult = useUI((s) => s.blurAdult)
  const toggleBlurAdult = useUI((s) => s.toggleBlurAdult)

  return (
    <div className="flex flex-col gap-2 border-t border-white/5 bg-[#080e1e] p-3">
      <div className="text-[11px] font-bold text-white">Accounts</div>

      <AuthStatus />

      {/* signed-in accounts — click to act as */}
      <OpsSection
        title="your accounts"
        hint={`${accounts.length} signed in`}
        defaultOpen
      >
        <div className="flex flex-col gap-2 bg-[#070d1c] p-2">
          <div className="flex flex-wrap gap-1">
            {accounts.length === 0 ? (
              <span className="text-xs text-ink-400">none — add one →</span>
            ) : (
              accounts.map((a, i) => {
                const active = a.id === activeId
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setActive(a.id)}
                    className={clsx(
                      'flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]',
                      active
                        ? 'border-[#41526e] bg-[#41526e] text-white'
                        : 'border-white/10 bg-white/5 text-ink-200 hover:bg-white/10',
                    )}
                  >
                    <span
                      className="h-3 w-3 overflow-hidden rounded-sm"
                      style={{ background: SWATCH[i % SWATCH.length] }}
                    >
                      {a.avatar ? (
                        <img
                          src={a.avatar}
                          alt=""
                          className="h-full w-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : null}
                    </span>
                    @{a.handle}
                    {active ? <span className="text-sky-300">◉</span> : null}
                  </button>
                )
              })
            )}
          </div>
          <button
            type="button"
            onClick={() => useUI.getState().setAddAccountOpen(true)}
            className="self-start text-[11px] text-ink-200 hover:text-white"
          >
            ＋ add account
          </button>
        </div>
      </OpsSection>

      {/* automation lives in its own panel now (the "automation" tab). */}

      {/* The gallery (people from notifications + activity) is managed in
          the Users destination now — follow or ✕ dismiss per tile. The old
          manual "watched profiles" list is gone. */}

      {/* every account we've cached */}
      <OpsSection title="cached accounts">
        <div className="bg-[#070d1c] p-2">
          <CachedAccountsList />
        </div>
      </OpsSection>

      {/* settings live under accounts too */}
      <OpsSection title="settings" hint="display · all settings">
        <div className="flex items-center gap-2 bg-[#070d1c] px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-ink-100">blur 18+ tiles</div>
            <div className="text-[9px] text-ink-400">
              adult media blurred until hovered
            </div>
          </div>
          <button
            type="button"
            onClick={toggleBlurAdult}
            className={clsx(
              'px-2 py-0.5 text-[10px] font-bold',
              blurAdult
                ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                : 'border border-white/10 bg-white/5 text-ink-300',
            )}
          >
            {blurAdult ? 'on' : 'off'}
          </button>
        </div>
        <OpsRow
          label="open full settings ⚙"
          hint="display · schedule · automation · data · account"
          onClick={() => setPanel('settings')}
          trailing="→"
        />
      </OpsSection>
    </div>
  )
}

/** Every account we've cached a profile for — a flat, view-only list
 *  (NOT selectable). Click to open the profile. */
function CachedAccountsList() {
  const navigate = useNavigate()
  const [rows, setRows] = useState<CachedProfileRow[]>([])
  useEffect(() => {
    let alive = true
    void listAllProfiles().then((r) => {
      if (alive) setRows(r)
    })
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-[11px] font-bold text-white">
          All cached accounts ({rows.length})
        </span>
        <span className="text-[10px] text-ink-400">
          everyone we've pulled data for · click to open (view only)
        </span>
      </div>
      {rows.length === 0 ? (
        <div className="text-xs text-ink-500">none cached yet.</div>
      ) : (
        <div className="flex max-h-72 flex-col gap-px overflow-y-auto">
          {rows.map((r) => {
            const p = r.profile as
              | { displayName?: string; avatar?: string }
              | null
            return (
              <button
                key={r.did}
                type="button"
                onClick={() => navigate(`/profile/${encodeURIComponent(r.handle)}`)}
                className="flex items-center gap-2 bg-[#070d1c] px-2 py-1 text-left text-xs hover:bg-white/5"
                title={`open @${r.handle}`}
              >
                {p?.avatar ? (
                  <img
                    src={p.avatar}
                    alt=""
                    className="h-5 w-5 shrink-0 object-cover"
                    referrerPolicy="no-referrer"
                    loading="lazy"
                  />
                ) : (
                  <span className="h-5 w-5 shrink-0 bg-gradient-to-br from-sky-500/30 to-violet-500/30" />
                )}
                <span className="min-w-0 flex-1 truncate text-white">
                  {p?.displayName ?? '@' + r.handle}
                </span>
                <span className="shrink-0 truncate text-[10px] text-ink-500">
                  @{r.handle}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Sign-in status + entry point inside the accounts hub. Hidden entirely
 *  when the auth backend isn't provisioned (backendDown). */
function AuthStatus() {
  const backendDown = useAuth((s) => s.backendDown)
  const user = useAuth((s) => s.user)
  const token = useAuth((s) => s.token)
  const isAdmin = useAuth((s) => s.isAdmin)
  const consentOk = useAuth((s) => s.consentOk)
  const setAuthOpen = useAuth((s) => s.setAuthOpen)
  const signOut = useAuth((s) => s.signOut)
  const navigate = useNavigate()
  // Not signed in (no session at all): only offer sign-in when the backend
  // is reachable; otherwise hide the row entirely.
  if (!user && !token) {
    if (backendDown) return null
    return (
      <div className="flex items-center gap-2 bg-[#070d1c] px-3 py-2 text-[11px]">
        <span className="flex-1 text-ink-400">not signed in</span>
        <button
          type="button"
          onClick={() => setAuthOpen(true)}
          className="border border-[#41526e] bg-[#41526e] px-2 py-0.5 text-[10px] font-bold text-white hover:brightness-125"
        >
          sign in
        </button>
      </div>
    )
  }
  // Signed in → ALWAYS show the account + sign out, even if a /api/me health
  // check is failing. Logout must always be reachable.
  return (
    <div className="flex items-center gap-2 bg-[#070d1c] px-3 py-2 text-[11px]">
      <div className="min-w-0 flex-1">
        <div className="truncate text-white">
          {user?.email ?? (user?.handle ? '@' + user.handle : 'signed in')}
        </div>
        <div className="text-[9px] text-ink-500">
          {user?.provider ?? 'session'}
          {consentOk ? ' · 18+ ✓' : ' · consent pending'}
        </div>
      </div>
      {isAdmin ? (
        <button
          type="button"
          onClick={() => navigate('/admin')}
          className="border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-ink-200 hover:bg-white/10"
        >
          admin
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => void signOut()}
        className="text-[10px] text-ink-400 hover:text-rose-300"
      >
        sign out
      </button>
    </div>
  )
}

/** The "advanced" right-panel body — its own destination (tab next to
 *  accounts). The opt-in advanced module mounts here; the groups that feed
 *  it are scoped to the active account. Users stay in their own list. */
export function AutomationBody({
  accounts,
  activeId,
}: {
  accounts: { id: string; handle: string }[]
  activeId: string | null
}) {
  const activeHandle = accounts.find((a) => a.id === activeId)?.handle
  const heatOn = useGalleryPrefs((s) => s.heatOn)
  const setHeatOn = useGalleryPrefs((s) => s.setHeatOn)
  return (
    <div className="flex flex-col gap-2 border-t border-white/5 bg-[#080e1e] p-3">
      <div className="text-[11px] font-bold text-white">
        Advanced
        {activeHandle ? (
          <span className="ml-1 font-normal text-ink-400">· @{activeHandle}</span>
        ) : (
          <span className="ml-1 font-normal text-ink-500">· no active account</span>
        )}
      </div>

      <UnlockGate feature="advanced">
        {/* The optional advanced module (if configured) is loaded at runtime and
            mounted here — none of that code ships in the public core. */}
        <RemoteAdvanced view="panel" className="flex flex-col gap-2" />

        <OpsSection title="gallery" hint="display">
          <label className="flex items-center gap-2 bg-[#070d1c] px-3 py-2 text-xs text-ink-100">
            <input
              type="checkbox"
              checked={heatOn}
              onChange={(e) => setHeatOn(e.target.checked)}
            />
            <span className="min-w-0 flex-1">
              heat colours
              <span className="block text-[9px] text-ink-400">
                colour activity-gallery tiles by overlap timing (off by default)
              </span>
            </span>
          </label>
        </OpsSection>
      </UnlockGate>
    </div>
  )
}

/** Collapsible section in the settings panel — header toggles the body.
 *  Square + grey to match the deck; `›` rotates open. */
function OpsSection({
  title,
  hint,
  defaultOpen,
  children,
}: {
  title: string
  hint?: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  // Controlled + lazy: children only mount while expanded, so heavy
  // sections (AI summary / affinity meter) don't run their effects when
  // collapsed.
  const [open, setOpen] = useState(!!defaultOpen)
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="group border border-white/10"
    >
      <summary
        className="flex cursor-pointer list-none items-center gap-2 bg-[#102036] px-3 py-1.5 hover:bg-white/5"
        style={{ boxShadow: 'inset 2px 0 0 #41526e' }}
      >
        <span className="text-[10px] text-ink-400 transition-transform group-open:rotate-90">
          ›
        </span>
        <span className="text-[11px] font-bold uppercase tracking-wide text-ink-100">
          {title}
        </span>
        {hint ? (
          <span className="ml-auto text-[9px] text-ink-500">{hint}</span>
        ) : null}
      </summary>
      {open ? (
        <div className="flex flex-col gap-px bg-white/10">{children}</div>
      ) : null}
    </details>
  )
}

/** One ops row that routes somewhere (or, with onClick, fires an action). */
function OpsRow({
  to,
  label,
  hint,
  onClick,
  disabled,
  trailing = '→',
}: {
  to?: string
  label: string
  hint?: string
  onClick?: () => void
  disabled?: boolean
  trailing?: string
}) {
  const inner = (
    <>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-ink-100">{label}</div>
        {hint ? <div className="text-[9px] text-ink-400">{hint}</div> : null}
      </div>
      <span className="text-ink-300">{trailing}</span>
    </>
  )
  const cls =
    'flex items-center gap-2 bg-[#070d1c] px-3 py-2 text-left hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40'
  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cls}>
      {inner}
    </button>
  )
}

export function SettingsBody({
  blurAdult,
  toggleBlurAdult,
}: {
  blurAdult: boolean
  toggleBlurAdult: () => void
}) {
  // Ops moved here from the command-bar "ops ▾" menu — export needs the
  // watched-tab selection, so recompute it from the stores locally.
  const tabs = useTabs((s) => s.tabs)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const isIncluded = (h: string) => !excludedTabs.includes(h.toLowerCase())
  const selectedTabs = tabs.filter((t) => isIncluded(t.handle))
  const [exporting, setExporting] = useState(false)
  async function exportCache() {
    if (selectedTabs.length === 0 || exporting) return
    setExporting(true)
    try {
      const data = await buildCacheExport(
        selectedTabs.map((t) => ({ handle: t.handle })),
        30,
      )
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const a = document.createElement('a')
      a.href = url
      a.download = `bluehelm-cache-30d-${ts}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-white/5 bg-[#080e1e] p-3">
      <div className="text-[11px] font-bold text-white">Settings</div>

      <OpsSection title="display" defaultOpen>
        <div className="flex items-center gap-2 bg-[#070d1c] px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-ink-100">blur 18+ tiles</div>
            <div className="text-[9px] text-ink-400">
              adult media blurred until hovered
            </div>
          </div>
          <button
            type="button"
            onClick={toggleBlurAdult}
            className={clsx(
              'px-2 py-0.5 text-[10px] font-bold',
              blurAdult
                ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                : 'border border-white/10 bg-white/5 text-ink-300',
            )}
          >
            {blurAdult ? 'on' : 'off'}
          </button>
        </div>
      </OpsSection>

      {/* AI agent + affinity moved under the Automation tab (all gated together). */}

      <OpsSection title="schedule" defaultOpen>
        <OpsRow to="/calendar" label="calendar" hint="month grid — schedule per day" />
        <OpsRow to="/schedule" label="schedule queue" hint="pending & sent actions" />
      </OpsSection>

      {/* automation lives in its own tab now — not duplicated here. */}

      <OpsSection title="data & logs">
        <OpsRow to="/tabs-search" label="search tabs" hint="query cached accounts" />
        <OpsRow to="/engage" label="engage" hint="schedule spaced engagement" />
        <OpsRow
          label={
            exporting
              ? 'packing export…'
              : `export cache JSON${tabs.length ? ` (${selectedTabs.length}/${tabs.length})` : ''}`
          }
          hint={
            selectedTabs.length === 0
              ? 'include at least one watched account first'
              : 'last 30 days of the selected watched accounts'
          }
          onClick={() => void exportCache()}
          disabled={selectedTabs.length === 0 || exporting}
          trailing="📦"
        />
        <OpsRow to="/failure-log" label="failure log" hint="failed scheduled actions" />
      </OpsSection>

      <OpsSection title="account">
        <OpsRow
          to="/settings"
          label="all settings"
          hint="accounts · cache · export · DMs"
        />
        <OpsRow
          label="＋ add account"
          hint="sign in another handle"
          onClick={() => useUI.getState().setAddAccountOpen(true)}
          trailing=""
        />
      </OpsSection>
    </div>
  )
}
