import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { useUI, type HomeTab, type PanelBody } from '../../store/ui'
import { useAccounts } from '../../store/accounts'
import { useTabs } from '../../store/tabs'
import { useAuth } from '../../store/auth'
import { api } from '../../api/client'
import { HelmMark } from '../Brand'
import { SearchIcon, BellIcon } from '../Icons'
import { DeactivatedBanner } from '../DeactivatedBanner'
import { ApiHealthBanner } from '../ApiHealthBanner'
import { MobilePanelContent } from './MobilePanelContent'

interface ActorHit {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

const GO_TABS: { key: HomeTab; label: string }[] = [
  { key: 'ai', label: 'AI' },
  { key: 'feed', label: 'feed' },
  { key: 'activity', label: 'gallery' },
  { key: 'discovery', label: 'discover' },
  { key: 'profile', label: 'profile' },
]

const TOOLS: { key: PanelBody; label: string; hint: string }[] = [
  { key: 'accounts', label: 'accounts', hint: 'switch · add · settings' },
  { key: 'automation', label: 'advanced', hint: 'campaigns · follow · AI · affinity' },
  { key: 'activity', label: 'activity', hint: 'live activity feed' },
  { key: 'pinned', label: 'pinned', hint: 'saved feeds' },
  { key: 'settings', label: 'settings', hint: 'display · data · account' },
]

type Drawer = 'none' | 'context' | 'menu' | 'search'

/**
 * Phone / portrait shell. Reuses every page + every right-panel body, just
 * laid out for a narrow screen: a compact top bar, full-width routed content,
 * a bottom tab nav, and a bottom-sheet drawer for the contextual controls and
 * tool panels. The desktop layout is untouched (App branches on useIsMobile).
 */
export function MobileShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const loc = useLocation()
  const homeTab = useUI((s) => s.homeTab)
  const setHomeTab = useUI((s) => s.setHomeTab)
  const panel = useUI((s) => s.panel)
  const setPanel = useUI((s) => s.setPanel)
  const setAddAccountOpen = useUI((s) => s.setAddAccountOpen)
  const accounts = useAccounts((s) => s.accounts)
  const activeId = useAccounts((s) => s.activeId)
  const acc = accounts.find((a) => a.id === activeId)
  const authUser = useAuth((s) => s.user)
  const setAuthOpen = useAuth((s) => s.setAuthOpen)
  const signOut = useAuth((s) => s.signOut)

