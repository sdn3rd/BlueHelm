import { create } from 'zustand'

interface State {
  /** True if the worker is currently returning HTTP 429 (Cloudflare
   *  free-tier daily quota exhausted). Resets at UTC midnight. */
  rateLimited: boolean
  /** ISO of the most recent 429. */
  rateLimitedAt: string | null
  /** ISO of the next UTC midnight (when the daily counter resets). */
  resumesAt: string | null
  /** True if `fetch` itself threw (network down / DNS / CORS). */
  networkDown: boolean
  /** Last error message surfaced. */
  lastError: string | null
  reportRateLimited: () => void
  reportNetworkDown: (msg: string) => void
  clear: () => void
}

function nextUtcMidnightIso(): string {
  const d = new Date()
  d.setUTCHours(24, 0, 0, 0)
  return d.toISOString()
}

export const useApiHealth = create<State>((set) => ({
  rateLimited: false,
  rateLimitedAt: null,
  resumesAt: null,
  networkDown: false,
  lastError: null,
  reportRateLimited: () =>
    set({
      rateLimited: true,
      rateLimitedAt: new Date().toISOString(),
      resumesAt: nextUtcMidnightIso(),
      networkDown: false,
      lastError: 'API daily quota exhausted (Cloudflare free tier).',
    }),
  reportNetworkDown: (msg) =>
    set({
      networkDown: true,
      lastError: msg,
    }),
  clear: () =>
    set({
      rateLimited: false,
      rateLimitedAt: null,
      resumesAt: null,
      networkDown: false,
      lastError: null,
    }),
}))

/** Fast read for poll loops — they should bail when this is true. */
export function isApiBlocked(): boolean {
  const s = useApiHealth.getState()
  return s.rateLimited || s.networkDown
}
