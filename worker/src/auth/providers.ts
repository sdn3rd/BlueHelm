// OAuth/OIDC for Google, Yandex, Apple. Each resolves to a normalized
// { sub, email, name } profile. Bluesky is handled separately (it reuses
// the AT-proto session, not a redirect flow).
import { b64url, decodeJwtPayload } from './session'

export type ProviderId = 'google' | 'yandex' | 'apple'

export interface ProviderProfile {
  sub: string
  email: string | null
  name: string | null
}

export interface ProviderEnv {
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  YANDEX_CLIENT_ID?: string
  YANDEX_CLIENT_SECRET?: string
  // Apple "Sign in with Apple" — a Services ID + a key to mint the
  // client-secret JWT (ES256). The private key is the .p8 contents.
  APPLE_CLIENT_ID?: string // Services ID, e.g. app.bluehelm.web
  APPLE_TEAM_ID?: string
  APPLE_KEY_ID?: string
  APPLE_PRIVATE_KEY?: string // PEM PKCS8 (-----BEGIN PRIVATE KEY----- …)
}

export function isConfigured(provider: ProviderId, env: ProviderEnv): boolean {
  switch (provider) {
    case 'google':
      return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    case 'yandex':
      return !!(env.YANDEX_CLIENT_ID && env.YANDEX_CLIENT_SECRET)
    case 'apple':
      return !!(
        env.APPLE_CLIENT_ID &&
        env.APPLE_TEAM_ID &&
        env.APPLE_KEY_ID &&
        env.APPLE_PRIVATE_KEY
      )
  }
}

/** Authorize-endpoint URL to redirect the browser to. */
export function authorizeUrl(
  provider: ProviderId,
  env: ProviderEnv,
  redirectUri: string,
  state: string,
): string {
  switch (provider) {
    case 'google': {
      const p = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID!,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        access_type: 'online',
        prompt: 'select_account',
      })
      return `https://accounts.google.com/o/oauth2/v2/auth?${p}`
    }
    case 'yandex': {
      const p = new URLSearchParams({
        response_type: 'code',
        client_id: env.YANDEX_CLIENT_ID!,
        redirect_uri: redirectUri,
        state,
      })
      return `https://oauth.yandex.com/authorize?${p}`
    }
    case 'apple': {
      const p = new URLSearchParams({
        response_type: 'code',
        response_mode: 'form_post', // Apple POSTs the callback when scope is requested
        client_id: env.APPLE_CLIENT_ID!,
        redirect_uri: redirectUri,
        scope: 'name email',
        state,
      })
      return `https://appleid.apple.com/auth/authorize?${p}`
    }
  }
}

/** Exchange the authorization code for a normalized profile. */
export async function exchangeCode(
  provider: ProviderId,
  env: ProviderEnv,
  code: string,
  redirectUri: string,
): Promise<ProviderProfile> {
  switch (provider) {
    case 'google':
      return exchangeGoogle(env, code, redirectUri)
    case 'yandex':
      return exchangeYandex(env, code, redirectUri)
    case 'apple':
      return exchangeApple(env, code, redirectUri)
  }
}

async function exchangeGoogle(
  env: ProviderEnv,
  code: string,
  redirectUri: string,
): Promise<ProviderProfile> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  if (!r.ok) throw new Error(`google token ${r.status}: ${await r.text()}`)
  const j = await r.json<{ id_token?: string }>()
  const claims = j.id_token
    ? decodeJwtPayload<{ sub?: string; email?: string; name?: string }>(
        j.id_token,
      )
    : null
  if (!claims?.sub) throw new Error('google: no subject in id_token')
  return {
    sub: claims.sub,
    email: claims.email ?? null,
    name: claims.name ?? null,
  }
}

async function exchangeYandex(
  env: ProviderEnv,
  code: string,
  redirectUri: string,
): Promise<ProviderProfile> {
  const tok = await fetch('https://oauth.yandex.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: env.YANDEX_CLIENT_ID!,
      client_secret: env.YANDEX_CLIENT_SECRET!,
      redirect_uri: redirectUri,
    }),
  })
  if (!tok.ok) throw new Error(`yandex token ${tok.status}: ${await tok.text()}`)
  const { access_token } = await tok.json<{ access_token?: string }>()
  if (!access_token) throw new Error('yandex: no access_token')
  const info = await fetch('https://login.yandex.ru/info?format=json', {
    headers: { Authorization: `OAuth ${access_token}` },
  })
  if (!info.ok) throw new Error(`yandex info ${info.status}: ${await info.text()}`)
  const u = await info.json<{
    id?: string
    default_email?: string
    real_name?: string
    display_name?: string
    login?: string
  }>()
  if (!u.id) throw new Error('yandex: no id')
  return {
    sub: u.id,
    email: u.default_email ?? null,
    name: u.real_name ?? u.display_name ?? u.login ?? null,
  }
}

async function exchangeApple(
  env: ProviderEnv,
  code: string,
  redirectUri: string,
): Promise<ProviderProfile> {
  const clientSecret = await appleClientSecret(env)
  const r = await fetch('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: env.APPLE_CLIENT_ID!,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    }),
  })
  if (!r.ok) throw new Error(`apple token ${r.status}: ${await r.text()}`)
  const j = await r.json<{ id_token?: string }>()
  const claims = j.id_token
    ? decodeJwtPayload<{ sub?: string; email?: string }>(j.id_token)
    : null
  if (!claims?.sub) throw new Error('apple: no subject in id_token')
  // Apple only returns the name in the form_post body on FIRST login; the
  // caller passes it through separately. Email may be a private relay.
  return { sub: claims.sub, email: claims.email ?? null, name: null }
}

/** Mint Apple's client-secret: an ES256 JWT signed with the .p8 key. */
async function appleClientSecret(env: ProviderEnv): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'ES256', kid: env.APPLE_KEY_ID! }
  const payload = {
    iss: env.APPLE_TEAM_ID!,
    iat: now,
    exp: now + 60 * 60, // max 6 months; an hour is plenty per-request
    aud: 'https://appleid.apple.com',
    sub: env.APPLE_CLIENT_ID!,
  }
  const enc = new TextEncoder()
  const signingInput = `${b64url(enc.encode(JSON.stringify(header)))}.${b64url(
    enc.encode(JSON.stringify(payload)),
  )}`
  const key = await importApplePrivateKey(env.APPLE_PRIVATE_KEY!)
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      enc.encode(signingInput),
    ),
  )
  // WebCrypto already returns the raw R||S signature ES256 expects.
  return `${signingInput}.${b64url(sig)}`
}

async function importApplePrivateKey(pem: string): Promise<CryptoKey> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '')
  const der = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0))
  return crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
}
