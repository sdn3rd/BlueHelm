import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface OpenedTab {
  handle: string
  did: string | null
  displayName: string | null
  avatar: string | null
  addedAt: number
  /** ISO of the latest post indexedAt the user has acknowledged for
   *  this tab. The activity-feed compares incoming posts against this
   *  to decide what's "new". Updated on view via markSeen. */
  lastSeenAt?: string | null
}

type ActorSeed = {
  handle: string
  did?: string | null
  displayName?: string | null
  avatar?: string | null
}

interface TabsState {
  tabs: OpenedTab[]
  /** Handles the operator dismissed (✕) from the gallery — never
   *  re-added by autoAdd until explicitly re-opened. */
  dismissed: string[]
  open: (
    tab: { handle: string; did?: string; displayName?: string | null; avatar?: string | null },
  ) => void
  /** Add an actor to the gallery registry from a live source
   *  (notifications / activity). No-op if dismissed. Never navigates. */
  autoAdd: (actor: ActorSeed) => void
  /** Remove an actor from the gallery and suppress future autoAdds. */
  dismiss: (handle: string) => void
  /** Restore a dismissed actor — clears the suppression and puts them
   *  back in the gallery immediately (metadata refills on next sync). */
  undismiss: (handle: string) => void
  close: (handle: string) => void
  reorder: (handles: string[]) => void
  patch: (handle: string, patch: Partial<OpenedTab>) => void
  /** Mark all activity up to (and including) the given iso timestamp
   *  as seen for that tab. */
  markSeen: (handle: string, iso: string) => void
  clear: () => void
}

export const useTabs = create<TabsState>()(
  persist(
    (set) => ({
      tabs: [],
      dismissed: [],
      open: (t) =>
        set((s) => {
          const handle = t.handle.toLowerCase()
          // explicit open re-includes a previously dismissed actor
          const dismissed = (s.dismissed ?? []).filter((h) => h !== handle)
          if (s.tabs.some((x) => x.handle === handle)) {
            return {
              dismissed,
              tabs: s.tabs.map((x) =>
                x.handle === handle
                  ? {
                      ...x,
                      did: t.did ?? x.did,
                      displayName: t.displayName ?? x.displayName,
                      avatar: t.avatar ?? x.avatar,
                    }
                  : x,
              ),
            }
          }
          return {
            tabs: [
              ...s.tabs,
              {
                handle,
                did: t.did ?? null,
                displayName: t.displayName ?? null,
                avatar: t.avatar ?? null,
                addedAt: Date.now(),
              },
            ],
          }
        }),
      autoAdd: (a) =>
        set((s) => {
          const handle = a.handle.toLowerCase()
          if ((s.dismissed ?? []).includes(handle)) return s
          const existing = s.tabs.find((x) => x.handle === handle)
          if (existing) {
            // backfill any newly-known metadata (did/avatar/name)
            return {
              tabs: s.tabs.map((x) =>
                x.handle === handle
                  ? {
                      ...x,
                      did: x.did ?? a.did ?? null,
                      displayName: x.displayName ?? a.displayName ?? null,
                      avatar: x.avatar ?? a.avatar ?? null,
                    }
                  : x,
              ),
            }
          }
          return {
            tabs: [
              ...s.tabs,
              {
                handle,
                did: a.did ?? null,
                displayName: a.displayName ?? null,
                avatar: a.avatar ?? null,
                addedAt: Date.now(),
              },
            ],
          }
        }),
      dismiss: (handle) =>
        set((s) => {
          const h = handle.toLowerCase()
          return {
            tabs: s.tabs.filter((x) => x.handle !== h),
            dismissed: [...(s.dismissed ?? []).filter((x) => x !== h), h],
          }
        }),
      undismiss: (handle) =>
        set((s) => {
          const h = handle.toLowerCase()
          const dismissed = (s.dismissed ?? []).filter((x) => x !== h)
          const exists = s.tabs.some((x) => x.handle === h)
          return {
            dismissed,
            tabs: exists
              ? s.tabs
              : [
                  ...s.tabs,
                  { handle: h, did: null, displayName: null, avatar: null, addedAt: Date.now() },
                ],
          }
        }),
      close: (handle) =>
        set((s) => ({ tabs: s.tabs.filter((x) => x.handle !== handle.toLowerCase()) })),
      reorder: (handles) =>
        set((s) => ({
          tabs: handles
            .map((h) => s.tabs.find((x) => x.handle === h.toLowerCase()))
            .filter((x): x is OpenedTab => !!x),
        })),
      patch: (handle, patch) =>
        set((s) => ({
          tabs: s.tabs.map((x) =>
            x.handle === handle.toLowerCase() ? { ...x, ...patch } : x,
          ),
        })),
      markSeen: (handle, iso) =>
        set((s) => ({
          tabs: s.tabs.map((x) => {
            if (x.handle !== handle.toLowerCase()) return x
            const prev = x.lastSeenAt ?? ''
            // Only advance the watermark — never roll back.
            return iso > prev ? { ...x, lastSeenAt: iso } : x
          }),
        })),
      clear: () => set({ tabs: [], dismissed: [] }),
    }),
    {
      name: 'bluehelm:tabs',
      version: 2,
      migrate: (state, version) => {
        const s = (state ?? {}) as Partial<TabsState>
        if (version < 2 && !Array.isArray(s.dismissed)) s.dismissed = []
        return s as TabsState
      },
    },
  ),
)
