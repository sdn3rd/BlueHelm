import { api, withFreshAccess } from './client'
import { getCachedPost, upsertPost } from '../cache/db'
import { activeAccount } from '../store/accounts'

const BATCH = 25
// 30 days. Hydrated AppView posts shouldn't expire mid-session — the
// gallery / likers / lightbox all read these. Eviction is a user
// action (Settings → wipe local data) not a rolling TTL.
const TTL_MS = 30 * 24 * 60 * 60 * 1000

interface HydratedPost {
  uri: string
  cid: string
  author: {
    did: string
    handle: string
    displayName?: string
    avatar?: string
    labels?: { val: string }[]
  }
  record: {
    text?: string
    reply?: { parent?: { uri?: string }; root?: { uri?: string } }
    /** Self-labels (`!hide`/`porn`/`sexual`/etc) the author attached at
     *  post-create time. */
    labels?: { values?: { val: string }[] }
  }
  /** AppView aggregate labels (mod + author + post). */
  labels?: { val: string }[]
  embed?: Record<string, unknown>
  indexedAt: string
  likeCount?: number
  repostCount?: number
  replyCount?: number
}

/**
 * Hydrate a list of post URIs by batching com.atproto.repo.getPosts (25
 * URIs per call) through the active account's session and writing each
 * resulting AppView post into db.posts. Skips entries already cached
 * within TTL_MS so repeated views are cheap.
 */
export async function hydratePostUris(uris: string[]): Promise<Map<string, HydratedPost>> {
  const out = new Map<string, HydratedPost>()
  if (uris.length === 0) return out

  const acc = activeAccount()
  if (!acc) return out

  // Pull anything we have cached + fresh first.
  const need: string[] = []
  const now = Date.now()
  for (const u of uris) {
    const c = await getCachedPost(u)
    if (c && now - c.fetched_at < TTL_MS) {
      out.set(u, c.value as unknown as HydratedPost)
    } else {
      need.push(u)
    }
  }
  if (need.length === 0) return out

  // Batch the rest.
  for (let i = 0; i < need.length; i += BATCH) {
    const slice = need.slice(i, i + BATCH)
    const qs = slice.map((u) => 'uris=' + encodeURIComponent(u)).join('&')
    try {
      const resp = await withFreshAccess(acc.id, () =>
        api.xrpc<{ posts?: HydratedPost[] }>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.feed.getPosts?${qs}`,
        }),
      )
      for (const p of resp.posts ?? []) {
        out.set(p.uri, p)
        const at = parseAt(p.uri)
        if (at) {
          await upsertPost({
            uri: p.uri,
            cid: p.cid,
            did: at.did,
            rkey: at.rkey,
            value: p as unknown as Record<string, unknown>,
            fetched_at: now,
          })
        }
      }
    } catch {
      // ignore, partial hydration is fine
    }
  }
  return out
}

function parseAt(uri: string): { did: string; rkey: string } | null {
  const m = uri.match(/^at:\/\/([^/]+)\/[^/]+\/([^/]+)$/)
  if (!m) return null
  return { did: m[1], rkey: m[2] }
}

export type { HydratedPost }
