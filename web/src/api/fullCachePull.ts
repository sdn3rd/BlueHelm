import {
  appendDeleted,
  cachedRkeySet,
  countCached,
  deleteCachedRecords,
  getCachedRecord,
  getManifest,
  putManifest,
  upsertRecords,
  type CachedRecordRow,
  type DeletedRecordRow,
} from '../cache/db'
import { activeAccount } from '../store/accounts'
import { api, withFreshAccess } from './client'
import { COLLECTIONS, type CollectionKey } from './pull'

const PAGE_LIMIT = 100

interface ListRecordsResp {
  records?: Array<{
    uri: string
    cid?: string
    value: Record<string, unknown>
  }>
  cursor?: string
}

export interface FullPullProgress {
  collection: CollectionKey
  pulled: number
  cachedTotal: number
  deletedThisWalk: number
  /** True once this collection's full walk reached cursor-end. */
  completed: boolean
  error?: string
}

interface ProfileForTotals {
  postsCount?: number
  followsCount?: number
}

const PRIORITY: CollectionKey[] = [
  'posts',
  'reposts',
  'likes',
  'follows',
  'blocks',
  'lists',
  'packs',
  'feeds',
]

/**
 * Walk one collection of `targetDid`'s repo from cursor=null all the way
 * to cursor-end, IGNORING the cached tip. Tracks every rkey seen during
 * the walk; at the end, diffs against the cached set and records any
 * "cached but not seen" rows in deleted_records so the gallery can drop
 * items the PDS no longer returns. Writes the pull_manifest with
 * completed=true on success.
 *
 * Use this when you want a guaranteed-complete cache. The everyday
 * autoSync path stays incremental for cheapness.
 *
 * `skipRef` lets the caller mark a collection skipped mid-walk — the
 * loop checks it between pages and bails out as if the user hit ✕.
 */
