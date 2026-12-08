import { useState } from 'react'
import { HlsVideo } from './HlsVideo'
import { useCachedImage } from '../api/mediaCache'

interface Props {
  /** Static poster URL (always present). Used as the image source for
   *  non-video tiles and as the &lt;video&gt; poster attr otherwise. */
  src: string
  /** Full-size original — animated GIFs preserve their animation here
   *  while `src` is a static thumbnail. */
  fullsize?: string
  isVideo?: boolean
  /** HLS .m3u8 — played via hls.js on Chrome/Firefox and natively on
   *  Safari (see HlsVideo). */
  playlistUrl?: string
}

type Kind = 'video' | 'gif' | 'image'

/** Corner glyph marking the tile's content type at a glance. */
function TypeBadge({ kind }: { kind: Kind }) {
  return (
    <span
      className="pointer-events-none absolute bottom-1 right-1 flex items-center gap-0.5 rounded-full border border-white/15 bg-ink-900/75 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none text-white shadow-sm"
      title={kind}
    >
      {kind === 'video' ? (
        <>
          <svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor" aria-hidden>
            <path d="M2 1.5v7l6-3.5-6-3.5z" />
          </svg>
          vid
        </>
      ) : kind === 'gif' ? (
        'gif'
      ) : (
        <>
          <svg
            width="9"
            height="9"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            aria-hidden
          >
            <rect x="1" y="2" width="10" height="8" rx="1.3" />
            <circle cx="4" cy="4.8" r="1" fill="currentColor" stroke="none" />
            <path d="M2 9l2.8-2.8 2 2L9 5.4 10.5 7" />
          </svg>
          img
        </>
      )}
    </span>
  )
}

/**
 * Universal gallery-tile preview: renders an autoplaying muted
 * &lt;video&gt; (via HlsVideo) for video tiles and an &lt;img&gt; pointed
 * at the original fullsize URL (for animation support) otherwise, plus a
 * corner badge marking the content type. The wrapping &lt;button&gt;
 * supplies the hover scale + click-into-lightbox behaviour.
 */
export function TilePreview({ src, fullsize, isVideo, playlistUrl }: Props) {
  // Animated external media (Tenor/Giphy GIFs land in `fullsize` as
  // .gif/.mp4/.webm) — not an HLS video but still "moving".
  const isAnimated =
    !isVideo && !!fullsize && /\.(gif|mp4|webm)(\?|$)/i.test(fullsize)
  const kind: Kind = isVideo ? 'video' : isAnimated ? 'gif' : 'image'
  const playable = isVideo && !!playlistUrl

  // Grids can hold dozens of video tiles; browsers cap concurrent
  // MSE/hls.js players, so autoplaying them all just spins forever.
  // Show the poster by default and only spin up hls.js while hovered
  // (plus the lightbox, which plays one at a time). Click still opens
  // the lightbox for full playback on touch devices.
  const [hovered, setHovered] = useState(false)

  // Cache the displayed still (the image itself, or a video's poster frame)
  // locally so it survives the source post being deleted.
  const stillUrl = isVideo ? src : (fullsize ?? src)
  const cachedStill = useCachedImage(stillUrl)

  return (
    <div
      className="relative h-full w-full"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {playable && hovered ? (
        <HlsVideo
          src={playlistUrl}
          poster={cachedStill ?? src}
          className="h-full w-full object-cover transition group-hover:scale-105"
        />
      ) : (
        <img
          src={cachedStill ?? stillUrl}
          alt=""
          className="h-full w-full object-cover transition group-hover:scale-105"
          referrerPolicy="no-referrer"
        />
      )}
      <TypeBadge kind={kind} />
    </div>
  )
}
