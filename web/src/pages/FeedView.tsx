import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AtUri } from '@atproto/api'
import { api, withFreshAccess } from '../api/client'
import { useAccounts } from '../store/accounts'
import { type PostEmbedView } from '../components/PostMedia'
import {
  allImagesOf,
  isAdultPost,
  adultCategory,
  type AdultCategory,
} from '../lib/embedMedia'
import { ADULT_CATS, ALL_ADULT_ON, type AdultCats } from '../store/userFilters'
import { ImageLightbox, type LightboxTile } from '../components/ImageLightbox'
import { TilePreview } from '../components/TilePreview'
import { useUI } from '../store/ui'

interface FeedItem {
  post: {
    uri: string
    cid: string
    author: {
      did: string
      handle: string
      displayName?: string
      avatar?: string
      labels?: { val: string }[]
    }
    record?: {
      text?: string
      createdAt?: string
      labels?: { values?: { val: string }[] }
    }
    labels?: { val: string }[]
    embed?: PostEmbedView
    indexedAt: string
    likeCount?: number
    repostCount?: number
    replyCount?: number
  }
}

const RETENTION_MS = 24 * 60 * 60 * 1000
const AUTOPAGE_MAX = 6

interface FeedView {
  uri: string
  cid: string
  did: string
  creator: { did: string; handle: string; displayName?: string }
  displayName: string
  description?: string
  avatar?: string
  likeCount?: number
}

/**
 * Renders a Bluesky feed generator's posts in the main column. Reached
 * by clicking a feed in the right-side pinned-feeds panel; lets you
 * read a curated feed without leaving the app shell.
 */
