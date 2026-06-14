import { api, withFreshAccess } from './client'
import {
  getCachedProfileByDid,
  upsertProfile,
} from '../cache/db'
import { activeAccount } from '../store/accounts'

const BATCH = 25
const TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7d

export interface ActorProfileLite {
  did: string
  handle: string
  displayName?: string
  avatar?: string
  /** True when AppView returned nothing for this DID — the account is
   *  gone, deactivated, or otherwise unreachable. */
  missing?: boolean
}

interface GetProfilesResp {
  profiles?: Array<{
    did: string
    handle: string
    displayName?: string
    avatar?: string
    description?: string
  }>
}

/**
 * Batched `app.bsky.actor.getProfiles` for a set of DIDs. Caches each
 * profile into db.profiles with a 7-day TTL. Hits AppView only for
 * DIDs we don't have cached fresh.
 *
 * Anything AppView won't resolve gets a `{ missing: true }` placeholder
 * row (cached to db.profiles too, so the UI can render "no longer
 * exists" without re-asking every time).
 */
export async function hydrateActors(
  dids: string[],
): Promise<Map<string, ActorProfileLite>> {
  const out = new Map<string, ActorProfileLite>()
  if (dids.length === 0) return out
  const acc = activeAccount()
  if (!acc) return out

  const now = Date.now()
  const need: string[] = []
  for (const d of Array.from(new Set(dids))) {
    const cached = await getCachedProfileByDid(d)
    if (cached && now - cached.fetched_at < TTL_MS) {
      const v = cached.profile as Record<string, unknown> | null
      if (!v) {
        out.set(d, { did: d, handle: cached.handle, missing: true })
      } else {
        out.set(d, {
          did: d,
          handle: typeof v.handle === 'string' ? v.handle : cached.handle,
          displayName: typeof v.displayName === 'string' ? v.displayName : undefined,
          avatar: typeof v.avatar === 'string' ? v.avatar : undefined,
        })
      }
    } else {
      need.push(d)
    }
  }
  if (need.length === 0) return out

  for (let i = 0; i < need.length; i += BATCH) {
    const slice = need.slice(i, i + BATCH)
    const qs = slice.map((d) => 'actors=' + encodeURIComponent(d)).join('&')
    let resp: GetProfilesResp | null = null
    let batchFailed = false
    try {
      resp = await withFreshAccess(acc.id, () =>
        api.xrpc<GetProfilesResp>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.actor.getProfiles?${qs}`,
        }),
      )
    } catch (e) {
      // ignore — we'll mark them missing below. Log the full DIDs (not
      // handles): a handle can change, but the DID is stable, so this is
      // the only identifier that stays traceable across a rename.
      batchFailed = true
      console.warn(
        `[hydrateActors] getProfiles request failed for ${slice.length} did(s): ${slice.join(', ')}`,
        e,
      )
    }
    const found = new Set<string>()
    for (const p of resp?.profiles ?? []) {
      if (!p?.did) continue
      found.add(p.did)
      out.set(p.did, {
        did: p.did,
        handle: p.handle ?? '',
        displayName: p.displayName,
        avatar: p.avatar,
      })
      await upsertProfile({
        did: p.did,
        handle: p.handle ?? '',
        uri: '',
        profile: p as unknown as Record<string, unknown>,
        fetched_at: now,
      }).catch(() => undefined)
    }
    for (const d of slice) {
      if (found.has(d)) continue
      // Only when the request itself succeeded — otherwise the batch-failure
      // warning above already named these DIDs. Log the full DID so a "no
      // longer resolves" account stays identifiable even after a rename.
      if (!batchFailed) {
        console.warn(`[hydrateActors] AppView returned no profile for ${d} — marking missing`)
      }
      out.set(d, { did: d, handle: d, missing: true })
      await upsertProfile({
        did: d,
        handle: d,
        uri: '',
        profile: null,
        fetched_at: now,
      }).catch(() => undefined)
    }
  }
  return out
}
