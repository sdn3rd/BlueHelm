import { useEffect, useRef } from 'react'
import { makeCachingLoader } from '../api/videoCache'

interface Props {
  /** HLS playlist (.m3u8). Bluesky's AppView serves video as HLS. */
  src: string
  /** Static poster frame shown before/while the stream loads. */
  poster?: string
  className?: string
  controls?: boolean
  autoPlay?: boolean
  muted?: boolean
  loop?: boolean
  playsInline?: boolean
  preload?: 'none' | 'metadata' | 'auto'
}

/**
 * HLS-capable <video>. Safari / iOS play `.m3u8` natively; every other
 * browser (Chrome, Firefox, Edge) needs Media Source Extensions via
 * hls.js — which is why a bare `<video src={m3u8}>` silently failed to
 * load there. hls.js is dynamically imported so Safari and non-video
 * pages never download it.
 */
export function HlsVideo({
  src,
  poster,
  className,
  controls = false,
  autoPlay = true,
  muted = true,
  loop = true,
  playsInline = true,
  preload = 'metadata',
}: Props) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    if (!video || !src) return
    let destroyed = false
    let hls: { destroy(): void } | null = null

    // React does NOT reliably set the `muted` DOM *property* from the
    // attribute — so a "muted" <video> often isn't actually muted, and
    // the browser then blocks muted-autoplay, leaving it frozen on the
    // first frame. Set it imperatively, every time.
    video.muted = muted
    video.loop = loop
    video.playsInline = playsInline

    // Autoplay attribute doesn't fire when the source is attached
    // asynchronously (native src set below, or hls.js MSE). Kick it
    // manually once there's data; swallow the promise rejection that
    // non-muted or policy-blocked autoplay produces.
    const tryPlay = () => {
      if (!autoPlay || destroyed) return
      const p = video.play()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    }
    video.addEventListener('loadeddata', tryPlay)

    // Native-HLS fallback. NOTE: we do NOT branch on canPlayType up front
    // — Chrome on macOS returns a misleading "maybe" for the HLS MIME yet
    // cannot actually play it, so trusting canPlayType pointed <video> at
    // an m3u8 it couldn't decode (endless spinner, dead play button). The
    // correct order is hls.js FIRST (it drives Chrome/Firefox/Edge and
    // desktop Safari via MSE); native HLS is only for engines where hls.js
    // isn't supported (iOS Safari).
    const useNative = () => {
      video.src = src
      tryPlay()
    }

    import('hls.js')
      .then(({ default: Hls }) => {
        if (destroyed) return
        if (Hls.isSupported()) {
          const inst = new Hls({
            capLevelToPlayerSize: true,
            // Run on the main thread — hls.js's blob: worker trips strict
            // CSPs (Firefox evaluates workers against script-src). Clips
            // are short, so main-thread demuxing is fine.
            enableWorker: false,
            backBufferLength: 30,
            // Write-through cache: playlists + segments persist to
            // IndexedDB so a watched video keeps playing after the source
            // post is deleted.
            loader: makeCachingLoader(Hls),
          })
          inst.loadSource(src)
          inst.attachMedia(video)
          inst.on(Hls.Events.MANIFEST_PARSED, tryPlay)
          // Recover from transient errors instead of spinning forever on
          // the first stall. Only hard-destroy on an unrecoverable error.
          inst.on(Hls.Events.ERROR, (_evt, data) => {
            if (!data?.fatal) return
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              inst.startLoad()
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              inst.recoverMediaError()
            } else {
              // eslint-disable-next-line no-console
              console.warn('[HlsVideo] fatal error', data.type, data.details)
              inst.destroy()
            }
          })
          hls = inst
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          // iOS Safari: no MSE, but native HLS works.
          useNative()
        } else {
          useNative()
        }
      })
      .catch(() => {
        if (!destroyed) useNative()
      })

    return () => {
      destroyed = true
      video.removeEventListener('loadeddata', tryPlay)
      if (hls) hls.destroy()
    }
  }, [src, autoPlay, muted, loop, playsInline])

  return (
    <video
      ref={ref}
      poster={poster}
      className={className}
      controls={controls}
      autoPlay={autoPlay}
      muted={muted}
      loop={loop}
      playsInline={playsInline}
      preload={preload}
    />
  )
}
