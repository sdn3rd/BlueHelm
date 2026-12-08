/**
 * Guards for the stateless proxy. The browser hands us a `service` (PDS /
 * AppView URL) and a `path` (XRPC method) to forward to. Both are
 * caller-supplied, so we validate them to stop the worker being used as an
 * open SSRF relay or to traverse outside the /xrpc/ namespace.
 */

// Known AT Protocol infrastructure. Self-hosted PDSes can be added via the
// ALLOWED_SERVICE_SUFFIXES env (comma-separated host suffixes).
const DEFAULT_SUFFIXES = [
  'bsky.social',
  'bsky.network', // *.host.bsky.network, *.bsky.network
  'bsky.app', // public.api.bsky.app, api.bsky.app
  'bsky.chat',
]

function isPrivateHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.includes(':')) return true // IPv6 literal — disallow
  // raw IPv4 literal — a real PDS uses a hostname, so block all literals
  // (covers loopback / RFC1918 / link-local / metadata 169.254.169.254)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true
  return false
}

/** Returns an error string if the service URL is not allowed, else null. */
export function validateService(
  service: unknown,
  extraSuffixes?: string,
): string | null {
  if (typeof service !== 'string' || !service) return 'service required'
  let u: URL
  try {
    u = new URL(service)
  } catch {
    return 'service is not a valid URL'
  }
  if (u.protocol !== 'https:') return 'service must be https'
  if (u.port && u.port !== '443') return 'service port not allowed'
  if (u.username || u.password) return 'service must not embed credentials'
  if (isPrivateHost(u.hostname)) return 'service host not allowed'
  const suffixes = [
    ...DEFAULT_SUFFIXES,
    ...(extraSuffixes
      ? extraSuffixes.split(',').map((s) => s.trim()).filter(Boolean)
      : []),
  ]
  const ok = suffixes.some(
    (s) => u.hostname === s || u.hostname.endsWith('.' + s),
  )
  return ok ? null : 'service host not in allowlist'
}

// Media (image / video) CDN hosts the browser can't fetch directly because
// they send no CORS headers. The /api/media endpoint re-fetches server-side
// and re-emits with our CORS so the bytes can be cached in IndexedDB.
const MEDIA_HOST_SUFFIXES = ['cdn.bsky.app', 'video.bsky.app', 'video.cdn.bsky.app']

/** Returns an error string if the media URL is not an allowed CDN, else null. */
export function validateMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return 'url required'
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return 'url is not valid'
  }
  if (u.protocol !== 'https:') return 'url must be https'
  if (u.port && u.port !== '443') return 'url port not allowed'
  if (u.username || u.password) return 'url must not embed credentials'
  if (isPrivateHost(u.hostname)) return 'url host not allowed'
  const ok = MEDIA_HOST_SUFFIXES.some(
    (s) => u.hostname === s || u.hostname.endsWith('.' + s),
  )
  return ok ? null : 'url host not in media allowlist'
}

// The method part (before any "?") must be a bare NSID under a known
// namespace — no slash / dot-dot, so the caller can't escape /xrpc/. The
// query part (after "?") may carry at:// URIs etc, so slashes are fine there
// since they can't alter the path.
const NSID_RE = /^(com\.atproto|app\.bsky|chat\.bsky)\.[a-zA-Z0-9.]+$/

/** Returns an error string if the XRPC path is not allowed, else null. */
export function validatePath(path: unknown): string | null {
  if (typeof path !== 'string' || !path) return 'path required'
  const q = path.indexOf('?')
  const nsid = q === -1 ? path : path.slice(0, q)
  if (nsid.includes('/') || nsid.includes('..')) return 'path is invalid'
  if (!NSID_RE.test(nsid)) return 'path is not an allowed XRPC method'
  // Query may carry at:// URIs (slashes OK); reject only whitespace + fragment.
  if (q !== -1 && /[\s#]/.test(path.slice(q + 1))) return 'path query is invalid'
  return null
}
