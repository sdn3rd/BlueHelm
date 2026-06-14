// Opaque bearer session tokens (stored in D1) + HMAC-signed OAuth `state`
// for CSRF protection on the redirect flow. WebCrypto only — no deps.

const enc = new TextEncoder()
const dec = new TextDecoder()

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64urlToBytes(s: string): Uint8Array {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = t.length % 4 ? 4 - (t.length % 4) : 0
  const bin = atob(t + '='.repeat(pad))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** A url-safe random token (default 32 bytes). */
export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return b64url(a)
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/** Sign a small JSON payload as `body.sig` (both base64url). Used for the
 *  short-lived OAuth `state` so a forged callback can't ride in. */
export async function signState(secret: string, payload: object): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)))
  const key = await hmacKey(secret)
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, enc.encode(body)),
  )
  return `${body}.${b64url(sig)}`
}

export async function verifyState<T = unknown>(
  secret: string,
  token: string,
  maxAgeMs = 10 * 60_000,
): Promise<T | null> {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const key = await hmacKey(secret)
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    b64urlToBytes(sig),
    enc.encode(body),
  )
  if (!ok) return null
  try {
    const payload = JSON.parse(dec.decode(b64urlToBytes(body))) as T & {
      iat?: number
    }
    if (payload.iat && Date.now() - payload.iat > maxAgeMs) return null
    return payload
  } catch {
    return null
  }
}

/** Decode (without verifying) a JWT's payload — fine for id_tokens we
 *  receive directly from the provider's token endpoint over TLS. */
export function decodeJwtPayload<T = Record<string, unknown>>(
  jwt: string,
): T | null {
  const parts = jwt.split('.')
  if (parts.length < 2) return null
  try {
    return JSON.parse(dec.decode(b64urlToBytes(parts[1]))) as T
  } catch {
    return null
  }
}