  // Explicit search pick re-adds (and un-dismisses) a user.
  const openTab = useTabs((s) => s.open)
  const [drawer, setDrawer] = useState<Drawer>('none')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ActorHit[]>([])
  const [searching, setSearching] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Typeahead actor search — works on a bare username (no domain needed);
  // the operator picks from the results.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const term = q.trim().replace(/^@+/, '')
    if (!term) {
      setHits([])
      return
    }
    debounceRef.current = setTimeout(() => {
      setSearching(true)
      void api
        .appView<{ actors?: ActorHit[] }>({
          path: `app.bsky.actor.searchActorsTypeahead?q=${encodeURIComponent(term)}&limit=10`,
        })
        .then((r) => setHits(r.actors ?? []))
        .catch(() => setHits([]))
        .finally(() => setSearching(false))
    }, 220)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [q])

  const onHome = loc.pathname === '/'

  function pickActor(a: ActorHit) {
    openTab({
      handle: a.handle,
      did: a.did,
      displayName: a.displayName ?? null,
      avatar: a.avatar ?? null,
    })
    setDrawer('none')
    setQ('')
    setHits([])
    navigate(`/profile/${encodeURIComponent(a.handle)}`)
  }

  function goTab(key: HomeTab) {
    setHomeTab(key)
    setPanel('content')
    setDrawer('none')
    if (!onHome) navigate('/')
  }
  function openTool(key: PanelBody) {
    setPanel(key)
    setDrawer('context')
  }
  function openContext() {
    setPanel('content')
    setDrawer('context')
  }
  function runSearch() {
    const h = q.trim().replace(/^@+/, '')
    if (!h) return
    // Pick the top match; if they typed a full handle (has a domain) and
    // there's no hit yet, open it directly.
    if (hits[0]) {
      pickActor(hits[0])
    } else if (h.includes('.')) {
      setDrawer('none')
      setQ('')
      setHits([])
      navigate(`/profile/${encodeURIComponent(h)}`)
    }
  }

  const drawerTitle =
    drawer === 'menu'
      ? 'menu'
      : drawer === 'search'
        ? 'search'
        : panel !== 'content'
          ? panel === 'automation'
            ? 'advanced'
            : panel
          : homeTab === 'activity'
            ? 'gallery'
            : homeTab

  return (
    <div className="surface-app flex h-[100dvh] w-screen flex-col overflow-hidden">
      {/* top bar */}
      <header
        className="flex h-12 shrink-0 items-center gap-1 px-3"
        style={{ background: 'linear-gradient(180deg,#102341,#0c1730)' }}
      >
        <button
          type="button"
          onClick={() => goTab('feed')}
          className="flex items-center gap-1.5"
        >
          <HelmMark size={22} />
          <span className="text-sm font-extrabold tracking-tight">
            <span className="text-ink-100">Blue</span>
            <span className="text-signal">Helm</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => openTool('accounts')}
          className="ml-auto flex max-w-[34vw] items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-ink-200"
          title="accounts"
        >
          {acc?.avatar ? (
            <img
              src={acc.avatar}
              alt=""
              className="h-5 w-5 shrink-0 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="h-5 w-5 shrink-0 bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
          )}
          <span className="truncate">{acc ? `@${acc.handle}` : 'add'}</span>
        </button>
        <button
          type="button"
          onClick={() => setDrawer('search')}
          className="grid h-9 w-9 shrink-0 place-items-center text-ink-200"
          title="search"
        >
          <SearchIcon size={18} />
        </button>
        <button
          type="button"
          onClick={() => navigate('/notifications')}
          className="grid h-9 w-9 shrink-0 place-items-center text-ink-200"
          title="notifications"
        >
          <BellIcon size={18} />
        </button>
        <button
          type="button"
          onClick={() => setDrawer('menu')}
          className="grid h-9 w-9 shrink-0 place-items-center text-xl text-ink-100"
          title="menu"
        >
          ☰
        </button>
      </header>

      <DeactivatedBanner />
      <ApiHealthBanner />

      {/* routed content */}
      <main className="min-h-0 flex-1 overflow-y-auto px-2 pb-16 pt-2">
        {children}
      </main>

      {/* bottom tab nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch"
        style={{
          background: 'linear-gradient(0deg,#0c1730,#102341)',
          boxShadow: '0 -10px 24px rgba(0,0,0,0.45)',
        }}
      >
        {GO_TABS.map((t) => {
          const active = onHome && homeTab === t.key && drawer === 'none'
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => goTab(t.key)}
              className={clsx(
                'flex flex-1 flex-col items-center justify-center text-[10px] font-semibold',
                active ? 'text-signal' : 'text-ink-300',
              )}
            >
              {t.label}
            </button>
          )
        })}
        <button
          type="button"
          onClick={openContext}
          className={clsx(
            'flex flex-1 flex-col items-center justify-center text-[10px] font-semibold',
            drawer === 'context' ? 'text-signal' : 'text-ink-300',
          )}
        >
          ⊞ filters
        </button>
      </nav>

      {/* bottom-sheet drawer */}
      {drawer !== 'none' ? (
        <div
          className="fixed inset-0 z-40 flex flex-col justify-end bg-black/55"
          onClick={() => setDrawer('none')}
        >
          <div
            className="flex max-h-[80dvh] flex-col"
            style={{ background: 'linear-gradient(180deg,#0a1830,#081323)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="sticky top-0 z-10 flex items-center justify-between px-3 py-2"
              style={{ background: '#102341' }}
            >
              <span className="text-[12px] font-bold uppercase tracking-wide text-white">
                {drawerTitle}
              </span>
              <button
                type="button"
                onClick={() => setDrawer('none')}
                className="px-2 text-lg text-ink-300 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {drawer === 'search' ? (
                <div className="p-3">
                  <div className="flex items-center gap-2 bg-[#0a1426] px-2">
                    <SearchIcon size={14} className="shrink-0 text-ink-500" />
                    <input
                      autoFocus
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                      placeholder="search people… (e.g. alice)"
                      className="w-full bg-transparent py-2 text-sm text-white outline-none placeholder:text-ink-500"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                  </div>

                  {searching && hits.length === 0 ? (
                    <div className="px-1 py-2 text-[11px] text-ink-500">
                      searching…
                    </div>
                  ) : null}

                  <div className="mt-2 flex flex-col gap-px">
                    {hits.map((a) => (
                      <button
                        key={a.did}
                        type="button"
                        onClick={() => pickActor(a)}
                        className="flex items-center gap-2 bg-[#070d1c] px-2 py-2 text-left hover:bg-white/5"
                      >
                        {a.avatar ? (
                          <img
                            src={a.avatar}
                            alt=""
                            className="h-8 w-8 shrink-0 object-cover"
                            referrerPolicy="no-referrer"
                            loading="lazy"
                          />
                        ) : (
                          <span className="h-8 w-8 shrink-0 bg-gradient-to-br from-sky-500/30 to-violet-500/30" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] text-white">
                            {a.displayName?.trim() || `@${a.handle}`}
                          </div>
                          <div className="truncate text-[11px] text-ink-500">
                            @{a.handle}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>

                  {q.trim() && !searching && hits.length === 0 ? (
                    q.includes('.') ? (
                      <button
                        type="button"
                        onClick={runSearch}
                        className="mt-2 w-full border border-[#41526e] bg-[#41526e] px-3 py-2 text-[13px] font-bold text-white"
                      >
                        open @{q.trim().replace(/^@+/, '')} directly
                      </button>
                    ) : (
                      <div className="px-1 py-3 text-center text-[11px] text-ink-500">
                        no matches — try a different name
                      </div>
                    )
                  ) : null}
                </div>
              ) : drawer === 'menu' ? (
                <div className="flex flex-col gap-px p-2">
                  {/* auth status */}
                  <div className="flex items-center gap-2 bg-[#070d1c] px-3 py-2 text-[12px]">
                    <span className="min-w-0 flex-1 truncate text-ink-200">
                      {authUser
                        ? authUser.email ??
                          (authUser.handle ? `@${authUser.handle}` : 'signed in')
                        : 'not signed in'}
                    </span>
                    {authUser ? (
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="text-[10px] text-ink-400"
                      >
                        sign out
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDrawer('none')
                          setAuthOpen(true)
                        }}
                        className="border border-[#41526e] bg-[#41526e] px-2 py-0.5 text-[10px] font-bold text-white"
                      >
                        sign in
                      </button>
                    )}
                  </div>
                  {TOOLS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => openTool(t.key)}
                      className="flex items-center gap-2 bg-[#070d1c] px-3 py-2.5 text-left hover:bg-white/5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] text-white">{t.label}</div>
                        <div className="text-[10px] text-ink-500">{t.hint}</div>
                      </div>
                      <span className="text-ink-400">›</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setDrawer('none')
                      setAddAccountOpen(true)
                    }}
                    className="mt-1 bg-[#070d1c] px-3 py-2.5 text-left text-[13px] text-[color:var(--accent-strong)] hover:bg-white/5"
                  >
                    ＋ add account
                  </button>
                </div>
              ) : (
                /* context = the right-panel body for the current view */
                <MobilePanelContent />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
