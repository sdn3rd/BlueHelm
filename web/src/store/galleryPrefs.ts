import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type GallerySource = 'posts' | 'reposts' | 'replies' | 'likes'
export type Sensitivity = 'all' | 'safe' | 'adult'
/** Content-type filter pills on the gallery — let the operator hide
 *  text-only posts, GIFs/videos, or static images independently. */
export type GalleryKind = 'txt' | 'img' | 'vid'

const KIND_ORDER: GalleryKind[] = ['txt', 'img', 'vid']

interface State {
  enabledSources: GallerySource[]
  sensitivity: Sensitivity
  /** Which content kinds the gallery should include. Empty = nothing
   *  (intentional — matches sfw/nsfw both-off semantics elsewhere). */
  kinds: GalleryKind[]
  /** Grid column count in the embedded (non-fullscreen) gallery.
   *  Clamped 2..12 — fullscreen has its own slider. */
  columns: number
  /** Grid column count when the gallery is expanded to full window.
   *  Clamped 3..20 — wider range because there's more screen to use. */
  fsColumns: number
  /** Overlap-heat window in ms: two posts within this gap (across ANY
   *  account) "heat up" yellow→red. Operator-tunable; clamp 2s..60s. */
  overlapWindowMs: number
  /** Activity-gallery overlap heat colours. Opt-in (default off) — toggled
   *  from the advanced panel by signed-in users. */
  heatOn: boolean
  toggleSource: (s: GallerySource) => void
  setSensitivity: (s: Sensitivity) => void
  toggleKind: (k: GalleryKind) => void
  setColumns: (n: number) => void
  setFsColumns: (n: number) => void
  setOverlapWindow: (ms: number) => void
  setHeatOn: (v: boolean) => void
}

export const useGalleryPrefs = create<State>()(
  persist(
    (set, get) => ({
      enabledSources: ['posts'],
      sensitivity: 'all',
      kinds: ['txt', 'img', 'vid'],
      columns: 4,
      fsColumns: 8,
      overlapWindowMs: 20_000,
      heatOn: false,
      toggleSource: (s) =>
        set(() => {
          const cur = new Set(get().enabledSources)
          if (cur.has(s)) cur.delete(s)
          else cur.add(s)
          if (cur.size === 0) cur.add(s) // never empty — preserve last click
          // Stable order so the pill row doesn't jump.
          const order: GallerySource[] = ['posts', 'replies', 'reposts', 'likes']
          return { enabledSources: order.filter((x) => cur.has(x)) }
        }),
      setSensitivity: (s) => set({ sensitivity: s }),
      toggleKind: (k) =>
        set(() => {
          const cur = new Set(get().kinds)
          if (cur.has(k)) cur.delete(k)
          else cur.add(k)
          return { kinds: KIND_ORDER.filter((x) => cur.has(x)) }
        }),
      setColumns: (n) =>
        set({ columns: Math.max(2, Math.min(12, Math.round(n))) }),
      setFsColumns: (n) =>
        set({ fsColumns: Math.max(3, Math.min(20, Math.round(n))) }),
      setOverlapWindow: (ms) =>
        set({ overlapWindowMs: Math.max(2_000, Math.min(60_000, Math.round(ms))) }),
      setHeatOn: (v) => set({ heatOn: v }),
    }),
    {
      name: 'bluehelm:gallery',
      version: 3,
    },
  ),
)
