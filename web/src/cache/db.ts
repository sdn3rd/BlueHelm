import Dexie, { type Table } from 'dexie'
import { maybeGzipJson, gunzipJson } from './gzip'

// ─────────────────────────────────────────────────────────────────────────
// IndexedDB cache layer for bluehelm.
// All persistence is browser-local. NO Cloudflare KV / D1 / R2 / Durable
// Objects are used anywhere in this app. The worker is stateless.
// ─────────────────────────────────────────────────────────────────────────

export interface CachedRecordRow {
  handle: string
  collection: string
  rkey: string
  cid: string | null
  uri: string
  /** Populated on read. Absent in storage when the row is compressed
   *  into `z` (the `value` is not indexed, so this is transparent). */
  value: Record<string, unknown>
  /** gzipped JSON of `value`, set in place of `value` when compression
   *  is a net win — see cache/gzip.ts. */
  z?: Uint8Array
  fetched_at: number
}

export interface CachedPostRow {
  uri: string
  cid: string | null
  did: string
  rkey: string
  value: Record<string, unknown>
  /** gzipped JSON of `value` — see CachedRecordRow.z. */
  z?: Uint8Array
  fetched_at: number
}

export interface CachedProfileRow {
  did: string
  handle: string
  uri: string
  profile: Record<string, unknown> | null
  fetched_at: number
}

/**
 * A user-staged action (like / repost / follow) that should run either now
 * or at a future time. Created by the schedule-or-now dialog. The runner
 * picks up every row whose runAt <= Date.now() and status === 'pending'.
 */
export type ScheduledKind = 'like' | 'repost' | 'follow' | 'unfollow' | 'post' | 'reply'

export interface ScheduledActionRow {
  id: string
  /** DID of the account that will perform the action. */
  accountDid: string
  kind: ScheduledKind
  /** at://… of the post for like / repost / reply parent; DID for follow.
   *  For 'post' (a fresh top-level post) this is "" — the row's identity
   *  is its id. */
  subject: string
  /** Cid of the subject post (required for like / repost / reply parent). */
  subjectCid?: string | null
  /** Body text for kind = 'post' or 'reply'. */
  text?: string
  /** For 'reply': the root and parent URIs (parent === subject). */
  replyParentUri?: string
  replyParentCid?: string
  replyRootUri?: string
  replyRootCid?: string
  /** scheduled_media row ids attached to a post / reply. The runner reads
   *  each, calls com.atproto.repo.uploadBlob, and folds the resulting
   *  blob refs into the post embed at fire time. */
  mediaIds?: string[]
  /** Unix ms when the action should fire. Date.now() for "do it now". */
  runAt: number
  /** Optional human label (e.g. "auto-follow batch 2026-05-04"). */
  label?: string
  /** "pending" | "running" | "done" | "failed" | "cancelled". */
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled'
  /** Resulting record URI on success. */
  resultUri?: string
  /** Reason on failure (e.g. "subject post deleted"). */
  failureReason?: string
  /** Set when this action was queued by an auto-follow campaign (or
   *  any future recurring campaign concept). Lets the campaign
   *  reconcile per-target outcomes without walking the whole
   *  scheduled_actions table by hand. */
  campaignId?: string
  createdAt: number
  updatedAt: number
}

/**
 * A queued media blob attached to a scheduled post / reply. Stored in
 * IndexedDB as a real Blob (Dexie persists Blob bytes, so this survives
 * tab restart). Uploaded to the user's PDS via uploadBlob the moment the
 * owning scheduled action fires.
 */
export interface ScheduledMediaRow {
  id: string
  accountDid: string
  /** "image/jpeg" / "image/png" / "video/mp4" / etc. */
  mime: string
  /** Optional alt text for accessibility (images only). */
  alt?: string
  /** Width / height for image embeds; undefined for video where we let
   *  the PDS infer. */
  aspectRatio?: { width: number; height: number }
  /** Bytes. */
  blob: Blob
  size: number
  createdAt: number
}


/**
 * One row per (handle, collection) tracking the last incremental pull.
 * Lets us answer "is there new stuff?" cheaply without re-walking the
 * whole repo. autoSync reads this on profile load to decide whether to
 * fire another pull (cooldown gate).
 */
