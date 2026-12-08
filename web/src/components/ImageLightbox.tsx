import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { AtUri } from '@atproto/api'
import { HlsVideo } from './HlsVideo'
import { useCachedImage } from '../api/mediaCache'

export interface LightboxTile {
  postUri: string
  /** Static poster URL — always present for media tiles. Used as
   *  <video poster> and as the fallback for non-video tiles when no
   *  fullsize/playlist exists (e.g. an external link card). For
   *  text-only tiles this can be empty — the lightbox falls back to
   *  rendering `text` instead. */
  src: string
  alt?: string
  isVideo: boolean
  /** Text-only tile (no embed media) — the lightbox renders `text` in
   *  a large readable card instead of an <img>/<video>. */
  isText?: boolean
  /** Full post body — surfaced inside the lightbox for text tiles AND
   *  underneath the media for tiles that have both. */
  text?: string
  /** HLS playlist (.m3u8) for video tiles. Required for actual
   *  playback — without it, the lightbox would point <video> at the
   *  jpg poster and play nothing. Safari plays HLS natively; Chrome /
   *  Firefox stay on the poster (would need hls.js). */
  playlistUrl?: string
  /** Animated original (GIF / MP4 / WEBM) — preserved separately from
   *  the static `src` thumbnail so the lightbox can swap in a playing
   *  image for GIFs and external Tenor/Giphy embeds. */
  fullsize?: string
  source: string
  isAdult: boolean
  authorHandle?: string
  /** ISO timestamp for the "ago" ticker — post.indexedAt for own posts,
   *  like.createdAt for likes (when YOU liked it). */
  whenIso?: string
  /** Every (kind, fromHandle, whenIso) combination that surfaced
   *  this image in the current view. Used by the lightbox to render
   *  "♡ @a · 5m + ↻ @b · 12m" with per-action timestamps so the
   *  operator sees both who and when. whenIso is optional for
   *  back-compat. */
  surfacers?: { kind: string; fromHandle: string; whenIso?: string }[]
}

interface Props {
  tiles: LightboxTile[]
  /** The index inside `tiles` to open at. */
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  /** When true, blur adult tiles by default (until reveal click). */
  blurAdult: boolean
  /** Optional breakdown for the top-bar pills. */
  counts?: { total: number; safe: number; adult: number }
  /** Sensitivity mode driving the parent's filter. The lightbox uses
   *  this only to render a label — Gallery already excludes the wrong
   *  ones from `tiles`. */
  sensitivity?: 'all' | 'safe' | 'adult'
}

function bskyPostUrl(uri: string): string | null {
  try {
    const at = new AtUri(uri)
    if (at.collection !== 'app.bsky.feed.post') return null
    return `https://bsky.app/profile/${at.hostname}/post/${at.rkey}`
  } catch {
    return null
  }
}

