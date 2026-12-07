import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { GalleryKind } from './galleryPrefs'
import type { AdultCategory } from '../lib/embedMedia'

/** Per-category adult toggles. Each flag independently shows/hides posts
 *  classified into that category (see adultCategory()). */
export interface AdultCats {
  suggestive: boolean
  nudity: boolean
  porn: boolean
  graphic: boolean
}

export const ADULT_CATS: AdultCategory[] = ['suggestive', 'nudity', 'porn', 'graphic']

export const ALL_ADULT_ON: AdultCats = {
  suggestive: true,
  nudity: true,
  porn: true,
  graphic: true,
}

/** True if any adult category is enabled (the old "nsfw on" meaning). */
export function anyAdultOn(a: AdultCats): boolean {
  return a.suggestive || a.nudity || a.porn || a.graphic
}

/** Per-user gallery filter — txt/img/vid kinds + sfw + granular adult
 *  categories. Each watched account remembers its own settings, and the
 *  activity gallery filters every tile by ITS author's settings. */
export interface UserFilter {
  kinds: GalleryKind[]
  sfw: boolean
  adultCats: AdultCats
}

const DEFAULT: UserFilter = {
  kinds: ['txt', 'img', 'vid'],
  sfw: true,
  adultCats: { ...ALL_ADULT_ON },
}
const KIND_ORDER: GalleryKind[] = ['txt', 'img', 'vid']

interface State {
  filters: Record<string, UserFilter>
  get: (handle: string) => UserFilter
  toggleKind: (handle: string, kind: GalleryKind) => void
  setSfw: (handle: string, v: boolean) => void
  setAdultCat: (handle: string, cat: AdultCategory, v: boolean) => void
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
      setAdultCat: (handle, cat, v) =>
        set((s) => {
          const h = handle.toLowerCase()
          const cur = s.filters[h] ?? DEFAULT
          return {
            filters: {
              ...s.filters,
              [h]: { ...cur, adultCats: { ...cur.adultCats, [cat]: v } },
            },
          }
        }),
      clearAll: () => set({ filters: {} }),
      hasOverride: (handle) => !!getState().filters[handle.toLowerCase()],
    }),
    {
      name: 'bluehelm:userFilters',
      version: 2,
      // v1 stored { kinds, sfw, nsfw }. Fan the single nsfw flag out into
      // the four per-category toggles so existing overrides carry over.
      migrate: (persisted, version) => {
        const s = persisted as {
          filters?: Record<string, { kinds: GalleryKind[]; sfw: boolean; nsfw?: boolean }>
        }
        if (version < 2 && s?.filters) {
          const next: Record<string, UserFilter> = {}
          for (const [h, f] of Object.entries(s.filters)) {
            const on = f.nsfw ?? true
            next[h] = {
              kinds: f.kinds ?? ['txt', 'img', 'vid'],
              sfw: f.sfw ?? true,
              adultCats: { suggestive: on, nudity: on, porn: on, graphic: on },
            }
          }
          return { filters: next }
        }
        return persisted as State
      },
    },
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

/** Gate one classified item against a filter: non-adult → sfw flag;
 *  adult → its specific category flag. */
export function filterPasses(uf: UserFilter, cat: AdultCategory | null): boolean {
  if (cat === null) return uf.sfw
  return uf.adultCats[cat]
}