export interface PullMetaRow {
  /** Composite id "<handle>|<collection>" — also the table primary key. */
  id: string
  handle: string
  collection: string
  /** Unix ms when the last pullCollection() finished. */
  lastPulledAt: number
  /** Newest rkey we have for this (handle, collection). */
  lastPulledRkey: string | null
  /** Number of NEW rows the last incremental pull produced. */
  lastDelta: number
  /** Best-effort known total when available (e.g. profile.postsCount /
   *  followsCount). null when the lexicon doesn't expose a total. */
  lastKnownTotal: number | null
}

/**
 * Per-(handle, collection) completeness manifest. The presence of this
 * row + completed=true is our authoritative answer to "have we actually
 * walked to cursor-end at least once?" — pull_meta only tells us we
 * pulled SOMETHING. Used by the gallery's "🔍 cache fully" path and by
 * autoSync to avoid claiming a cache is complete when it isn't.
 */
export interface PullManifestRow {
  /** Composite id "<handle>|<collection>" — primary key. */
  id: string
  handle: string
  collection: string
  /** Unix ms when the last full walk (pullCollection full=true) ended. */
  lastFullWalkAt: number | null
  /** True only after a full walk reached cursor-end without abort/error. */
  completed: boolean
  /** Best-known external total (e.g. profile.postsCount). null when the
   *  lexicon doesn't expose one. */
  totalKnown: number | null
  /** Cache count snapshot at the end of the last full walk. */
  totalCached: number
  /** Number of records discovered MISSING during the last full-walk
   *  diff (cached rkeys minus seen rkeys). Each is moved into
   *  deleted_records. */
  deletedThisWalk: number
  /** When `completed=false` and a walk was interrupted (tab close,
   *  network blip, user ✕ skip, full-cache abort) this is the last
   *  cursor we successfully consumed. The next run picks up from here
   *  instead of re-walking from the top. Cleared after a clean
   *  cursor-end completion. */
  lastCursor?: string | null
  lastCursorAt?: number | null
}

/**
 * Likers cache — one row per (targetHandle, postUri, likerDid). For a given
 * account, records who liked one of their posts/reposts/replies (the same
 * "who liked this" list Bluesky exposes), the like timestamp, and which
 * source category the post fell into, so the likers tab can render from
 * cache without re-fetching.
 */
export type LikerSourceKind = 'posts' | 'reposts' | 'replies'

export interface LikerRecordRow {
  /** Composite id "<targetHandle>|<postUri>|<likerDid>". */
  id: string
  targetHandle: string
  postUri: string
  /** Which of the target's content categories this liked post belongs to. */
  sourceKind: LikerSourceKind
  likerDid: string
  likerHandle: string
  likerDisplayName?: string
  likerAvatar?: string
  /** ISO of the like record's createdAt (when the actor hit ❤️). */
  likedAt: string
  /** Unix ms when we cached this row. */
  fetchedAt: number
}

/**
 * Cache-freshness index: records that were present in an earlier walk but are
 * no longer returned by the PDS, so the gallery can drop stale cached items
 * instead of showing things that are gone. The last-seen value is kept so the
 * UI can mark an item as no-longer-available rather than silently vanishing.
 */
export interface DeletedRecordRow {
  /** Composite id "<handle>|<collection>|<rkey>" — primary key. */
  id: string
  handle: string
  collection: string
  rkey: string
  uri: string
  cid: string | null
  /** The frozen record value at the time of last cache. */
  value: Record<string, unknown>
  /** gzipped JSON of `value` — see CachedRecordRow.z. */
  z?: Uint8Array
  /** Unix ms when the diff first noticed it was gone. */
  noticedAt: number
}

/**
 * Append-only log of failures. The schedule view filters here. We keep
 * this separate from scheduled_actions so the action history stays a
 * scrub-friendly list while the failure log is the audit trail.
 */
export interface FailureLogRow {
  id: string
  /** What kind of operation failed — "xrpc", "scheduler", "pull",
   *  "autoSync", "campaign" etc. Free-form. Older rows (scheduler-
   *  only) leave this undefined and we coerce to "scheduler" when
   *  rendering. */
  op?: string
  /** Human-readable target — for xrpc this is the path; for
   *  scheduler it mirrors the action subject; for pull it's the
   *  handle+collection. */
  target?: string
  /** Set when this failure came from a scheduled action. */
  actionId?: string
  accountDid: string
  /** Set when actionId is set. */
  kind?: ScheduledActionRow['kind']
  /** Older rows used `subject` for the scheduled action subject —
   *  preserved for backwards compat. New rows prefer `target`. */
  subject?: string
  reason: string
  /** XRPC status code (404 / 410 etc) when known. */
  httpStatus?: number
  occurredAt: number
  /** Last time this row was bumped — equals occurredAt for one-shot
   *  rows, gets touched when an identical (op + target + status)
   *  failure recurs within 60s and we coalesce instead of inserting
   *  a fresh row. */
  lastSeenAt?: number
  /** Number of times this same failure was observed (1 = the
   *  original). Bumped by the coalescing logic in logFailure(). */
  count?: number
}




