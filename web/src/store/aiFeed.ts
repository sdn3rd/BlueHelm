import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AiProvider } from './aiSettings'

/** Bridge between the right-panel AI controls (keys + provider + build
 *  button) and the AI-feed gallery in the workspace. The panel sets the
 *  selected provider and bumps `buildNonce`; the gallery runs the build
 *  (AI curation → fetch author feeds → tiles). Per-provider keys live in
 *  aiSettings as agents id'd `ai-feed-<provider>`. */
/** A persisted, already-built AI feed so navigating away (or reloading)
 *  doesn't throw away the curation + force a fresh paid AI call. `items`
 *  is typed loosely (FeedItem[]) to avoid a store→page import cycle. */
export interface AiFeedBuild {
  summary: string
  /** The AI-curated handles. Persisted so the feed's CONTENT can be
   *  re-pulled (cheap getAuthorFeed reads) on a timer without re-running
   *  the paid AI curation. */
  handles: string[]
  /** AI-matched hashtags searched alongside the handles (directed feeds). */
  hashtags?: string[]
  items: unknown[]
  builtAt: number
}

/** Bound how much we persist: cap items per build and keep only the few
 *  most-recent builds so localStorage can't balloon across accounts. */
const MAX_ITEMS = 300
const MAX_BUILDS = 4

/** Cache key for a build — one per (account DID, provider). */
export const aiFeedBuildKey = (accountDid: string, p: AiProvider) =>
  `${accountDid}::${p}`

interface AiFeedState {
  /** Which of the four providers to build with. */
  selectedProvider: AiProvider
  setProvider: (p: AiProvider) => void
  /** Free-text description of the feed the user wants. Empty = derive from
   *  the account's cached likes/likers/tags (the original behaviour). */
  prompt: string
  setPrompt: (p: string) => void
  buildNonce: number
  triggerBuild: () => void
  busy: boolean
  setBusy: (v: boolean) => void
  /** Saved builds keyed by aiFeedBuildKey(). */
  builds: Record<string, AiFeedBuild>
  saveBuild: (key: string, build: AiFeedBuild) => void
}

export const useAiFeed = create<AiFeedState>()(
  persist(
    (set) => ({
      selectedProvider: 'openai',
      setProvider: (p) => set({ selectedProvider: p }),
      prompt: '',
      setPrompt: (p) => set({ prompt: p }),
      buildNonce: 0,
      triggerBuild: () => set((s) => ({ buildNonce: s.buildNonce + 1 })),
      busy: false,
      setBusy: (v) => set({ busy: v }),
      builds: {},
      saveBuild: (key, build) =>
        set((s) => {
          const trimmed: AiFeedBuild = {
            ...build,
            items: build.items.slice(0, MAX_ITEMS),
          }
          const next = { ...s.builds, [key]: trimmed }
          // Prune to the MAX_BUILDS most-recently-built keys.
          const keys = Object.keys(next)
          if (keys.length > MAX_BUILDS) {
            keys
              .sort((a, b) => next[a].builtAt - next[b].builtAt)
              .slice(0, keys.length - MAX_BUILDS)
              .forEach((k) => delete next[k])
          }
          return { builds: next }
        }),
    }),
    {
      name: 'bluehelm:aiFeed',
      version: 2,
      partialize: ({ selectedProvider, prompt, builds }) => ({
        selectedProvider,
        prompt,
        builds,
      }),
    },
  ),
)

/** aiSettings agent id for a provider's saved AI-feed key. */
export const aiFeedAgentId = (p: AiProvider) => `ai-feed-${p}`
