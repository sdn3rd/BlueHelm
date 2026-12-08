import { useEffect, useRef } from 'react'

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

    // Safari / iOS: native HLS. canPlayType returns a non-empty string.
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src
      tryPlay()
      return () => {
        destroyed = true
        video.removeEventListener('loadeddata', tryPlay)
        video.removeAttribute('src')
        video.load()
      }
    }

    // Everyone else: attach hls.js on top of Media Source Extensions.
    import('hls.js')
      .then(({ default: Hls }) => {
        if (destroyed) return
        if (Hls.isSupported()) {
          const inst = new Hls({
            capLevelToPlayerSize: true,
            // Run on the main thread. hls.js spawns its worker from a
            // blob: URL; our CSP only grants blob: under worker-src, and
            // Firefox evaluates workers against script-src (no blob:
            // there) and blocks it — which stalls playback forever. The
            // clips are short, so main-thread demuxing is fine.
            enableWorker: false,
            backBufferLength: 30,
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
        } else {
          // Last resort — let the browser try natively.
          video.src = src
          tryPlay()
        }
      })
      .catch(() => {
        if (!destroyed) {
          video.src = src
          tryPlay()
        }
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