export function FeedView() {
  const { encoded } = useParams<{ encoded: string }>()
  const feedUri = encoded ? decodeURIComponent(encoded) : ''
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const [feedMeta, setFeedMeta] = useState<FeedView | null>(null)
  const [items, setItems] = useState<FeedItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sfw, setSfw] = useState(true)
  const [adultCats, setAdultCats] = useState<AdultCats>({ ...ALL_ADULT_ON })
  const toggleCat = (c: AdultCategory) =>
    setAdultCats((a) => ({ ...a, [c]: !a[c] }))
  const anyAdult =
    adultCats.suggestive || adultCats.nudity || adultCats.porn || adultCats.graphic
  const [autopaging, setAutopaging] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const blurAdult = useUI((s) => s.blurAdult)

  useEffect(() => {
    if (!acc || !feedUri) return
    setBusy(true)
    setErr(null)
    setItems([])
    setCursor(null)
    void withFreshAccess(acc.id, async () => {
      // Resolve feed metadata (display name, avatar) in parallel
      // with the first page of posts.
      const [meta, page] = await Promise.all([
        api
          .xrpc<{ feeds?: FeedView[] }>({
            accountId: acc.id,
            method: 'GET',
            path: `app.bsky.feed.getFeedGenerators?feeds=${encodeURIComponent(feedUri)}`,
          })
          .catch(() => ({ feeds: [] })),
        api.xrpc<{ feed?: FeedItem[]; cursor?: string }>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.feed.getFeed?feed=${encodeURIComponent(feedUri)}&limit=30`,
        }),
      ])
      setFeedMeta(meta.feeds?.[0] ?? null)
      setItems(page.feed ?? [])
      setCursor(page.cursor ?? null)
    })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [acc, feedUri])

  async function loadMore() {
    if (!acc || !cursor) return
    setBusy(true)
    try {
      const r = await withFreshAccess(acc.id, () =>
        api.xrpc<{ feed?: FeedItem[]; cursor?: string }>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.feed.getFeed?feed=${encodeURIComponent(feedUri)}&cursor=${encodeURIComponent(cursor)}&limit=30`,
        }),
      )
      setItems((prev) => [...prev, ...(r.feed ?? [])])
      setCursor(r.cursor ?? null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Auto-paginate until we've covered the last 24h or hit AUTOPAGE_MAX
  // pages — gives the gallery a meaningful tile count without a manual
  // click-fest.
  useEffect(() => {
    if (!acc || !cursor) return
    let cancelled = false
    void (async () => {
      setAutopaging(true)
      const cutoff = Date.now() - RETENTION_MS
      let pages = 0
      let curCursor: string | null = cursor
      while (
        !cancelled &&
        curCursor &&
        pages < AUTOPAGE_MAX
      ) {
        try {
          const r: { feed?: FeedItem[]; cursor?: string } = await withFreshAccess(
            acc.id,
            () =>
              api.xrpc<{ feed?: FeedItem[]; cursor?: string }>({
                accountId: acc.id,
                method: 'GET',
                path: `app.bsky.feed.getFeed?feed=${encodeURIComponent(feedUri)}&cursor=${encodeURIComponent(curCursor!)}&limit=50`,
              }),
          )
          if (cancelled) break
          const newItems = r.feed ?? []
          setItems((prev) => [...prev, ...newItems])
          curCursor = r.cursor ?? null
          setCursor(curCursor)
          pages++
          // Stop early if the oldest item is past the 24h window.
          const last = newItems[newItems.length - 1]?.post?.indexedAt
          if (last && Date.parse(last) < cutoff) break
        } catch {
          break
        }
      }
      if (!cancelled) setAutopaging(false)
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acc, feedUri])

  // Close lightbox when the filter changes so we don't end up
  // pointing at an index that no longer exists.
  useEffect(() => {
    setLightboxIndex(null)
  }, [sfw, adultCats])

  const filtered = useMemo(() => {
    return items.filter((it) => {
      const p = it.post
      if (!p?.uri) return false
      const cat = adultCategory(p)
      return cat ? adultCats[cat] : sfw
    })
  }, [items, sfw, adultCats])

  const tiles = useMemo(() => {
    type Tile = {
      uri: string
      src: string
      alt?: string
      isVideo: boolean
      playlistUrl?: string
      fullsize?: string
      handle: string
      rkey: string | null
      adult: boolean
    }
    const out: Tile[] = []
    // Dedupe by image URL (NOT post URI) so multi-image posts emit
    // every image, but two posts that share a CDN image only render
    // once.
    const seenSrc = new Set<string>()
    for (const it of filtered) {
      const p = it.post
      if (!p?.uri) continue
      const media = allImagesOf(p.embed)
      if (media.length === 0) continue
      let rk: string | null = null
      try {
        rk = new AtUri(p.uri).rkey
      } catch {
        rk = null
      }
      const adult = isAdultPost(p)
      const handle = p.author?.handle ?? '?'
      for (const m of media) {
        if (seenSrc.has(m.src)) continue
        seenSrc.add(m.src)
        out.push({
          uri: p.uri,
          src: m.src,
          alt: m.alt,
          isVideo: m.isVideo === true,
          playlistUrl: m.playlistUrl,
          fullsize: m.fullsize,
          handle,
          rkey: rk,
          adult,
        })
      }
    }
    return out
  }, [filtered])

  if (!feedUri) {
    return <main className="p-4 text-xs text-ink-300">no feed uri.</main>
  }
  if (!acc) {
    return (
      <main className="p-4 text-xs text-ink-300">
        sign in to read this feed.
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-3xl space-y-3 p-4">
      <header className="glass-tinted flex items-center gap-3 p-3">
        {feedMeta?.avatar ? (
          <img
            src={feedMeta.avatar}
            alt=""
            className="h-12 w-12 rounded-xl object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-emerald-500/40 to-sky-500/40" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-bold text-white">
            {feedMeta?.displayName ?? 'feed'}
          </div>
          <div className="truncate text-[11px] text-ink-300">
            by @{feedMeta?.creator?.handle ?? '?'}
            {feedMeta?.likeCount != null ? ` · ❤︎ ${feedMeta.likeCount.toLocaleString()}` : ''}
          </div>
          {feedMeta?.description ? (
            <p className="mt-1 text-[11px] text-ink-200 line-clamp-2">
              {feedMeta.description}
            </p>
          ) : null}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <span className="text-ink-400 mr-1">filter</span>
        <ToggleBtn label="sfw" active={sfw} onClick={() => setSfw(!sfw)} />
        {ADULT_CATS.map((c) => (
          <ToggleBtn
            key={c}
            label={c}
            active={adultCats[c]}
            onClick={() => toggleCat(c)}
          />
        ))}
        {autopaging ? (
          <span className="ml-2 text-[10px] text-ink-400">filling 24h…</span>
        ) : null}
        <span className="ml-auto text-[10px] text-ink-500">
          {filtered.length} of {items.length} loaded
        </span>
      </div>

      {err ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}

      {busy && items.length === 0 ? (
        <div className="text-xs text-ink-300">loading feed…</div>
      ) : null}

      {tiles.length === 0 && !busy ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            no media in this feed yet — load more or wait for new posts.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-4">
              {tiles.map((t, idx) => (
                <button
                  key={t.src}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="group relative aspect-square overflow-hidden rounded-md border border-white/10 bg-white/5 hover:border-white/30"
                  title={`@${t.handle}`}
                >
                  <TilePreview
                    src={t.src}
                    fullsize={t.fullsize}
                    isVideo={t.isVideo}
                    playlistUrl={t.playlistUrl}
                  />
                  <span className="absolute left-1 top-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-white">
                    @{t.handle}
                  </span>
                  {t.adult ? (
                    <span className="absolute right-1 top-1 rounded-full border border-rose-400/30 bg-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-white">
                      18+
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            {lightboxIndex != null ? (
              <ImageLightbox
                tiles={tiles.map<LightboxTile>((t) => ({
                  postUri: t.uri,
                  src: t.src,
                  alt: t.alt,
                  isVideo: t.isVideo,
                  playlistUrl: t.playlistUrl,
                  fullsize: t.fullsize,
                  source: 'feed',
                  isAdult: t.adult,
                  authorHandle: t.handle,
                }))}
                index={lightboxIndex}
                onIndex={setLightboxIndex}
                onClose={() => setLightboxIndex(null)}
                blurAdult={blurAdult}
                counts={{
                  total: tiles.length,
                  safe: tiles.filter((t) => !t.adult).length,
                  adult: tiles.filter((t) => t.adult).length,
                }}
                sensitivity={
                  sfw && anyAdult ? 'all' : anyAdult ? 'adult' : 'safe'
                }
              />
            ) : null}
          </>
        )
      }

      {cursor ? (
        <div className="flex justify-center py-4">
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => void loadMore()}
            disabled={busy}
          >
            {busy ? 'loading…' : '⤓ load more'}
          </button>
        </div>
      ) : items.length > 0 ? (
        <div className="text-center text-xs text-ink-400 py-4">end of feed</div>
      ) : null}
    </main>
  )
}

function ToggleBtn({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? 'rounded-full border border-[#41526e] bg-white/10 px-2 py-0.5 text-[11px] text-white'
          : 'rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-200 hover:bg-white/10'
      }
    >
      {label}
    </button>
  )
}