/**
 * Locally-cached media bytes (images + HLS video playlists/segments) keyed
 * by their CDN URL. Stored as real Blobs so the actual pixels/frames survive
 * even if the source post is later deleted and the CDN drops the blob. Images
 * are fetched through the worker's /api/media proxy (the bsky image CDN sends
 * no CORS headers); video HLS resources are fetched directly (video CDN sends
 * CORS) by a caching hls.js loader.
 */
export interface CachedMediaRow {
  /** The original CDN URL — primary key. */
  url: string
  /** 'image' (incl. video posters) or 'video' (HLS playlist/segment). */
  kind: 'image' | 'video'
  /** Owning post URI when known, for association / future eviction. */
  postUri?: string
  mime: string
  blob: Blob
  size: number
  cachedAt: number
}

class BlueHelmDB extends Dexie {
  records!: Table<CachedRecordRow, [string, string, string]>
  posts!: Table<CachedPostRow, string>
  profiles!: Table<CachedProfileRow, string>
  scheduled_actions!: Table<ScheduledActionRow, string>
  scheduled_media!: Table<ScheduledMediaRow, string>
  pull_meta!: Table<PullMetaRow, string>
  pull_manifest!: Table<PullManifestRow, string>
  deleted_records!: Table<DeletedRecordRow, string>
  liker_records!: Table<LikerRecordRow, string>
  failure_log!: Table<FailureLogRow, string>
  media!: Table<CachedMediaRow, string>

  constructor() {
    super('bluehelm')
    this.version(1).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v2 — adds compose support: post/reply kinds carry text + media; new
    // scheduled_media table holds the Blob bytes. No data migration needed
    // for existing rows: a like/repost/follow action without text+mediaIds
    // is still valid.
    this.version(2).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v3 — pull_meta table for auto-sync cooldown + delta telemetry.
    this.version(3).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v4 — pull_manifest (completeness signal) + deleted_records (a
    // cache-freshness index of items the PDS no longer returns). Both are
    // part of the cache-completeness work.
    this.version(4).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      pull_manifest:
        'id, [handle+collection], handle, collection, lastFullWalkAt, completed',
      deleted_records:
        'id, [handle+collection], handle, collection, rkey, noticedAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v5 — liker_records: who liked an account's posts / reposts / replies
    // (caches the "liked by" list so the likers tab renders offline).
    this.version(5).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      pull_manifest:
        'id, [handle+collection], handle, collection, lastFullWalkAt, completed',
      deleted_records:
        'id, [handle+collection], handle, collection, rkey, noticedAt',
      liker_records:
        'id, targetHandle, [targetHandle+sourceKind], [targetHandle+postUri], [targetHandle+likerDid], likerDid, likedAt, fetchedAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v6 — adds a per-handle aggregates cache (advanced features only)
    // so cached stats render instantly and recompute in the background.
    this.version(6).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      pull_manifest:
        'id, [handle+collection], handle, collection, lastFullWalkAt, completed',
      deleted_records:
        'id, [handle+collection], handle, collection, rkey, noticedAt',
      liker_records:
        'id, targetHandle, [targetHandle+sourceKind], [targetHandle+postUri], [targetHandle+likerDid], likerDid, likedAt, fetchedAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // per-run logs. The runner tick picks up due campaigns and writes
    // a run row each pass; the campaigns page lists & edits them.
    this.version(7).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      pull_manifest:
        'id, [handle+collection], handle, collection, lastFullWalkAt, completed',
      deleted_records:
        'id, [handle+collection], handle, collection, rkey, noticedAt',
      liker_records:
        'id, targetHandle, [targetHandle+sourceKind], [targetHandle+postUri], [targetHandle+likerDid], likerDid, likedAt, fetchedAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
    })
    // v8 — media: local blob cache of image/video bytes so content survives
    // post deletion. Keyed by CDN url; indexed by kind / postUri / cachedAt
    // for eviction.
    this.version(8).stores({
      records:
        '[handle+collection+rkey], [handle+collection], handle, collection, fetched_at',
      posts: 'uri, did, fetched_at',
      profiles: 'did, &handle, fetched_at',
      scheduled_actions:
        'id, accountDid, [accountDid+status], status, runAt, kind, createdAt',
      scheduled_media: 'id, accountDid, createdAt',
      pull_meta: 'id, [handle+collection], handle, collection, lastPulledAt',
      pull_manifest:
        'id, [handle+collection], handle, collection, lastFullWalkAt, completed',
      deleted_records:
        'id, [handle+collection], handle, collection, rkey, noticedAt',
      liker_records:
        'id, targetHandle, [targetHandle+sourceKind], [targetHandle+postUri], [targetHandle+likerDid], likerDid, likedAt, fetchedAt',
      failure_log: 'id, accountDid, actionId, occurredAt',
      media: 'url, kind, postUri, cachedAt',
    })
  }
}

