import { Hono } from 'hono'
import {
  getSessionUser,
  createSession,
  deleteSession,
  upsertUser,
  recordConsent,
  latestConsent,
  listUsers,
  listConsents,
  type UserRow,
} from './db'
import { signState, verifyState } from './session'
import {
  authorizeUrl,
  exchangeCode,
  isConfigured,
  type ProviderId,
  type ProviderEnv,
} from './providers'

/** Which sign-in methods are actually usable right now. Bluesky needs no
 *  config; the OAuth providers appear only once their secrets are set —
 *  so the UI never shows a dead button (e.g. Apple before you've set up
 *  the developer account). */
function configuredProviders(env: ProviderEnv) {
  return {
    bluesky: true,
    google: isConfigured('google', env),
    yandex: isConfigured('yandex', env),
    apple: isConfigured('apple', env),
  }
}

export type AuthEnv = ProviderEnv & {
  DB?: D1Database
  SESSION_SECRET?: string
  ADMIN_EMAIL?: string
  /** Where the OAuth callback bounces the browser back to. */
  APP_ORIGIN?: string
  /** Current ToS version consent is recorded against. */
  TOS_VERSION?: string
}

const TOS_VERSION_FALLBACK = '2026-06-13'
const APP_ORIGIN_FALLBACK = 'https://bluehelm.app'
const PROVIDERS: ProviderId[] = ['google', 'yandex', 'apple']

type Ctx = { Bindings: AuthEnv }

/** Identity + consent endpoints. Mounted onto the main worker. Every
 *  endpoint 503s cleanly when D1 isn't bound, so the worker keeps
 *  deploying before the auth backend is provisioned. */
