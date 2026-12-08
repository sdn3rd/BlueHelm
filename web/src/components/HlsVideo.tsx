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

    // Safari / iOS: native HLS. canPlayType returns a non-empty string.
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src
      return () => {
        video.removeAttribute('src')
        video.load()
      }
    }

    // Everyone else: attach hls.js on top of Media Source Extensions.
    import('hls.js')
      .then(({ default: Hls }) => {
        if (destroyed) return
        if (Hls.isSupported()) {
          const inst = new Hls({ maxBufferLength: 10, capLevelToPlayerSize: true })
          inst.loadSource(src)
          inst.attachMedia(video)
          hls = inst
        } else {
          // Last resort — let the browser try natively.
          video.src = src
        }
      })
      .catch(() => {
        if (!destroyed) video.src = src
      })

    return () => {
      destroyed = true
      if (hls) hls.destroy()
    }
  }, [src])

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