export const db = new BlueHelmDB()

// ─────────── transparent gzip for heavy value payloads ───────────
// The `value` field on records / posts / deleted_records is not indexed,
// so we can swap it for a gzipped `z` blob on write and inflate it back
// on read without any schema change. Rows written before this (legacy,
// `value` present, no `z`) keep working — unpack is a no-op for them.

type Heavy = { value?: Record<string, unknown>; z?: Uint8Array }

/** Compress a heavy row's `value` into `z` when it's a net win, dropping
 *  the raw `value` so we never store both. */
async function packRow<T extends Heavy>(row: T): Promise<T> {
  const z = await maybeGzipJson(row.value)
  if (!z) return row
  const copy: T = { ...row, z }
  delete copy.value
  return copy
}

/** Inflate a stored row's `z` back into `value`, in place. */
async function unpackRow<T extends Heavy>(
  row: T | undefined,
): Promise<T | undefined> {
  if (row?.z) {
    row.value = await gunzipJson<Record<string, unknown>>(row.z)
    delete row.z
  }
  return row
}

/** Inflate a batch of rows concurrently, in place. */
async function unpackRows<T extends Heavy>(rows: T[]): Promise<T[]> {
  await Promise.all(
    rows.map(async (r) => {
      if (r.z) {
        r.value = await gunzipJson<Record<string, unknown>>(r.z)
        delete r.z
      }
    }),
  )
  return rows
}

// ─────────── records ───────────

const RECORD_RANGE = (handle: string, collection: string) =>
  ({ lower: [handle, collection, ''], upper: [handle, collection, '￿'] }) as const

export async function listCached(
  handle: string,
  collection: string,
  offset = 0,
  limit = 1000,
): Promise<CachedRecordRow[]> {
  const range = RECORD_RANGE(handle, collection)
  return await unpackRows(
    await db.records
      .where('[handle+collection+rkey]')
      .between(range.lower, range.upper)
      .reverse()
      .offset(offset)
      .limit(limit)
      .toArray(),
  )
}

/** Single cached record (decompressed) by composite key. */
export async function getCachedRecord(
  handle: string,
  collection: string,
  rkey: string,
): Promise<CachedRecordRow | undefined> {
  return await unpackRow(await db.records.get([handle, collection, rkey]))
}

export async function newestRkey(
  handle: string,
  collection: string,
): Promise<string | null> {
  const range = RECORD_RANGE(handle, collection)
  const r = await db.records
    .where('[handle+collection+rkey]')
    .between(range.lower, range.upper)
    .last()
  return r?.rkey ?? null
}

export async function countCached(handle: string, collection: string): Promise<number> {
  return await db.records
    .where('[handle+collection]')
    .equals([handle, collection])
    .count()
}

export async function upsertRecords(rows: CachedRecordRow[]): Promise<void> {
  if (rows.length === 0) return
  await db.records.bulkPut(await Promise.all(rows.map((r) => packRow(r))))
}

// ─────────── posts (hydrated subjects) ───────────

export async function getCachedPost(uri: string): Promise<CachedPostRow | undefined> {
  return await unpackRow(await db.posts.get(uri))
}

/** Decompressing bulkGet for the gallery's chunked post hydration. */
export async function bulkGetCachedPosts(
  uris: string[],
): Promise<(CachedPostRow | undefined)[]> {
  const rows = await db.posts.bulkGet(uris)
  await unpackRows(rows.filter((r): r is CachedPostRow => !!r))
  return rows
}

