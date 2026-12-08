/* eslint-disable @typescript-eslint/no-explicit-any */
import type Hls from 'hls.js'
import { getCachedMedia, putCachedMedia } from '../cache/db'
import { scheduleMediaEviction } from './mediaCache'

/**
 * Normalise an HLS resource URL into a stable cache key. Bluesky's variant
 * playlists and .ts segments carry a per-SESSION `session_id` query param
 * that changes every time the master playlist is (re)loaded — so keying on
 * the raw URL would miss across reloads and after the post is deleted. The
 * underlying path is stable, so we strip only `session_id`; the master
 * playlist (playlist.m3u8) has no query and is already stable.
 */
function cacheKey(url: string): string {
  try {
    const u = new URL(url)
    u.searchParams.delete('session_id')
    return u.toString()
  } catch {
    return url
  }
}

/**
 * Build a caching hls.js Loader subclass. Every playlist + segment request
 * is served from IndexedDB when present, otherwise fetched from the network
 * and written through to IndexedDB. The practical effect: a video you've
 * watched once keeps playing from local blobs even after the source post is
 * deleted and the CDN drops it.
 */
export function makeCachingLoader(HlsCtor: typeof Hls): any {
  const Base = HlsCtor.DefaultConfig.loader as unknown as new (
    config: any,
  ) => any

  return class CachingLoader extends Base {
    load(context: any, config: any, callbacks: any): void {
      const rawUrl: string = context.url
      const key = cacheKey(rawUrl)
      const wantArrayBuffer = context.responseType === 'arraybuffer'
      const self = this as any

      // Network path with write-through to the cache.
      const networkLoad = () => {
        const origOnSuccess = callbacks.onSuccess
        callbacks.onSuccess = (
          response: any,
          stats: any,
          ctx: any,
          net: any,
        ) => {
          try {
            const d = response?.data
            if (d != null) {
              const blob =
                typeof d === 'string'
                  ? new Blob([d], { type: 'application/vnd.apple.mpegurl' })
                  : new Blob([d])
              void putCachedMedia({
                url: key,
                kind: 'video',
                mime: blob.type || 'application/octet-stream',
                blob,
                size: blob.size,
                cachedAt: Date.now(),
              }).then(() => scheduleMediaEviction())
            }
          } catch {
            /* caching must never break playback */
          }
          origOnSuccess(response, stats, ctx, net)
        }
        Base.prototype.load.call(self, context, config, callbacks)
      }

      getCachedMedia(key)
        .then((row) => {
          if (!row) {
            networkLoad()
            return
          }
          row.blob
            .arrayBuffer()
            .then((buf) => {
              const t =
                typeof performance !== 'undefined' ? performance.now() : 0
              const data = wantArrayBuffer ? buf : new TextDecoder().decode(buf)
              // Fabricate just enough stats for hls.js's bandwidth logic.
              self.stats.loading.start = t
              self.stats.loading.first = t
              self.stats.loading.end = t
              self.stats.loaded = row.size
              self.stats.total = row.size
              callbacks.onSuccess(
                { url: rawUrl, data, code: 200 },
                self.stats,
                context,
                null,
              )
            })
            .catch(() => networkLoad())
        })
        .catch(() => networkLoad())
    }
  }
}
