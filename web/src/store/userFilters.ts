import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { GalleryKind } from './galleryPrefs'

/** Per-user gallery filter — txt/img/vid kinds + sfw/nsfw. Each watched
 *  account remembers its own settings, and the activity gallery filters
 *  every tile by ITS author's settings. */
export interface UserFilter {
  kinds: GalleryKind[]
  sfw: boolean
  nsfw: boolean
}

const DEFAULT: UserFilter = { kinds: ['txt', 'img', 'vid'], sfw: true, nsfw: true }
const KIND_ORDER: GalleryKind[] = ['txt', 'img', 'vid']

interface State {
  filters: Record<string, UserFilter>
  get: (handle: string) => UserFilter
  toggleKind: (handle: string, kind: GalleryKind) => void
  setSfw: (handle: string, v: boolean) => void
  setNsfw: (handle: string, v: boolean) => void
  /** Drop every per-account override so all accounts follow the global
   *  filter again. */
  clearAll: () => void
  /** True if this handle has its own override (vs following global). */
  hasOverride: (handle: string) => boolean
}

export const useUserFilters = create<State>()(
  persist(
    (set, getState) => ({
      filters: {},
      get: (handle) => getState().filters[handle.toLowerCase()] ?? DEFAULT,
      toggleKind: (handle, kind) =>
        set((s) => {
          const h = handle.toLowerCase()
          const cur = s.filters[h] ?? DEFAULT
          const has = cur.kinds.includes(kind)
          const next = has
            ? cur.kinds.filter((k) => k !== kind)
            : KIND_ORDER.filter((k) => cur.kinds.includes(k) || k === kind)
          return { filters: { ...s.filters, [h]: { ...cur, kinds: next } } }
        }),
      setSfw: (handle, v) =>
        set((s) => {
          const h = handle.toLowerCase()
          const cur = s.filters[h] ?? DEFAULT
          return { filters: { ...s.filters, [h]: { ...cur, sfw: v } } }
        }),
      setNsfw: (handle, v) =>
        set((s) => {
          const h = handle.toLowerCase()
          const cur = s.filters[h] ?? DEFAULT
          return { filters: { ...s.filters, [h]: { ...cur, nsfw: v } } }
        }),
      clearAll: () => set({ filters: {} }),
      hasOverride: (handle) => !!getState().filters[handle.toLowerCase()],
    }),
    { name: 'bluehelm:userFilters', version: 1 },
  ),
)

/**
 * Pure helper for the gallery render path (avoids a hook). An account uses
 * its own override when it has one, otherwise the `fallback` (the global
 * "all accounts" filter). Defaults to the all-on DEFAULT when no fallback is
 * given.
 */
export function userFilterFor(
  filters: Record<string, UserFilter>,
  handle: string | undefined,
  fallback: UserFilter = DEFAULT,
): UserFilter {
  if (!handle) return fallback
  return filters[handle.toLowerCase()] ?? fallback
}