export async function upsertPost(row: CachedPostRow): Promise<void> {
  await db.posts.put(await packRow(row))
}

// ─────────── profiles ───────────

/** Every account we've ever cached a profile for (newest-fetched first). */
export async function listAllProfiles(): Promise<CachedProfileRow[]> {
  const rows = await db.profiles.orderBy('fetched_at').reverse().toArray()
  return rows
}

export async function getCachedProfileByDid(
  did: string,
): Promise<CachedProfileRow | undefined> {
  return await db.profiles.get(did)
}

export async function getCachedProfileByHandle(
  handle: string,
): Promise<CachedProfileRow | undefined> {
  return await db.profiles.where('handle').equals(handle).first()
}

export async function upsertProfile(row: CachedProfileRow): Promise<void> {
  await db.profiles.put(row)
}

// ─────────── scheduled actions ───────────

export async function listScheduledActions(
  accountDid?: string,
  status?: ScheduledActionRow['status'],
): Promise<ScheduledActionRow[]> {
  let coll
  if (accountDid && status) {
    coll = db.scheduled_actions
      .where('[accountDid+status]')
      .equals([accountDid, status])
  } else if (accountDid) {
    coll = db.scheduled_actions.where('accountDid').equals(accountDid)
  } else if (status) {
    coll = db.scheduled_actions.where('status').equals(status)
  } else {
    coll = db.scheduled_actions.toCollection()
  }
  return (await coll.toArray()).sort((a, b) => b.createdAt - a.createdAt)
}

export async function dueActions(now: number): Promise<ScheduledActionRow[]> {
  return await db.scheduled_actions
    .where('status')
    .equals('pending')
    .and((r) => r.runAt <= now)
    .toArray()
}

export async function upsertScheduledAction(row: ScheduledActionRow): Promise<void> {
  await db.scheduled_actions.put(row)
}

export async function deleteScheduledAction(id: string): Promise<void> {
  await db.scheduled_actions.delete(id)
}

// ─────────── pull_manifest ───────────

export async function getManifest(
  handle: string,
  collection: string,
): Promise<PullManifestRow | undefined> {
  return await db.pull_manifest.get(`${handle}|${collection}`)
}

export async function putManifest(row: PullManifestRow): Promise<void> {
  await db.pull_manifest.put(row)
}

export async function listManifests(
  handle: string,
): Promise<PullManifestRow[]> {
  return await db.pull_manifest.where('handle').equals(handle).toArray()
}

// ─────────── deleted_records ───────────

export async function appendDeleted(rows: DeletedRecordRow[]): Promise<void> {
  if (rows.length === 0) return
  await db.deleted_records.bulkPut(await Promise.all(rows.map((r) => packRow(r))))
}

export async function listDeleted(
  handle: string,
  collection?: string,
): Promise<DeletedRecordRow[]> {
  if (collection) {
    return await unpackRows(
      await db.deleted_records
        .where('[handle+collection]')
        .equals([handle, collection])
        .toArray(),
    )
  }
  return await unpackRows(
    await db.deleted_records.where('handle').equals(handle).toArray(),
  )
}

export async function deleteCachedRecords(
  handle: string,
  collection: string,
  rkeys: string[],
): Promise<void> {
  if (rkeys.length === 0) return
  await db.records.bulkDelete(rkeys.map((rkey) => [handle, collection, rkey] as [string, string, string]))
}

// ─────────── liker_records (phase 11) ───────────

export async function bulkPutLikers(rows: LikerRecordRow[]): Promise<void> {
  if (rows.length === 0) return
  await db.liker_records.bulkPut(rows)
}

export async function listLikersForTarget(
  targetHandle: string,
  sources?: LikerSourceKind[],
): Promise<LikerRecordRow[]> {
  if (sources && sources.length > 0) {
    const out: LikerRecordRow[] = []
    for (const s of sources) {
      const rows = await db.liker_records
        .where('[targetHandle+sourceKind]')
        .equals([targetHandle, s])
        .toArray()
      out.push(...rows)
    }
    return out
  }
  return await db.liker_records.where('targetHandle').equals(targetHandle).toArray()
}

export async function likerSeenSet(
  targetHandle: string,
  postUri: string,
): Promise<Set<string>> {
  const rows = await db.liker_records
    .where('[targetHandle+postUri]')
    .equals([targetHandle, postUri])
    .toArray()
  return new Set(rows.map((r) => r.likerDid))
}