/** Compact "Xm" — designed to fit inline in small pills. */
function agoShort(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h`
  return `${Math.floor(diff / 86_400_000)}d`
}

function ago(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 1000) return 'just now'
  const s = Math.floor(diff / 1000)
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  const sr = s - m * 60
  if (m < 60) return `${m}m ${sr}s ago`
  const h = Math.floor(m / 60)
  const mr = m - h * 60
  if (h < 24) return mr === 0 ? `${h}h ago` : `${h}h ${mr}m ago`
  const d = Math.floor(h / 24)
  const hr = h - d * 24
  if (d < 30) return hr === 0 ? `${d}d ago` : `${d}d ${hr}h ago`
  const mo = Math.floor(d / 30)
  return `${mo}mo ago`
}

/**
 * Modal image / video viewer. Receives the FILTERED tile list (whatever
 * the gallery is currently showing — sensitivity, source, etc) and a
 * starting index, then lets the user step through with arrow keys, on-
 * screen buttons, or swipe.
 */
export function ImageLightbox({
  tiles,
  index,
  onIndex,
  onClose,
  blurAdult,
  counts,
  sensitivity,
}: Props) {
  const tile = tiles[index]
  const [reveal, setReveal] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  // Reset blur reveal whenever the active tile changes.
  useEffect(() => {
    setReveal(false)
  }, [index, tile?.postUri])
  // Live ticker: 1s while the lightbox is open so the "ago" counter
  // visibly counts up while the user sits on the image.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') onIndex(Math.max(0, index - 1))
      else if (e.key === 'ArrowRight') onIndex(Math.min(tiles.length - 1, index + 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, tiles.length, onIndex, onClose])

  // Defensive sensitivity guard: if the parent's filter changes mid-view
  // and the current tile no longer matches, jump forward to the next
  // matching one (or back to the previous one if we're at the end).
  useEffect(() => {
    if (!sensitivity || sensitivity === 'all') return
    const cur = tiles[index]
    if (!cur) return
    const wantAdult = sensitivity === 'adult'
    if (cur.isAdult === wantAdult) return
    // Search forward first, then backward.
    let i = index + 1
    while (i < tiles.length) {
      if (tiles[i].isAdult === wantAdult) {
        onIndex(i)
        return
      }
      i += 1
    }
    i = index - 1
    while (i >= 0) {
      if (tiles[i].isAdult === wantAdult) {
        onIndex(i)
        return
      }
      i -= 1
    }
    // None match — close.
    onClose()
  }, [tiles, index, sensitivity, onIndex, onClose])

  // Cache the full still locally so it survives the post's deletion.
  const cachedFull = useCachedImage(tile?.fullsize ?? tile?.src, tile?.postUri)

  if (!tile) return null
  const link = bskyPostUrl(tile.postUri)
  // Fullscreen lightbox NEVER blurs: opening a tile is an explicit
  // request to see it at full size. (Grid thumbnails still honour the
  // blur-18+ setting; blurAdult/reveal kept only for the click target.)
  const blurred = false

  // Portal to <body> so the modal escapes any ancestor that creates a
  // containing block for fixed-position children. The gallery's
  // fullscreen overlay applies `backdrop-blur-sm` which traps
  // `position: fixed` to that overlay's box — without this portal the
  // lightbox would anchor to the wrong scroll origin and appear in the
  // top of the document instead of centered on the viewport.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* Counter + close */}
      <div
        className="absolute left-0 right-0 top-0 flex items-center gap-2 p-3 text-xs text-ink-200"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5">
          {index + 1} / {tiles.length}
        </span>
        {counts && sensitivity ? (
          <span
            className={clsx(
              'rounded-full border px-2 py-0.5',
              sensitivity === 'safe'
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                : sensitivity === 'adult'
                  ? 'border-rose-400/40 bg-rose-500/15 text-rose-100'
                  : 'border-white/10 bg-white/5',
            )}
            title="active sensitivity filter"
          >
            {sensitivity === 'all' ? 'all' : sensitivity === 'adult' ? '18+' : 'safe'}{' '}
            {(sensitivity === 'all'
              ? counts.total
              : sensitivity === 'adult'
                ? counts.adult
                : counts.safe
            ).toLocaleString()}
          </span>
        ) : null}
        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 uppercase">
          {tile.source}
        </span>
        {tile.isAdult ? (
          <span className="rounded-full border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 font-bold text-rose-100">
            18+
          </span>
        ) : null}
        {tile.surfacers && tile.surfacers.length > 0 ? (
          // Render every (kind, @handle) that surfaced this image as
          // a coloured pill. Critically this fires for N=1 too, so
          // a single-tab like/repost still tells the operator WHO
          // liked it — the bare authorHandle line below is the
          // *post* author, which is a different person for likes
          // and reposts.
          <span className="flex flex-wrap items-center gap-1">
            {tile.surfacers.map((s, i) => {
              const glyph =
                s.kind === 'like'
                  ? '♡'
                  : s.kind === 'repost'
                    ? '↻'
                    : s.kind === 'reply'
                      ? '↩'
                      : '✎'
              const cls =
                s.kind === 'like'
                  ? 'border-rose-400/30 bg-rose-500/10 text-rose-100'
                  : s.kind === 'repost'
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                    : s.kind === 'reply'
                      ? 'border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-100'
                      : 'border-sky-400/30 bg-sky-500/10 text-sky-100'
              const t = s.whenIso ? Date.parse(s.whenIso) : NaN
              const ago = Number.isFinite(t) ? agoShort(t, now) : ''
              return (
                <span
                  key={`${s.kind}:${s.fromHandle}:${i}`}
                  className={`rounded-full border px-1.5 py-0.5 ${cls}`}
                  title={
                    s.whenIso
                      ? `${s.fromHandle} ${s.kind} at ${new Date(s.whenIso).toLocaleString()}`
                      : undefined
                  }
                >
                  {glyph} @{s.fromHandle}
                  {ago ? <span className="ml-1 opacity-80">· {ago}</span> : null}
                </span>
              )
            })}
          </span>
        ) : null}
        {tile.authorHandle &&
        !tile.surfacers?.some((s) => s.fromHandle === tile.authorHandle) ? (
          // Post author — only shown when no surfacer pill already
          // covers the same handle (kind=post collapses author and
          // surfacer onto one line).
          <span className="text-ink-300">by @{tile.authorHandle}</span>
        ) : null}
        {tile.whenIso ? (
          <span
            className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5"
            title={new Date(tile.whenIso).toLocaleString()}
          >
            {tile.source === 'likes'
              ? 'liked '
              : tile.source === 'reposts'
                ? 'reposted '
                : ''}
            {ago(new Date(tile.whenIso).getTime(), now)}
          </span>
        ) : null}
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 hover:bg-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            open on bsky ↗
          </a>
        ) : null}
        {tile.authorHandle && tile.postUri ? (() => {
          const m = tile.postUri.match(/^at:\/\/[^/]+\/[^/]+\/([^/]+)$/)
          if (!m) return null
          return (
            <Link
              to={`/post/${encodeURIComponent(tile.authorHandle)}/${m[1]}`}
              className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 hover:bg-white/10"
              onClick={(e) => {
                e.stopPropagation()
                onClose()
              }}
            >
              ↗ thread
            </Link>
          )
        })() : null}
        <a
          href={tile.src}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 hover:bg-white/10"
          onClick={(e) => e.stopPropagation()}
        >
          fullsize ↗
        </a>
        <button
          type="button"
          className="ml-auto rounded-full border border-white/10 bg-white/5 px-2 py-0.5 hover:bg-white/10"
          onClick={onClose}
        >
          ✕ close
        </button>
      </div>

      {/* Prev */}
      <button
        type="button"
        className={clsx(
          'absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-white/10 bg-black/60 px-3 py-2 text-xl text-white hover:bg-black/80',
          index === 0 && 'opacity-30',
        )}
        disabled={index === 0}
        onClick={(e) => {
          e.stopPropagation()
          onIndex(Math.max(0, index - 1))
        }}
        aria-label="previous"
      >
        ‹
      </button>

      {/* Image / video / text */}
      <div
        className="flex max-h-[90vh] max-w-[90vw] items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {tile.isText ? (
          <div
            className={clsx(
              'max-h-[90vh] max-w-[90vw] overflow-auto rounded-2xl border border-white/15 bg-ink-900/80 p-6 text-base leading-relaxed text-ink-100 shadow-xl',
              blurred && 'blur-2xl',
            )}
            style={{ width: 'min(72ch, 90vw)' }}
            onClick={() => {
              if (blurred) setReveal(true)
            }}
          >
            <p className="whitespace-pre-wrap break-words">
              {tile.text ?? tile.alt ?? '(empty post)'}
            </p>
          </div>
        ) : tile.isVideo ? (
          // Native bsky video — HLS .m3u8 playlist. Without playlistUrl
          // the poster jpg is the only thing we have and there's
          // nothing to play, so we surface a hint instead of a silently
          // broken player.
          tile.playlistUrl ? (
            <HlsVideo
              src={tile.playlistUrl}
              poster={tile.src}
              controls
              autoPlay
              muted
              loop
              preload="metadata"
              className="max-h-[90vh] max-w-[90vw] rounded-md"
            />
          ) : (
            <div className="flex max-h-[90vh] max-w-[90vw] flex-col items-center gap-2">
              <img
                src={tile.src}
                alt={tile.alt ?? ''}
                className="max-h-[80vh] max-w-[90vw] rounded-md object-contain"
                referrerPolicy="no-referrer"
              />
              <p className="text-xs text-amber-200">
                no playlist URL on this video — open on bsky to play
              </p>
            </div>
          )
        ) : tile.fullsize && /\.(mp4|webm)(\?|$)/i.test(tile.fullsize) ? (
          // Tenor / Giphy MP4 / WEBM — render as a looping muted video
          // so animation actually plays in the modal.
          <video
            src={tile.fullsize}
            poster={tile.src}
            autoPlay
            loop
            muted
            playsInline
            controls
            className="max-h-[90vh] max-w-[90vw] rounded-md"
          />
        ) : (
          <img
            src={cachedFull ?? tile.fullsize ?? tile.src}
            alt={tile.alt ?? ''}
            className={clsx(
              'max-h-[90vh] max-w-[90vw] cursor-pointer rounded-md object-contain',
              blurred && 'blur-2xl',
            )}
            onClick={() => {
              if (blurred) setReveal(true)
            }}
            referrerPolicy="no-referrer"
          />
        )}
      </div>

      {/* Next */}
      <button
        type="button"
        className={clsx(
          'absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-white/10 bg-black/60 px-3 py-2 text-xl text-white hover:bg-black/80',
          index === tiles.length - 1 && 'opacity-30',
        )}
        disabled={index === tiles.length - 1}
        onClick={(e) => {
          e.stopPropagation()
          onIndex(Math.min(tiles.length - 1, index + 1))
        }}
        aria-label="next"
      >
        ›
      </button>

      {/* Caption */}
      {tile.alt ? (
        <div
          className="absolute bottom-3 left-1/2 max-w-[80vw] -translate-x-1/2 rounded-xl border border-white/10 bg-black/70 px-3 py-2 text-xs text-ink-100"
          onClick={(e) => e.stopPropagation()}
        >
          {tile.alt}
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
