import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** A feed source the workspace gallery pulls from. Lifted out of
 *  FeedGallery so the right context panel can drive it (Shell B: "feeds =
 *  pinned-feed sources"). */
export type FeedSource =
  | { kind: 'following' }
  | { kind: 'discovery' }
  | { kind: 'likes' }
  | { kind: 'feed'; uri: string; name: string }
  | { kind: 'list'; uri: string; name: string }

export interface PinnedSource {
  uri: string
  name: string
  kind: 'feed' | 'list'
}

interface FeedSourceState {
  source: FeedSource
  days: number
  /** Bumped to force a from-scratch re-pull of the active source. */
  refreshNonce: number
  /** Pinned feeds + lists for the source bar — loaded once per account by
   *  FeedGallery and mirrored here so the panel can render them. */
  pinned: PinnedSource[]
  pinBusy: boolean
  pinErr: string | null
  /** Feeds the operator searched for and added locally (persisted) — shown
   *  under "sources" alongside the bsky-pinned feeds, without touching the
   *  account's actual bsky preferences. */
  added: PinnedSource[]
  setSource: (s: FeedSource) => void
  setDays: (d: number) => void
  refresh: () => void
  setPinned: (p: PinnedSource[]) => void
  setPinBusy: (v: boolean) => void
  setPinErr: (v: string | null) => void
  addSource: (p: PinnedSource) => void
  removeAdded: (uri: string) => void
}

export const useFeedSource = create<FeedSourceState>()(
  persist(
    (set) => ({
      source: { kind: 'following' },
      days: 2,
      refreshNonce: 0,
      pinned: [],
      pinBusy: false,
      pinErr: null,
      added: [],
      setSource: (s) => set({ source: s }),
      setDays: (d) => set({ days: d }),
      refresh: () => set((st) => ({ refreshNonce: st.refreshNonce + 1 })),
      setPinned: (p) => set({ pinned: p }),
      setPinBusy: (v) => set({ pinBusy: v }),
      setPinErr: (v) => set({ pinErr: v }),
      addSource: (p) =>
        set((st) =>
          st.added.some((x) => x.uri === p.uri)
            ? st
            : { added: [...st.added, p] },
        ),
      removeAdded: (uri) =>
        set((st) => ({ added: st.added.filter((x) => x.uri !== uri) })),
    }),
    {
      name: 'bluehelm:feedSource',
      version: 1,
      partialize: ({ added }) => ({ added }),
    },
  ),
)