// ─────────── scheduled media ───────────

export async function putMedia(row: ScheduledMediaRow): Promise<void> {
  await db.scheduled_media.put(row)
}

export async function getMedia(id: string): Promise<ScheduledMediaRow | undefined> {
  return await db.scheduled_media.get(id)
}

export async function deleteMedia(id: string): Promise<void> {
  await db.scheduled_media.delete(id)
}

/**
 * Unbounded read of every cached record for (handle, collection),
 * newest rkey first. Use this when callers must see the WHOLE cache —
 * the original listCached() caps at 1000 / 5000 which silently drops
 * the tail for big repos.
 */
export async function listAllCached(
  handle: string,
  collection: string,
): Promise<CachedRecordRow[]> {
  const range = RECORD_RANGE(handle, collection)
  return await unpackRows(
    await db.records
      .where('[handle+collection+rkey]')
      .between(range.lower, range.upper)
      .reverse()
      .toArray(),
  )
}

/** Set of every rkey we have cached for (handle, collection). Cheap
 *  enough for the deletion-diff inside fullCachePull because we only
 *  pull rkeys (not whole rows). */
export async function cachedRkeySet(
  handle: string,
  collection: string,
): Promise<Set<string>> {
  const range = RECORD_RANGE(handle, collection)
  const set = new Set<string>()
  await db.records
    .where('[handle+collection+rkey]')
    .between(range.lower, range.upper)
    .each((r) => {
      set.add(r.rkey)
    })
  return set
}

// ─────────── pull_meta ───────────

export async function getPullMeta(
  handle: string,
  collection: string,
): Promise<PullMetaRow | undefined> {
  return await db.pull_meta.get(`${handle}|${collection}`)
}

export async function putPullMeta(row: PullMetaRow): Promise<void> {
  await db.pull_meta.put(row)
}

export async function listPullMeta(handle: string): Promise<PullMetaRow[]> {
  return await db.pull_meta.where('handle').equals(handle).toArray()
}

// ─────────── failure log ───────────

const FAILURE_LOG_CAP = 1000

export async function appendFailure(row: FailureLogRow): Promise<void> {
  await db.failure_log.put(row)
  // FIFO cap so a long outage doesn't grow the table forever.
  // Cheap: only runs when an insert happens, and Dexie's count is O(log n).
  try {
    const count = await db.failure_log.count()
    if (count > FAILURE_LOG_CAP) {
      const oldest = await db.failure_log
        .orderBy('occurredAt')
        .limit(count - FAILURE_LOG_CAP)
        .toArray()
      await db.failure_log.bulkDelete(oldest.map((r) => r.id))
    }
  } catch {
    /* ignore — logging should never throw to its caller */
  }
}

/** Drop-in convenience for any catch block. Generates an id, swallows
 *  errors so logging never affects the caller. Coalesces identical
 *  (op + target + httpStatus) failures within a 60s window — bumps
 *  the existing row's count + lastSeenAt instead of inserting a new
 *  one — so 22 simultaneous 524s from one poll cycle don't spam the
 *  log with 22 separate rows. */
const COALESCE_WINDOW_MS = 60_000