export function authApp() {
  const a = new Hono<Ctx>()

  const db = (c: { env: AuthEnv }) => c.env.DB ?? null
  const bearer = (c: { req: { header: (k: string) => string | undefined } }) => {
    const h = c.req.header('Authorization') ?? ''
    return h.startsWith('Bearer ') ? h.slice(7) : null
  }
  const appOrigin = (c: { env: AuthEnv }) => c.env.APP_ORIGIN ?? APP_ORIGIN_FALLBACK
  const tos = (c: { env: AuthEnv }) => c.env.TOS_VERSION ?? TOS_VERSION_FALLBACK
  const isAdmin = (c: { env: AuthEnv }, u: UserRow | null) =>
    !!(
      u?.email &&
      c.env.ADMIN_EMAIL &&
      u.email.toLowerCase() === c.env.ADMIN_EMAIL.toLowerCase()
    )

  async function currentUser(c: {
    env: AuthEnv
    req: { header: (k: string) => string | undefined }
  }): Promise<UserRow | null> {
    const d = db(c)
    const t = bearer(c)
    if (!d || !t) return null
    return getSessionUser(d, t)
  }

  // ── identity ──
  a.get('/api/me', async (c) => {
    const d = db(c)
    if (!d) return c.json({ error: 'auth backend not configured' }, 503)
    const u = await currentUser(c)
    if (!u)
      return c.json({
        user: null,
        tosVersion: tos(c),
        providers: configuredProviders(c.env),
      })
    const consent = await latestConsent(d, u.id)
    const consentOk =
      !!consent && consent.over18 === 1 && consent.tos_version === tos(c)
    return c.json({
      user: {
        id: u.id,
        provider: u.provider,
        email: u.email,
        handle: u.handle,
        displayName: u.display_name,
      },
      isAdmin: isAdmin(c, u),
      consentOk,
      consent: consent
        ? {
            tosVersion: consent.tos_version,
            over18: consent.over18 === 1,
            agreedAt: consent.agreed_at,
          }
        : null,
      tosVersion: tos(c),
      providers: configuredProviders(c.env),
    })
  })

  a.post('/api/auth/logout', async (c) => {
    const d = db(c)
    const t = bearer(c)
    if (d && t) await deleteSession(d, t)
    return c.json({ ok: true })
  })

  // ── consent (ToS + 18+) ──
  a.post('/api/consent', async (c) => {
    const d = db(c)
    if (!d) return c.json({ error: 'auth backend not configured' }, 503)
    const u = await currentUser(c)
    if (!u) return c.json({ error: 'not signed in' }, 401)
    const body = await c.req
      .json<{ over18?: boolean }>()
      .catch(() => ({ over18: false }))
    if (!body.over18) return c.json({ error: 'must confirm 18+' }, 400)
    await recordConsent(d, {
      user_id: u.id,
      tos_version: tos(c),
      over18: true,
      ip: c.req.header('CF-Connecting-IP') ?? null,
      user_agent: c.req.header('User-Agent') ?? null,
    })
    return c.json({ ok: true, tosVersion: tos(c) })
  })

  // ── Bluesky (no redirect — verify the AT-proto session directly) ──
  a.post('/api/auth/bluesky', async (c) => {
    const d = db(c)
    if (!d) return c.json({ error: 'auth backend not configured' }, 503)
    const { service, accessJwt } = await c.req
      .json<{ service?: string; accessJwt?: string }>()
      .catch(() => ({}) as { service?: string; accessJwt?: string })
    if (!service || !accessJwt)
      return c.json({ error: 'service + accessJwt required' }, 400)
    const r = await fetch(`${service}/xrpc/com.atproto.server.getSession`, {
      headers: { Authorization: `Bearer ${accessJwt}` },
    })
    if (!r.ok) return c.json({ error: 'bluesky session invalid' }, 401)
    const s = await r.json<{ did?: string; handle?: string; email?: string }>()
    if (!s.did) return c.json({ error: 'no did in session' }, 401)
    const u = await upsertUser(d, {
      provider: 'bluesky',
      provider_sub: s.did,
      handle: s.handle ?? null,
      email: s.email ?? null,
      display_name: s.handle ?? null,
    })
    const token = await createSession(d, u.id)
    return c.json({
      token,
      user: { id: u.id, provider: 'bluesky', email: u.email, handle: u.handle },
    })
  })

  // ── OAuth redirect providers ──
  a.get('/api/auth/:provider/start', async (c) => {
    const provider = c.req.param('provider') as ProviderId
    if (!PROVIDERS.includes(provider))
      return c.json({ error: 'unknown provider' }, 404)
    if (!c.env.SESSION_SECRET)
      return c.json({ error: 'auth not configured (SESSION_SECRET)' }, 503)
    if (!isConfigured(provider, c.env))
      return c.json({ error: `${provider} not configured` }, 503)
    const redirectUri =
      new URL(c.req.url).origin + `/api/auth/${provider}/callback`
    const state = await signState(c.env.SESSION_SECRET, {
      p: provider,
      n: crypto.randomUUID(),
      iat: Date.now(),
    })
    return c.redirect(authorizeUrl(provider, c.env, redirectUri, state))
  })

  // GET (google/yandex) or POST form_post (apple)
  a.all('/api/auth/:provider/callback', async (c) => {
    const provider = c.req.param('provider') as ProviderId
    const d = db(c)
    const fail = (msg: string) =>
      c.redirect(`${appOrigin(c)}/#auth_error=${encodeURIComponent(msg)}`)
    if (!PROVIDERS.includes(provider)) return fail('unknown provider')
    if (!d) return fail('auth backend not configured')
    if (!c.env.SESSION_SECRET) return fail('auth not configured')

    let code: string | null
    let state: string | null
    if (c.req.method === 'POST') {
      const form = await c.req.parseBody()
      code = (form.code as string) ?? null
      state = (form.state as string) ?? null
    } else {
      code = c.req.query('code') ?? null
      state = c.req.query('state') ?? null
    }
    if (!code || !state) return fail('missing code/state')
    const st = await verifyState<{ p: string }>(c.env.SESSION_SECRET, state)
    if (!st || st.p !== provider) return fail('bad state')

    const redirectUri =
      new URL(c.req.url).origin + `/api/auth/${provider}/callback`
    try {
      const profile = await exchangeCode(provider, c.env, code, redirectUri)
      const u = await upsertUser(d, {
        provider,
        provider_sub: profile.sub,
        email: profile.email,
        display_name: profile.name,
      })
      const token = await createSession(d, u.id)
      return c.redirect(`${appOrigin(c)}/#auth=${encodeURIComponent(token)}`)
    } catch (e) {
      return fail(e instanceof Error ? e.message : 'oauth failed')
    }
  })

  // ── admin (gated by the ADMIN_EMAIL secret — never exposed to client) ──
  async function requireAdmin(c: {
    env: AuthEnv
    req: { header: (k: string) => string | undefined }
    json: (o: unknown, s?: number) => Response
  }): Promise<UserRow | Response> {
    const d = db(c)
    if (!d) return c.json({ error: 'auth backend not configured' }, 503)
    const u = await currentUser(c)
    if (!u) return c.json({ error: 'not signed in' }, 401)
    if (!isAdmin(c, u)) return c.json({ error: 'forbidden' }, 403)
    return u
  }

  a.get('/api/admin/users', async (c) => {
    const g = await requireAdmin(c)
    if (g instanceof Response) return g
    return c.json({ users: await listUsers(c.env.DB!) })
  })

  a.get('/api/admin/consents', async (c) => {
    const g = await requireAdmin(c)
    if (g instanceof Response) return g
    return c.json({ consents: await listConsents(c.env.DB!) })
  })

  return a
}
