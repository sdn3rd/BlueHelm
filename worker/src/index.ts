import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { authApp, type AuthEnv } from './auth/routes'
import { validatePath, validateService, validateMediaUrl } from './proxyGuard'

type Env = AuthEnv & {
  DEFAULT_SERVICE: string
  /** Optional extra comma-separated host suffixes for self-hosted PDSes. */
  ALLOWED_SERVICE_SUFFIXES?: string
}

const app = new Hono<{ Bindings: Env }>()

// CORS locked to the app's own origins (prod + Pages previews + local dev) —
// no longer a wildcard. Other sites can't drive this proxy from a browser.
function corsOrigin(origin: string): string {
  if (origin === 'https://bluehelm.app' || origin === 'https://www.bluehelm.app') {
    return origin
  }
  if (/^https:\/\/([a-z0-9-]+\.)?(bluehelm|nullview)\.pages\.dev$/.test(origin))
    return origin
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return origin
  return ''
}
app.use(
  '*',
  cors({
    origin: (o) => corsOrigin(o),
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: [
      'Authorization',
      'Content-Type',
      'x-bluehelm-service',
      'x-bluehelm-jwt',
    ],
  }),
)

// Identity + consent + admin (D1-backed). 503s cleanly until D1 is bound,
// so the stateless proxy below keeps working before auth is provisioned.
app.route('/', authApp())

app.get('/api/health', (c) =>
  c.json({ ok: true, service: c.env.DEFAULT_SERVICE, stateless: true }),
)

// ─────────── auth proxy ───────────
// Forwards createSession / refreshSession to the user's PDS. We don't store
// any session material here — JWTs round-trip back to the browser.

app.post('/api/auth/login', async (c) => {
  const { service, identifier, password, authFactorToken } = await c.req.json<{
    service: string
    identifier: string
    password: string
    authFactorToken?: string
  }>()
  if (!service || !identifier || !password) {
    return c.json({ error: 'service, identifier, password required' }, 400)
  }
  const bad = validateService(service, c.env.ALLOWED_SERVICE_SUFFIXES)
  if (bad) return c.json({ error: bad }, 400)
  const r = await fetch(`${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, authFactorToken }),
  })
  const text = await r.text()
  return new Response(text, {
    status: r.status,
    headers: { 'Content-Type': 'application/json' },
  })
})

app.post('/api/auth/refresh', async (c) => {
  const { service, refreshJwt } = await c.req.json<{
    service: string
    refreshJwt: string
  }>()
  if (!service || !refreshJwt) {
    return c.json({ error: 'service, refreshJwt required' }, 400)
  }
  const bad = validateService(service, c.env.ALLOWED_SERVICE_SUFFIXES)
  if (bad) return c.json({ error: bad }, 400)
  const r = await fetch(`${service}/xrpc/com.atproto.server.refreshSession`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${refreshJwt}` },
  })
  const text = await r.text()
  return new Response(text, {
    status: r.status,
    headers: { 'Content-Type': 'application/json' },
  })
})

// ─────────── write proxy ───────────
// Generic proxy for authenticated XRPC calls so the browser doesn't need to
// expose the user's PDS to CORS. The browser sends { service, accessJwt,
// path, body } — worker forwards to <service>/xrpc/<path> with bearer auth.
// service + path are validated (no SSRF / no namespace escape).

app.post('/api/xrpc', async (c) => {
  const { service, accessJwt, path, body, method, atprotoProxy } =
    await c.req.json<{
      service: string
      accessJwt: string
      path: string
      body?: unknown
      method?: 'POST' | 'GET'
      /** When the lexicon lives on a separate atproto service (e.g.
       *  `chat.bsky.*` on `did:web:api.bsky.chat#bsky_chat`) the PDS
       *  needs the `Atproto-Proxy` header to know where to forward.
       *  We pass it through verbatim. */
      atprotoProxy?: string
    }>()
  if (!service || !accessJwt || !path) {
    return c.json({ error: 'service, accessJwt, path required' }, 400)
  }
  const badService = validateService(service, c.env.ALLOWED_SERVICE_SUFFIXES)
  if (badService) return c.json({ error: badService }, 400)
  const badPath = validatePath(path)
  if (badPath) return c.json({ error: badPath }, 400)
  const m = method ?? 'POST'
  const url = `${service}/xrpc/${path}`
  const r = await fetch(url, {
    method: m,
    headers: {
      Authorization: `Bearer ${accessJwt}`,
      ...(m === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(atprotoProxy ? { 'Atproto-Proxy': atprotoProxy } : {}),
    },
    body: m === 'POST' && body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  return new Response(text, {
    status: r.status,
    headers: { 'Content-Type': 'application/json' },
  })
})

// ─────────── blob upload proxy ───────────
// POST /api/blob — forwards raw bytes to com.atproto.repo.uploadBlob.
app.post('/api/blob', async (c) => {
  const service = c.req.header('x-bluehelm-service')
  const jwt = c.req.header('x-bluehelm-jwt')
  const ct = c.req.header('content-type') ?? 'application/octet-stream'
  if (!service || !jwt) {
    return c.json({ error: 'x-bluehelm-service + x-bluehelm-jwt required' }, 400)
  }
  const bad = validateService(service, c.env.ALLOWED_SERVICE_SUFFIXES)
  if (bad) return c.json({ error: bad }, 400)
  const bytes = await c.req.arrayBuffer()
  const r = await fetch(`${service}/xrpc/com.atproto.repo.uploadBlob`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': ct },
    body: bytes,
  })
  const text = await r.text()
  return new Response(text, {
    status: r.status,
    headers: { 'Content-Type': 'application/json' },
  })
})

// ─────────── media proxy ───────────
// GET /api/media?url=<cdn url> — server-side fetch of a Bluesky image/video
// CDN asset (which sends no CORS headers), re-emitted with our CORS so the
// browser can read the bytes and cache them in IndexedDB. Host-allowlisted
// to the bsky CDNs; no SSRF surface. Range requests pass through for video.
app.get('/api/media', async (c) => {
  const url = c.req.query('url')
  const bad = validateMediaUrl(url)
  if (bad) return c.json({ error: bad }, 400)
  const range = c.req.header('range')
  const upstream = await fetch(url as string, {
    headers: range ? { Range: range } : {},
    // Don't forward cookies / auth; this is public CDN content.
    redirect: 'follow',
  })
  const headers = new Headers()
  const ct = upstream.headers.get('content-type')
  if (ct) headers.set('Content-Type', ct)
  const cl = upstream.headers.get('content-length')
  if (cl) headers.set('Content-Length', cl)
  const cr = upstream.headers.get('content-range')
  if (cr) headers.set('Content-Range', cr)
  const ar = upstream.headers.get('accept-ranges')
  if (ar) headers.set('Accept-Ranges', ar)
  // Long cache — these URLs are content-addressed (immutable).
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  return new Response(upstream.body, { status: upstream.status, headers })
})

app.notFound((c) => c.json({ error: 'not found' }, 404))

export default {
  fetch: app.fetch.bind(app),
}
