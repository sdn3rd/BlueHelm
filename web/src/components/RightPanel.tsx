import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/ui'
import { useAccounts } from '../store/accounts'
import { useTabs } from '../store/tabs'
import { useActivityState } from '../store/activityState'
import { AccountsBody, AutomationBody, SettingsBody } from './TopPanel'
import { ActivityFeed } from './ActivityFeed'
import { PinnedFeeds } from './PinnedFeeds'
import { RemoteAdvanced } from '../advanced/RemoteAdvanced'
import {
  FilterControls,
  FeedSourceList,
  UsersList,
  ProfileRecordList,
  ActivityContext,
  AiFeedContext,
} from './PanelContext'

// Title for the helm/gear/tool bodies.
const TITLE: Record<string, string> = {
  profiles: 'profiles',
  accounts: 'accounts',
  automation: 'advanced',
  settings: 'settings',
  activity: 'activity',
  pinned: 'pinned',
  ai: 'AI',
  affinity: 'affinity',
}
// Title for the per-view context (when no helm/gear/tool is active).
const VIEW_TITLE: Record<string, string> = {
  feed: 'feed',
  activity: 'gallery',
  discovery: 'discover',
  profile: 'profile',
  follows: 'follows',
  blocks: 'blocks',
  users: 'users',
  saved: 'saved',
  ai: 'AI feed',
}

/**
 * Collapsible right context panel (Shell B). 296px when open, an 18px
 * thin strip when closed — opens on hover, can be pinned, and the helm /
 * gear / tool tabs swap its contents. The › button collapses it and the
 * feed reclaims the width.
 */
