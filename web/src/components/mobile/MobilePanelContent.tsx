import { useNavigate } from 'react-router-dom'
import { useUI } from '../../store/ui'
import { useAccounts } from '../../store/accounts'
import { useTabs } from '../../store/tabs'
import { useActivityState } from '../../store/activityState'
import { AccountsBody, AutomationBody, SettingsBody } from '../TopPanel'
import { ActivityFeed } from '../ActivityFeed'
import { PinnedFeeds } from '../PinnedFeeds'
import { RemoteAdvanced } from '../../advanced/RemoteAdvanced'
import {
  FilterControls,
  FeedSourceList,
  UsersList,
  ProfileRecordList,
  ActivityContext,
  AiFeedContext,
} from '../PanelContext'

/**
 * The right-panel bodies, rendered for the mobile bottom-sheet drawer. Same
 * routing as RightPanel (by `panel`, then per-view by `homeTab`) but without
 * the desktop sidebar chrome — so the phone reuses every control. Reads the
 * same stores; desktop RightPanel is untouched.
 */
export function MobilePanelContent() {
  const panel = useUI((s) => s.panel)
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
  const filterFocus = useActivityState((s) => s.filterFocus)
  const navigate = useNavigate()
  const isIncluded = (h: string) => !excludedTabs.includes(h.toLowerCase())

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

  // helm / gear / tool bodies take priority
  if (panel === 'profiles' || panel === 'accounts')
    return <AccountsBody {...bodyProps} />
  if (panel === 'automation') return <AutomationBody {...bodyProps} />
  if (panel === 'settings')
    return <SettingsBody blurAdult={blurAdult} toggleBlurAdult={toggleBlurAdult} />
  if (panel === 'activity') return <ActivityFeed />
  if (panel === 'pinned') return <PinnedFeeds />
  if (panel === 'ai') return <RemoteAdvanced view="ai" />
  if (panel === 'affinity') return <RemoteAdvanced view="affinity" />

  // per-view context (panel === 'content')
  if (homeTab === 'feed')
    return (
      <div>
        <FeedSourceList />
        <FilterControls showOverlap={false} />
      </div>
    )
  if (homeTab === 'activity')
    return (
      <div>
        <ActivityContext />
        {focusHandle ? (
          <FilterControls scopeHandle={focusHandle} />
        ) : (
          <div className="px-3 py-2 text-[11px] text-ink-500">
            tap ✎ on a user below to set their txt/img/video · sfw/nsfw filters;
            toggle ◉/◯ to pick who shows.
          </div>
        )}
        <UsersList />
      </div>
    )
  if (homeTab === 'profile') return <ProfileRecordList />
  if (homeTab === 'ai') return <AiFeedContext />
  if (homeTab === 'users' || homeTab === 'follows' || homeTab === 'blocks')
    return <UsersList />

  return (
    <SettingsBody blurAdult={blurAdult} toggleBlurAdult={toggleBlurAdult} />
  )
}