export async function fullPullCollection(opts: {
  targetHandle: string
  targetDid: string
  collection: CollectionKey
  knownTotal?: number | null
  signal?: AbortSignal
  skipRef?: { current: boolean }
  onProgress?: (p: FullPullProgress) => void
}): Promise<FullPullProgress> {
  const acc = activeAccount()
  if (!acc) {
    return {
      collection: opts.collection,
      pulled: 0,
      cachedTotal: 0,
      deletedThisWalk: 0,
      completed: false,
      error: 'no active account',
    }
  }
  const handle = opts.targetHandle.toLowerCase()
  const nsid = COLLECTIONS[opts.collection]
  const seen = new Set<string>()
  // Resume support: if a previous walk was interrupted (tab close,
  // skip, abort), the manifest carries the lastCursor we consumed.
  // Pick up there instead of starting from the top.
  const prior = await getManifest(handle, nsid)
  let cursor: string | undefined =
    prior && !prior.completed && prior.lastCursor
      ? prior.lastCursor
      : undefined
  let pulled = 0

  while (true) {
    if (opts.signal?.aborted) {
      return reportPartial('aborted')
    }
    if (opts.skipRef?.current) {
      return reportPartial('skipped')
    }
    const qs = new URLSearchParams({
      repo: opts.targetDid,
      collection: nsid,
      limit: String(PAGE_LIMIT),
    })
    if (cursor) qs.set('cursor', cursor)
    let resp: ListRecordsResp
    try {
      resp = await withFreshAccess(acc.id, () =>
        api.xrpc<ListRecordsResp>({
          accountId: acc.id,
          method: 'GET',
          path: `com.atproto.repo.listRecords?${qs.toString()}`,
        }),
      )
    } catch (err) {
      return reportPartial(err instanceof Error ? err.message : String(err))
    }
    const rows: CachedRecordRow[] = []
    for (const r of resp.records ?? []) {
      const rkey = rkeyFromUri(r.uri)
      if (!rkey) continue
      seen.add(rkey)
      rows.push({
        handle,
        collection: nsid,
        rkey,
        cid: r.cid ?? null,
        uri: r.uri,
        value: r.value,
        fetched_at: Date.now(),
      })
    }
    if (rows.length > 0) {
      await upsertRecords(rows)
      pulled += rows.length
    }
    cursor = resp.cursor
    // Persist resume cursor after EVERY page so a tab close /
    // refresh / abort can pick up where we left off.
    await putManifest({
      id: `${handle}|${nsid}`,
      handle,
      collection: nsid,
      lastFullWalkAt: prior?.lastFullWalkAt ?? null,
      completed: false,
      totalKnown: opts.knownTotal ?? prior?.totalKnown ?? null,
      totalCached: await countCached(handle, nsid),
      deletedThisWalk: prior?.deletedThisWalk ?? 0,
      lastCursor: cursor ?? null,
      lastCursorAt: Date.now(),
    })
    opts.onProgress?.({
      collection: opts.collection,
      pulled,
      cachedTotal: await countCached(handle, nsid),
      deletedThisWalk: 0,
      completed: false,
    })
    if (!cursor) break
  }

  // Walk reached cursor-end. Diff cached vs seen → deletions.
  const cached = await cachedRkeySet(handle, nsid)
  const deletedRkeys: string[] = []
  for (const k of cached) {
    if (!seen.has(k)) deletedRkeys.push(k)
  }
  if (deletedRkeys.length > 0) {
    const ts = Date.now()
    // Keep the last-seen value of records no longer present so the gallery
    // can mark them as gone rather than showing stale/empty cards. (We could
    // keep the live `records` rows and just flip a flag, but a clean
    // separation keeps the gallery's "no-longer-available" view simple.)
    const toLog: DeletedRecordRow[] = []
    for (const rkey of deletedRkeys) {
      const row = await getCachedRecord(handle, nsid, rkey)
      if (!row) continue
      toLog.push({
        id: `${handle}|${nsid}|${rkey}`,
        handle,
        collection: nsid,
        rkey,
        uri: row.uri,
        cid: row.cid,
        value: row.value,
        noticedAt: ts,
      })
    }
    await appendDeleted(toLog)
    await deleteCachedRecords(handle, nsid, deletedRkeys)
  }

  const cachedTotal = await countCached(handle, nsid)
  await putManifest({
    id: `${handle}|${nsid}`,
    handle,
    collection: nsid,
    lastFullWalkAt: Date.now(),
    completed: true,
    totalKnown: opts.knownTotal ?? null,
    totalCached: cachedTotal,
    deletedThisWalk: deletedRkeys.length,
    lastCursor: null,
    lastCursorAt: null,
  })
  const final: FullPullProgress = {
    collection: opts.collection,
    pulled,
    cachedTotal,
    deletedThisWalk: deletedRkeys.length,
    completed: true,
  }
  opts.onProgress?.(final)
  return final

  async function reportPartial(error: string): Promise<FullPullProgress> {
    const cachedTotal = await countCached(handle, nsid)
    const partial: FullPullProgress = {
      collection: opts.collection,
      pulled,
      cachedTotal,
      deletedThisWalk: 0,
      completed: false,
      error,
    }
    opts.onProgress?.(partial)
    return partial
  }
}

/**
 * Walk EVERY known collection from scratch. Stamps the per-collection
 * manifest as completed when each walk reaches cursor-end. Profile-
 * level totals from getProfile (postsCount / followsCount) are passed
 * through to the manifest as `totalKnown` for posts and follows.
 */
export async function fullCachePull(opts: {
  targetHandle: string
  targetDid: string
  profile?: ProfileForTotals
  signal?: AbortSignal
  /** Per-collection skip refs. The orchestrator passes the matching ref
   *  to fullPullCollection so the user can ✕ skip an individual
   *  collection without aborting the whole pull. */
  skipRefs?: Partial<Record<CollectionKey, { current: boolean }>>
  onProgress?: (p: FullPullProgress) => void
}): Promise<void> {
  for (const c of PRIORITY) {
    if (opts.signal?.aborted) return
    const knownTotal =
      c === 'posts' || c === 'reposts'
        ? (opts.profile?.postsCount ?? null)
        : c === 'follows'
          ? (opts.profile?.followsCount ?? null)
          : null
    await fullPullCollection({
      targetHandle: opts.targetHandle,
      targetDid: opts.targetDid,
      collection: c,
      knownTotal,
      signal: opts.signal,
      skipRef: opts.skipRefs?.[c],
      onProgress: opts.onProgress,
    })
  }
}

function rkeyFromUri(uri: string): string | null {
  const i = uri.lastIndexOf('/')
  return i < 0 ? null : uri.slice(i + 1)
}