export function RightPanel() {
  const panel = useUI((s) => s.panel)
  const setPanel = useUI((s) => s.setPanel)
  const homeTab = useUI((s) => s.homeTab)
  const blurAdult = useUI((s) => s.blurAdult)
  const toggleBlurAdult = useUI((s) => s.toggleBlurAdult)

  const accounts = useAccounts((s) => s.accounts)
  const activeId = useAccounts((s) => s.activeId)
  const setActive = useAccounts((s) => s.setActive)
  const tabs = useTabs((s) => s.tabs)
  const closeTab = useTabs((s) => s.close)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const toggleActivityTab = useActivityState((s) => s.toggleTab)
  const selectAllTabs = useActivityState((s) => s.selectAllTabs)
  const navigate = useNavigate()
  const isIncluded = (h: string) => !excludedTabs.includes(h.toLowerCase())

  // Default pinned-open so the per-view controls (feed sources/filters,
  // gallery filters, users list) are immediately visible; collapse with ›.
  const [pinned, setPinned] = useState(true)
  const [hover, setHover] = useState(false)

  const hasBody = panel !== 'content'
  const open = hasBody || pinned || hover
  const title = hasBody ? TITLE[panel] ?? 'panel' : VIEW_TITLE[homeTab] ?? 'panel'

  // The watched user whose filters the activity-view FilterControls edit
  // (set by the ✎ on a row in the users list — independent of inclusion).
  const filterFocus = useActivityState((s) => s.filterFocus)
  const focusHandle =
    filterFocus &&
    tabs.some((t) => t.handle.toLowerCase() === filterFocus.toLowerCase())
      ? filterFocus
      : undefined

  const bodyProps = {
    accounts,
    activeId,
    setActive,
    tabs,
    isIncluded,
    toggleActivityTab,
    selectAllTabs,
    excludedCount: excludedTabs.length,
    closeTab,
    navigate,
  }

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="relative z-20 flex shrink-0 flex-col"
      style={{
        background:
          'linear-gradient(180deg, #102341, #0a1830 45%, #081323)',
        width: open ? 296 : 18,
        transition: 'width .15s ease',
        boxShadow: '-16px 0 36px rgba(0,0,0,0.45)',
      }}
    >
      {!open ? (
        <button
          type="button"
          onClick={() => setPinned(true)}
          title="expand panel"
          className="flex h-full w-full flex-col items-center gap-2 pt-2 hover:brightness-125"
          style={{ background: '#102341', boxShadow: 'inset 1px 0 0 #8aa0c8' }}
        >
          <span className="text-sm font-bold leading-none text-ink-100">‹</span>
          <span
            className="text-[8px] font-bold uppercase tracking-[0.08em] text-ink-300"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            {title}
          </span>
        </button>
      ) : (
        <div className="flex h-full flex-col" style={{ width: 296 }}>
          {/* header */}
          <div
            className="flex h-[34px] shrink-0 items-center"
            style={{ background: '#102341' }}
          >
            <span className="px-3 text-[11px] font-bold uppercase tracking-wide text-white">
              {title}
            </span>
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              title={pinned ? 'unpin — auto-collapse when you move away' : 'keep open'}
              className="ml-auto grid h-full place-items-center px-2"
            >
              <span
                className="h-[11px] w-[11px]"
                style={
                  pinned
                    ? { background: '#cbd5e1' }
                    : { boxShadow: 'inset 0 0 0 2px #41526e' }
                }
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setPinned(false)
                setHover(false)
                setPanel('content')
              }}
              title="collapse panel"
              className="grid h-full place-items-center px-3 text-2xl font-black leading-none text-ink-100 hover:bg-white/10 hover:text-white"
              style={{ boxShadow: 'inset 5px 0 0 rgba(138,160,200,0.7)' }}
            >
              ›
            </button>
          </div>
          {/* body */}
          <div className="flex min-h-0 flex-1 flex-col">
            {/* helm / gear / tool bodies take priority. 'profiles' folded
                into the consolidated accounts hub. */}
            {panel === 'profiles' || panel === 'accounts' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <AccountsBody {...bodyProps} />
              </div>
            ) : panel === 'automation' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <AutomationBody {...bodyProps} />
              </div>
            ) : panel === 'settings' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <SettingsBody blurAdult={blurAdult} toggleBlurAdult={toggleBlurAdult} />
              </div>
            ) : panel === 'activity' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <ActivityFeed />
              </div>
            ) : panel === 'pinned' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <PinnedFeeds />
              </div>
            ) : panel === 'ai' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <RemoteAdvanced view="ai" />
              </div>
            ) : panel === 'affinity' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <RemoteAdvanced view="affinity" />
              </div>
            ) : /* ── per-view context (panel === 'content') ── */
            homeTab === 'feed' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <FeedSourceList />
                <FilterControls showOverlap={false} />
              </div>
            ) : homeTab === 'activity' ? (
              // gallery: slice/window/poll + PER-USER filters for the
              // selected user + the users list (pick who shows).
              <>
                <div
                  className="shrink-0 overflow-y-auto"
                  style={{ maxHeight: '55%' }}
                >
                  <ActivityContext />
                  {/* Global filter — applies to every account in the gallery. */}
                  <FilterControls />
                  {focusHandle ? (
                    // Per-user override for the ✎-focused account.
                    <FilterControls scopeHandle={focusHandle} showOverlap={false} />
                  ) : (
                    <div className="px-3 py-2 text-[11px] text-ink-500">
                      the filter above applies to every account. click ✎ on a
                      user below to override just that one; toggle ◉/◯ to pick
                      who shows in the gallery (any combination).
                    </div>
                  )}
                </div>
                <div className="min-h-0 flex-1 border-t border-white/10">
                  <UsersList />
                </div>
              </>
            ) : homeTab === 'profile' ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <ProfileRecordList />
              </div>
            ) : homeTab === 'ai' ? (
              <AiFeedContext />
            ) : homeTab === 'users' ||
              homeTab === 'follows' ||
              homeTab === 'blocks' ? (
              <div className="min-h-0 flex-1">
                <UsersList />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="px-3 py-3 text-[11px] leading-relaxed text-ink-400">
                  No filters for this view. Use the gear for settings, the helm
                  for accounts, or a tool tab for activity / pinned / AI.
                </div>
                <SettingsBody
                  blurAdult={blurAdult}
                  toggleBlurAdult={toggleBlurAdult}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
