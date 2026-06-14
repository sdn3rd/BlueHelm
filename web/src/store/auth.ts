import { create } from 'zustand'
import { activeAccount } from './accounts'

// Talks to the worker's identity/consent backend. Bearer-token sessions
// (stored in localStorage) — no cookies, so it works cross-origin to the
// worker. Until the worker has D1 (503), `backendDown` is true and the app
// treats everyone as unlocked, so nothing changes until auth is provisioned.

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
const TOKEN_KEY = 'bluehelm:session'
const PROMPTED_KEY = 'bluehelm:auth-prompted'
const PENDING_CONSENT_KEY = 'bluehelm:pending-consent'

export type AuthProvider = 'google' | 'yandex' | 'apple' | 'bluesky'

export interface AuthUser {
  id: string
  provider: string
  email: string | null
  handle: string | null
  displayName: string | null
}

export interface ConfiguredProviders {
  bluesky: boolean
  google: boolean
  yandex: boolean
  apple: boolean
}

interface MeResp {
  user: AuthUser | null
  isAdmin?: boolean
  consentOk?: boolean
  consent?: { tosVersion: string; over18: boolean; agreedAt: number } | null
  tosVersion: string
  providers?: ConfiguredProviders
}

const DEFAULT_PROVIDERS: ConfiguredProviders = {
  bluesky: true,
  google: false,
  yandex: false,
  apple: false,
}

interface AuthState {
  token: string | null
  user: AuthUser | null
  isAdmin: boolean
  /** signed in AND agreed to current ToS AND confirmed 18+ */
  consentOk: boolean
  tosVersion: string
  /** which sign-in methods are actually usable (configured server-side) */
  providers: ConfiguredProviders
  /** worker auth backend not provisioned (503) — don't enforce gating */
  backendDown: boolean
  /** first /api/me round-trip finished */
  ready: boolean
  loading: boolean
  authOpen: boolean
  setAuthOpen: (v: boolean) => void
  /** Close the modal AND remember not to auto-prompt again. */
  dismissPrompt: () => void
  init: () => Promise<void>
  refresh: () => Promise<void>
  signInOAuth: (p: 'google' | 'yandex' | 'apple') => void
  signInBluesky: () => Promise<string | null>
  agreeConsent: (over18: boolean) => Promise<boolean>
  signOut: () => Promise<void>
}

const authHeaders = (token: string | null): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {}

export const useAuth = create<AuthState>((set, get) => ({
  token: localStorage.getItem(TOKEN_KEY),
  user: null,
  isAdmin: false,
  consentOk: false,
  tosVersion: '',
  providers: DEFAULT_PROVIDERS,
  backendDown: false,
  ready: false,
  loading: false,
  authOpen: false,
  setAuthOpen: (v) => set({ authOpen: v }),

  init: async () => {
    // Pick up #auth=<token> / #auth_error from an OAuth redirect landing.
    const hash = window.location.hash
    if (hash.includes('auth=') || hash.includes('auth_error=')) {
      const params = new URLSearchParams(hash.replace(/^#/, ''))
      const t = params.get('auth')
      const err = params.get('auth_error')
      if (t) {
        localStorage.setItem(TOKEN_KEY, t)
        set({ token: t })
      }
      if (err) console.warn('[auth] callback error:', err)
      history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search,
      )
    }
    await get().refresh()
    // Consent was collected in the AuthModal BEFORE the OAuth redirect; now
    // that we're back + signed in, record it so the ConsentGate doesn't
    // re-ask. The flag is only set when the operator ticked all three boxes.
    const back = get()
    if (back.user && !back.consentOk && localStorage.getItem(PENDING_CONSENT_KEY)) {
      localStorage.removeItem(PENDING_CONSENT_KEY)
      await get().agreeConsent(true)
    }
    // Backend is up + nobody's signed in + we haven't nagged before →
    // proactively pop the sign-in modal once. Dismissing it (or the
    // localStorage flag) keeps anonymous browsing quiet thereafter.
    const s = get()
    if (
      !s.backendDown &&
      !s.user &&
      !localStorage.getItem(PROMPTED_KEY)
    ) {
      set({ authOpen: true })
    }
  },

  dismissPrompt: () => {
    try {
      localStorage.setItem(PROMPTED_KEY, '1')
    } catch {
      /* ignore */
    }
    set({ authOpen: false })
  },

  refresh: async () => {
    const token = get().token
    set({ loading: true })
    try {
      const r = await fetch(`${API_BASE}/api/me`, {
        headers: authHeaders(token),
      })
      if (r.status === 503) {
        set({ backendDown: true, ready: true, loading: false })
        return
      }
      const j = (await r.json()) as MeResp
      if (!j.user && token) localStorage.removeItem(TOKEN_KEY)
      set({
        user: j.user,
        isAdmin: !!j.isAdmin,
        consentOk: !!j.consentOk,
        tosVersion: j.tosVersion,
        providers: j.providers ?? DEFAULT_PROVIDERS,
        token: j.user ? token : null,
        backendDown: false,
        ready: true,
        loading: false,
      })
    } catch {
      // Network error — treat as backend unavailable (don't lock the app).
      set({ backendDown: true, ready: true, loading: false })
    }
  },

  signInOAuth: (p) => {
    window.location.href = `${API_BASE}/api/auth/${p}/start`
  },

  signInBluesky: async () => {
    const acc = activeAccount()
    if (!acc) return 'add a Bluesky account first, then sign in with it'
    try {
      const r = await fetch(`${API_BASE}/api/auth/bluesky`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: acc.service, accessJwt: acc.accessJwt }),
      })
      if (r.status === 503) return 'auth backend not configured yet'
      if (!r.ok) {
        const e = (await r.json().catch(() => ({}))) as { error?: string }
        return e.error ?? 'bluesky sign-in failed'
      }
      const j = (await r.json()) as { token: string }
      localStorage.setItem(TOKEN_KEY, j.token)
      set({ token: j.token })
      await get().refresh()
      return null
    } catch (e) {
      return e instanceof Error ? e.message : 'bluesky sign-in failed'
    }
  },

  agreeConsent: async (over18) => {
    const token = get().token
    if (!token) return false
    const r = await fetch(`${API_BASE}/api/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify({ over18 }),
    })
    if (!r.ok) return false
    await get().refresh()
    return true
  },

  signOut: async () => {
    const token = get().token
    // Clear the local session FIRST so logout is instant and can't be blocked
    // by a slow/failing network call. PROMPTED so the sign-in modal doesn't
    // immediately re-pop. Then best-effort revoke the bearer server-side.
    localStorage.removeItem(TOKEN_KEY)
    localStorage.setItem(PROMPTED_KEY, '1')
    set({
      token: null,
      user: null,
      isAdmin: false,
      consentOk: false,
      authOpen: false,
    })
    if (token) {
      void fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        headers: authHeaders(token),
      }).catch(() => undefined)
    }
  },
}))

/**
 * Whether a gated feature (affinity / automation / add-account) should be
 * open to the current visitor. While the backend is down/unprovisioned we
 * DON'T enforce — the app behaves exactly as before auth existed.
 */
export function useUnlocked(): boolean {
  return useAuth((s) => s.backendDown || (!!s.user && s.consentOk))
}

export function unlockedNow(): boolean {
  const s = useAuth.getState()
  return s.backendDown || (!!s.user && s.consentOk)
}
