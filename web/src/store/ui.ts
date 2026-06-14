import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type HomeTab =
  | 'feed'
  | 'discovery'
  | 'profile'
  | 'follows'
  | 'blocks'
  | 'users'
  | 'activity'
  | 'ai'
  | 'saved'

export type RightPanelTab = 'pinned' | 'ai' | 'affinity' | 'activity'

/** Search field scope in the TopPanel: typeahead handles vs. full-text
 *  search across the operator's open profile tabs. */
export type SearchScope = 'handles' | 'tabs'

/** Which surface the TopPanel's contextual body (Row C) is showing.
 *  'content' = no body (the feed owns the viewport); the helm opens
 *  'profiles', the gear opens 'settings', and the tool tabs swap in a
 *  widget. */
export type PanelBody =
  | 'content'
  | 'profiles'
  | 'settings'
  | 'accounts'
  | 'automation'
  | 'activity'
  | 'pinned'
  | 'ai'
  | 'affinity'

interface UIState {
  /** TopPanel: search scope + which contextual body is open. */
  searchScope: SearchScope
  panel: PanelBody
  exploreOpen: boolean
  /** Right-side panel collapse state. Collapsed = thin strip. */
  rightPanelOpen: boolean
  /** Which view is shown inside the right panel. */
  rightPanelTab: RightPanelTab
  homeTab: HomeTab
  /** When true, the gallery's controls toolbar (the "ribbon") is hidden
   *  while the gallery grid itself stays visible — toggled by clicking the
   *  already-active destination tab a second time. The tab stays
   *  highlighted. */
  contentCollapsed: boolean
  /** When true, the centered "add account" overlay is open. Ephemeral. */
  addAccountOpen: boolean
  /** Number of unseen activity items across all open tabs. Driven by
   *  the ActivityFeed component; consumed by the RightPanel pill +
   *  collapsed-strip glyph for the red-dot indicator. */
  activityUnseen: number
  /** When true, adult-labelled tiles are blurred until clicked. Off by
   *  default — this is a personal cache tool, not a public feed
   *  reader. */
  blurAdult: boolean
  /** Per-nav-route custom icon, keyed by the route's `to` path
   *  ("/discovery", "/calendar", …). Value is a downscaled JPEG
   *  data URL. Falls back to the short-letter swatch when absent. */
  navIcons: Record<string, string>
  /** When true, the Profile page renders a narrow left context rail
   *  with the combined ActivityFeed so the operator can keep an eye
   *  on their open tabs while reading a profile. */
  profileLeftOpen: boolean
  setExploreOpen: (v: boolean) => void
  toggleExplore: () => void
  setRightPanelOpen: (v: boolean) => void
  toggleRightPanel: () => void
  setRightPanelTab: (t: RightPanelTab) => void
  setHomeTab: (t: HomeTab) => void
  setContentCollapsed: (v: boolean) => void
  toggleContentCollapsed: () => void
  setAddAccountOpen: (v: boolean) => void
  setActivityUnseen: (n: number) => void
  setBlurAdult: (v: boolean) => void
  toggleBlurAdult: () => void
  setNavIcon: (path: string, dataUrl: string) => void
  clearNavIcon: (path: string) => void
  setProfileLeftOpen: (v: boolean) => void
  toggleProfileLeft: () => void
  setSearchScope: (s: SearchScope) => void
  setPanel: (p: PanelBody) => void
  /** Set the body to `p`, or back to 'content' if it's already showing
   *  `p` — lets the helm / gear / tool tabs act as toggles. */
  togglePanel: (p: PanelBody) => void
}

export const useUI = create<UIState>()(
  persist(
    (set, get) => ({
      searchScope: 'handles',
      panel: 'content',
      exploreOpen: true,
      rightPanelOpen: true,
      rightPanelTab: 'pinned',
      homeTab: 'feed',
      contentCollapsed: false,
      addAccountOpen: false,
      activityUnseen: 0,
      blurAdult: false,
      navIcons: {},
      profileLeftOpen: true,
      setExploreOpen: (v) => set({ exploreOpen: v }),
      toggleExplore: () => set({ exploreOpen: !get().exploreOpen }),
      setRightPanelOpen: (v) => set({ rightPanelOpen: v }),
      toggleRightPanel: () => set({ rightPanelOpen: !get().rightPanelOpen }),
      setRightPanelTab: (t) => set({ rightPanelTab: t }),
      setHomeTab: (t) => set({ homeTab: t }),
      setContentCollapsed: (v) => set({ contentCollapsed: v }),
      toggleContentCollapsed: () =>
        set({ contentCollapsed: !get().contentCollapsed }),
      setAddAccountOpen: (v) => set({ addAccountOpen: v }),
      setActivityUnseen: (n) => set({ activityUnseen: n }),
      setBlurAdult: (v) => set({ blurAdult: v }),
      toggleBlurAdult: () => set({ blurAdult: !get().blurAdult }),
      setNavIcon: (path, dataUrl) =>
        set({ navIcons: { ...get().navIcons, [path]: dataUrl } }),
      clearNavIcon: (path) => {
        const next = { ...get().navIcons }
        delete next[path]
        set({ navIcons: next })
      },
      setProfileLeftOpen: (v) => set({ profileLeftOpen: v }),
      toggleProfileLeft: () =>
        set({ profileLeftOpen: !get().profileLeftOpen }),
      setSearchScope: (s) => set({ searchScope: s }),
      setPanel: (p) => set({ panel: p }),
      togglePanel: (p) => set({ panel: get().panel === p ? 'content' : p }),
    }),
    {
      name: 'bluehelm:ui',
      version: 7,
      // contentCollapsed + addAccountOpen are ephemeral — never persist.
      partialize: ({ contentCollapsed: _c, addAccountOpen: _a, ...rest }) => rest,
      migrate: (persisted, fromVersion) => {
        const p = persisted as Record<string, unknown>
        if (fromVersion < 3 && p?.rightPanelTab === 'combo') {
          p.rightPanelTab = 'activity'
        }
        if (fromVersion < 4) {
          // HomeTab restructure: old 'follows' meant the timeline. Move
          // existing users to the new key 'feed'. The new 'follows' is
          // for the actual list of accounts the user follows.
          if (p?.homeTab === 'follows') p.homeTab = 'feed'
          if (p?.homeTab === 'feeds') p.homeTab = 'saved'
        }
        if (fromVersion < 5) {
          if (!p?.navIcons || typeof p.navIcons !== 'object') p.navIcons = {}
        }
        if (fromVersion < 6) {
          // New TopPanel shell — boot to the feed with handle search.
          p.searchScope = 'handles'
          p.panel = 'content'
        }
        if (fromVersion < 7) {
          // users / follows / blocks / saved are off the command bar now
          // (gallery handles watched users; follows/blocks live on a
          // profile) — land anyone parked there back on the feed.
          if (['users', 'follows', 'blocks', 'saved'].includes(p?.homeTab as string)) {
            p.homeTab = 'feed'
          }
        }
        return p as unknown as UIState
      },
    },
  ),
)