export async function logFailure(input: {
  op: string
  target: string
  accountDid?: string
  reason: string
  httpStatus?: number
}): Promise<void> {
  try {
    const now = Date.now()
    // Look for an existing row in the coalesce window with the same
    // identity (op + target + httpStatus + accountDid). If found,
    // bump its count + lastSeenAt instead of inserting.
    const recent = await db.failure_log
      .where('occurredAt')
      .above(now - COALESCE_WINDOW_MS)
      .toArray()
    const dup = recent.find(
      (r) =>
        r.op === input.op &&
        r.target === input.target &&
        r.httpStatus === input.httpStatus &&
        (r.accountDid ?? '') === (input.accountDid ?? ''),
    )
    if (dup) {
      await db.failure_log.put({
        ...dup,
        count: (dup.count ?? 1) + 1,
        lastSeenAt: now,
        reason: input.reason,
      })
      return
    }
    const row: FailureLogRow = {
      id: `f_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      op: input.op,
      target: input.target,
      accountDid: input.accountDid ?? '',
      reason: input.reason,
      httpStatus: input.httpStatus,
      occurredAt: now,
      lastSeenAt: now,
      count: 1,
    }
    await appendFailure(row)
  } catch {
    /* logging should never throw to its caller */
  }
}

export async function listFailures(accountDid?: string): Promise<FailureLogRow[]> {
  const rows = accountDid
    ? await db.failure_log.where('accountDid').equals(accountDid).toArray()
    : await db.failure_log.toArray()
  return rows.sort((a, b) => b.occurredAt - a.occurredAt)
}

export async function clearFailures(): Promise<void> {
  await db.failure_log.clear()
}

// ─────────── media blob cache ───────────

/** Cap on total cached media bytes before oldest entries are evicted. */
const MEDIA_CACHE_CAP_BYTES = 750 * 1024 * 1024 // 750 MB

export async function getCachedMedia(
  url: string,
): Promise<CachedMediaRow | undefined> {
  return await db.media.get(url)
}

export async function hasCachedMedia(url: string): Promise<boolean> {
  return (await db.media.where('url').equals(url).count()) > 0
}

export async function putCachedMedia(row: CachedMediaRow): Promise<void> {
  await db.media.put(row)
}

export async function totalCachedMediaBytes(): Promise<number> {
  let total = 0
  await db.media.each((r) => {
    total += r.size || 0
  })
  return total
}

/** Evict oldest media (by cachedAt) until under the cap. Cheap no-op when
 *  we're already under budget. Called opportunistically after writes. */
export async function evictMediaIfNeeded(
  capBytes: number = MEDIA_CACHE_CAP_BYTES,
): Promise<void> {
  const total = await totalCachedMediaBytes()
  if (total <= capBytes) return
  let over = total - capBytes
  const victims: string[] = []
  // orderBy cachedAt → oldest first.
  await db.media.orderBy('cachedAt').until(() => over <= 0).each((r) => {
    victims.push(r.url)
    over -= r.size || 0
  })
  if (victims.length) await db.media.bulkDelete(victims)
}

export async function clearCachedMedia(): Promise<void> {
  await db.media.clear()
}

export async function countRecentFailures(sinceMs: number): Promise<number> {
  return db.failure_log.where('occurredAt').above(sinceMs).count()
}

// ─────────── auto-follow campaigns ───────────






/** DIDs of every follow action currently queued (pending/running)
 *  for this account — used to avoid double-queueing the same target. */
export async function pendingFollowDids(
  accountDid: string,
): Promise<Set<string>> {
  const rows = await db.scheduled_actions
    .where('[accountDid+status]')
    .anyOf([
      [accountDid, 'pending'],
      [accountDid, 'running'],
    ])
    .toArray()
  const out = new Set<string>()
  for (const r of rows) {
    if (r.kind === 'follow' && typeof r.subject === 'string') out.add(r.subject)
  }
  return out
}

/** DIDs we should NOT re-queue a follow for on this account. Includes:
 *   - DONE: we already follow them, bsky will reject a duplicate
 *   - PENDING / RUNNING: a follow is already queued / mid-flight
 *  But NOT failed or cancelled — those are retryable. Many "failed"
 *  rows in the wild are from the duplicate-follow bug fixed in
 *  v0.21.2, which means the actual follow may have landed and the
 *  retry will be a no-op, OR the failure was transient and the
 *  retry is a real second chance. Either way, blacklisting them
 *  forever blocked the campaign from making any progress. */
export async function excludedFollowDidsForAccount(
  accountDid: string,
): Promise<Set<string>> {
  const rows = await db.scheduled_actions
    .where('accountDid')
    .equals(accountDid)
    .toArray()
  const out = new Set<string>()
  for (const r of rows) {
    if (r.kind !== 'follow' || typeof r.subject !== 'string') continue
    if (r.status === 'done' || r.status === 'pending' || r.status === 'running') {
      out.add(r.subject)
    }
  }
  return out
}

/** Legacy alias kept temporarily so any in-flight caller doesn't
 *  break — both names resolve to the new (retry-friendly) behaviour. */
export const allFollowAttemptDidsForAccount = excludedFollowDidsForAccount

/** All follow actions for one specific campaign, used to reconcile
 *  succeeded/failed counters back into the campaign row. */
export async function listCampaignFollowActions(
  campaignId: string,
): Promise<ScheduledActionRow[]> {
  const rows = await db.scheduled_actions.toArray()
  return rows.filter((r) => r.campaignId === campaignId && r.kind === 'follow')
}












