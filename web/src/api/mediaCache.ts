import { useEffect, useState } from 'react'
import {
  getCachedMedia,
  putCachedMedia,
  evictMediaIfNeeded,
} from '../cache/db'

// The bsky image CDN (cdn.bsky.app) sends no CORS headers, so the browser
// can't read its bytes via fetch(). We route image fetches through the
// worker's /api/media proxy, which re-emits them with our CORS. Video HLS
// lives on video.bsky.app (CORS *) and is cached separately by videoCache.
const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

/** url → objectURL, memoised so repeated renders reuse one blob URL (and we
 *  don't leak a new one each time). Lives for the tab's lifetime — these
 *  are small handles, not the blob bytes. */
const objectUrls = new Map<string, string>()
/** In-flight caching promises, so N tiles sharing one image fetch once. */
const inflight = new Map<string, Promise<string | null>>()

function proxied(url: string): string {
  return `${API_BASE}/api/media?url=${encodeURIComponent(url)}`
}

// Bound how many image byte-fetches run at once. Switching views mounts
// dozens of tiles simultaneously; firing an unbounded burst of proxy fetches
// saturated the connection pool and froze the view until it drained. A small
// semaphore lets the backlog cache gradually in the background.
const MAX_CONCURRENT_FETCHES = 6
let activeFetches = 0
const fetchWaiters: Array<() => void> = []

async function acquireSlot(): Promise<void> {
  if (activeFetches >= MAX_CONCURRENT_FETCHES) {
    await new Promise<void>((resolve) => fetchWaiters.push(resolve))
  }
  activeFetches++
}

function releaseSlot(): void {
  activeFetches--
  const next = fetchWaiters.shift()
  if (next) next()
}

// Coalesce eviction: scanning the whole media table on every write was
// O(n²) and janked the main thread during a cache burst. Run it at most
// once per window instead. Shared with videoCache.
let evictScheduled = false
export function scheduleMediaEviction(): void {
  if (evictScheduled) return
  evictScheduled = true
  setTimeout(() => {
    evictScheduled = false
    void evictMediaIfNeeded()
  }, 20_000)
}

function objectUrlFor(url: string, blob: Blob): string {
  const existing = objectUrls.get(url)
  if (existing) return existing
  const obj = URL.createObjectURL(blob)
  objectUrls.set(url, obj)
  return obj
}

/**
 * Ensure an image URL's bytes live in IndexedDB; returns an objectURL to the
 * cached blob (or null on failure). Dedupes concurrent callers. Idempotent —
 * a second call returns the memoised objectURL without re-fetching.
 */
export async function ensureImageCached(
  url: string,
  postUri?: string,
): Promise<string | null> {
  if (!url) return null
  const memo = objectUrls.get(url)
  if (memo) return memo
  const running = inflight.get(url)
  if (running) return running
  const p = (async () => {
    try {
      let row = await getCachedMedia(url)
      if (!row) {
        // Gate only the expensive network+store path; cheap cache reads
        // above stay unthrottled.
        await acquireSlot()
        try {
          // Re-check: a queued sibling may have cached it while we waited.
          row = await getCachedMedia(url)
          if (!row) {
            const res = await fetch(proxied(url))
            if (!res.ok) return null
            const blob = await res.blob()
            if (!blob.size) return null
            row = {
              url,
              kind: 'image',
              postUri,
              mime: blob.type || 'image/jpeg',
              blob,
              size: blob.size,
              cachedAt: Date.now(),
            }
            await putCachedMedia(row)
            scheduleMediaEviction()
          }
        } finally {
          releaseSlot()
        }
      }
      return objectUrlFor(url, row.blob)
    } catch {
      return null
    } finally {
      inflight.delete(url)
    }
  })()
  inflight.set(url, p)
  return p
}

/**
 * Best <img src> for `url`: the cached blob's objectURL once available,
 * otherwise the live CDN url for an instant first paint while the bytes are
 * cached in the background. After the source post is deleted the cached blob
 * keeps rendering. Pass the same `url` for stability.
 */
export function useCachedImage(
  url: string | undefined,
  postUri?: string,
): string | undefined {
  const [src, setSrc] = useState<string | undefined>(() =>
    url ? (objectUrls.get(url) ?? url) : undefined,
  )
  useEffect(() => {
    let alive = true
    if (!url) {
      setSrc(undefined)
      return
    }
    const memo = objectUrls.get(url)
    if (memo) {
      setSrc(memo)
      return
    }
    setSrc(url) // snappy first paint from the CDN
    void ensureImageCached(url, postUri).then((obj) => {
      if (alive && obj) setSrc(obj)
    })
    return () => {
      alive = false
    }
  }, [url, postUri])
  return src
}
