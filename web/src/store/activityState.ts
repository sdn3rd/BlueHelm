import { create } from 'zustand'
import { ALL_ADULT_ON, type AdultCats } from './userFilters'
import type { AdultCategory } from '../lib/embedMedia'

export type ActivitySubTab =
  | 'combo'
  | 'posts'
  | 'reposts'
  | 'replies'
  | 'likes'
  | 'overlap'

export type ActivityKind = 'post' | 'reply' | 'repost' | 'like'

/** Lightweight shape — just enough for analyzeView() to build a
 *  payload from anywhere in the app. ActivityHome owns the data and
 *  pushes it here whenever it polls. */
export interface ActivitySnapshotItem {
  id: string
  uri: string
  indexedAt: string
  fromHandle: string
  authorHandle: string
  text: string
  tags: string[]
  alts: string[]
  imageCount: number
  isAdult: boolean
  likeCount: number
  repostCount: number
  replyCount: number
  kind: ActivityKind
}

interface State {
  items: ActivitySnapshotItem[]
  subTab: ActivitySubTab
  /** Content gate for the global (all-accounts) feed filter. `sfw` shows
   *  non-adult posts; each adultCats flag shows posts of that category.
   *  All off intentionally returns empty. */
  sfw: boolean
  adultCats: AdultCats
  /** How many HOURS of history to keep visible. Drives every prune
   *  + cutoff in ActivityHome / ActivityFeed / analyzeView. 1 hour
   *  to 30 days (720h). Default 24h. */
  windowHours: number
  /** True while a backfill paginate is in flight (slider grew past
   *  what's already cached). Banner uses it to render
   *  "backfilling…". */
  backfilling: boolean
  /** Lowercase handles the operator has DESELECTED from the activity
   *  view. Default = empty = every open tab counts. New tabs are
   *  auto-included; only explicit toggle excludes. */
  excludedTabs: string[]
  /** The watched handle whose per-user filters the right panel is
   *  currently editing (independent of inclusion). null = none focused. */
  filterFocus: string | null
  /** Background-poll interval in SECONDS (clamped 30–3600). Both
   *  ActivityFeed (right panel) and ActivityHome read this; the
   *  setInterval cleanup-re-arms whenever it changes. Default 60
   *  (1 min) — fresh enough for the dashboard, just above the
   *  worker's free-tier 100k/day floor (sub-60s gets a warning chip). */
  pollIntervalSec: number
  /** Names of toolbar sections the operator has collapsed. Section
   *  keys: "stats" | "window" | "poll" | "subtabs" | "view".
   *  Empty by default. Drives the chip-mode flex-wrap packing in
   *  ActivityHome. */
  collapsedSections: string[]
  setItems: (items: ActivitySnapshotItem[]) => void
  setSubTab: (s: ActivitySubTab) => void
  setSfw: (b: boolean) => void
  setAdultCat: (cat: AdultCategory, v: boolean) => void
  setWindowHours: (n: number) => void
  setBackfilling: (b: boolean) => void
  toggleTab: (handle: string) => void
  selectAllTabs: () => void
  /** Single-select: include only `handle`, exclude all the others. */
  selectOnlyTab: (handle: string, allHandles: string[]) => void
  setFilterFocus: (handle: string | null) => void
  setPollIntervalSec: (n: number) => void
  toggleSection: (name: string) => void
}

const MIN_WINDOW_HOURS = 1
const MAX_WINDOW_HOURS = 24 * 30 // 30 days

export const useActivityState = create<State>((set) => ({
  items: [],
  subTab: 'combo',
  sfw: true,
  adultCats: { ...ALL_ADULT_ON },
  windowHours: 24,
  backfilling: false,
  excludedTabs: [],
  filterFocus: null,
  pollIntervalSec: 60,
  collapsedSections: [],
  setItems: (items) => set({ items }),
  setSubTab: (subTab) => set({ subTab }),
  setSfw: (sfw) => set({ sfw }),
  setAdultCat: (cat, v) =>
    set((s) => ({ adultCats: { ...s.adultCats, [cat]: v } })),
  setWindowHours: (n) =>
    set({
      windowHours: Math.max(
        MIN_WINDOW_HOURS,
        Math.min(MAX_WINDOW_HOURS, Math.round(n)),
      ),
    }),
  setBackfilling: (b) => set({ backfilling: b }),
  toggleTab: (handle) =>
    set((s) => {
      const h = handle.toLowerCase()
      return {
        excludedTabs: s.excludedTabs.includes(h)
          ? s.excludedTabs.filter((x) => x !== h)
          : [...s.excludedTabs, h],
      }
    }),
  selectAllTabs: () => set({ excludedTabs: [] }),
  selectOnlyTab: (handle, allHandles) =>
    set(() => {
      const h = handle.toLowerCase()
      return {
        excludedTabs: allHandles
          .map((x) => x.toLowerCase())
          .filter((x) => x !== h),
      }
    }),
  setFilterFocus: (handle) => set({ filterFocus: handle }),
  setPollIntervalSec: (n) =>
    set({
      pollIntervalSec: Math.max(30, Math.min(3600, Math.round(n))),
    }),
  toggleSection: (name) =>
    set((s) => ({
      collapsedSections: s.collapsedSections.includes(name)
        ? s.collapsedSections.filter((x) => x !== name)
        : [...s.collapsedSections, name],
    })),
}))

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
