import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Discovery } from './Discovery'
import { Gallery, type GalleryBuffer } from './Profile'
import {
  UserGallery,
  type UserGalleryItem,
  colorForHandle,
} from '../components/UserGallery'
import { hydrateActors, type ActorProfileLite } from '../api/hydrateActors'
import { useGroups } from '../store/groups'
import { LiveAgo } from '../components/LiveAgo'
import { RefreshIcon } from '../components/Icons'
import {
  useFeedSource,
  type FeedSource,
  type PinnedSource,
} from '../store/feedSource'
import {
  useUserFilters,
  userFilterFor,
  anyAdultOn,
  filterPasses,
} from '../store/userFilters'
import { useTabs } from '../store/tabs'
import { api, withFreshAccess } from '../api/client'
import {
  COLLECTIONS,
  activeCount,
  pullCollection,
  type CollectionKey,
} from '../api/pull'
import {
  getCachedProfileByDid,
  listAllCached,
  listCached,
  listLikersForTarget,
  upsertProfile,
  type CachedRecordRow,
} from '../cache/db'
import { useAiSettings } from '../store/aiSettings'
import { useAiFeed, aiFeedAgentId, aiFeedBuildKey } from '../store/aiFeed'
import { useUnlocked } from '../store/auth'
import { useIsMobile } from '../hooks/useIsMobile'

/** Cap gallery columns on phones so tiles stay tappable (square media reads
 *  best at ~3 across); desktop keeps the operator's chosen count. */
const capCols = (n: number, mobile: boolean) => (mobile ? Math.min(n, 3) : n)
import { callAgent, parseJsonish } from '../api/aiCall'
import clsx from 'clsx'
import { useAccounts } from '../store/accounts'
import { useUI } from '../store/ui'
import { ScheduleDialog } from '../scheduler/dialog'
import { PostMedia, type PostEmbedView } from '../components/PostMedia'
import { autoSync } from '../api/autoSync'
import { hydratePostUris, type HydratedPost } from '../api/hydratePosts'
import { useAiOutput } from '../store/aiOutput'
import { useActivityState } from '../store/activityState'
import { isApiBlocked, useApiHealth } from '../store/apiHealth'
import {
  ActivityChart,
  HandleSwimLanes,
  PairOverlapTable,
  PerHandleBars,
} from '../components/ActivityChart'
import { ImageLightbox, type LightboxTile } from '../components/ImageLightbox'
import { TilePreview } from '../components/TilePreview'
import { useGalleryPrefs, type GalleryKind } from '../store/galleryPrefs'
import {
  allImagesOf,
  firstImageOf,
  isAdultPost as isAdultPostShared,
  adultCategory,
  type AdultCategory,
} from '../lib/embedMedia'
import { MarkdownWithHandles } from '../components/MarkdownWithHandles'
import {
  computeOverlapHeat,
  postedMs,
  clockMs,
  fullClockMs,
  formatGap,
} from '../lib/overlapHeat'
import { PostOpenLink } from '../components/PostOpenLink'

interface FeedItem {
  post: {
    uri: string
    cid: string
    author: { did: string; handle: string; displayName?: string; avatar?: string }
    record: { text?: string; createdAt?: string; reply?: { parent?: { uri?: string }; root?: { uri?: string } } }
    embed?: PostEmbedView
    indexedAt: string
    likeCount?: number
    repostCount?: number
    replyCount?: number
  }
}

const DISCOVER_FEED =
  'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot'

export function Home() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const tab = useUI((s) => s.homeTab)

  // Background auto-sync for the active account (covers follows + blocks
  // tabs without the user clicking a thing). Throttled to the 5-min
  // cooldown inside autoSync — a re-mount is cheap.
  useEffect(() => {
    if (!acc) return
    const ctrl = new AbortController()
    void autoSync({
      targetHandle: acc.handle,
      targetDid: acc.did,
      signal: ctrl.signal,
    })
    return () => {
      ctrl.abort()
    }
  }, [acc])

  if (!acc) {
    return (
      <main className="w-full p-4 text-sm text-ink-200">
        <div className="glass-tinted p-4">
          <h2 className="mb-1 text-base font-bold">no account active</h2>
          <p>
            Add a Bluesky account on the left rail to see your feed, profile,
            follows and blocks here. Each account has its own local cache —
            switching accounts swaps the data, no re-pull required.
          </p>
          <Link
            to="/login"
            className="glass-button mt-3 inline-block"
            style={{ borderColor: '#41526e', color: 'var(--accent-strong)' }}
          >
            + add account
          </Link>
        </div>
      </main>
    )
  }

  return (
    <main className="w-full p-4">
      {tab === 'feed' ? <FeedGallery key={`o-${acc.id}`} accountId={acc.id} /> : null}
      {tab === 'discovery' ? <Discovery /> : null}
      {tab === 'profile' ? <ProfileTab key={`p-${acc.id}`} /> : null}
      {tab === 'follows' ? <FollowsList key={`fl-${acc.id}`} /> : null}
      {tab === 'blocks' ? <RecordsTab key={`b-${acc.id}`} kind="blocks" /> : null}
      {tab === 'activity' ? <ActivityHome key={`a-${acc.id}`} /> : null}
      {tab === 'ai' ? <AiHome /> : null}
      {tab === 'saved' ? <FeedsTab key={`fd-${acc.id}`} /> : null}
    </main>
  )
}

/* ───────── feed (discover) + follows (timeline) ───────── */

/* ───────── feed (gallery-only: following · discovery · pinned) ───────── */

/**
 * The Feed destination — a single heat-coloured gallery whose source the
 * operator switches between their following timeline, the discover feed, and
 * any pinned feeds / lists. Gallery only (no list view). Heat colours only
 * fire between tiles from DIFFERENT authors.
 */
function FeedGallery({ accountId }: { accountId: string }) {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === accountId))
  const blurAdult = useUI((s) => s.blurAdult)
  const ribbonCollapsed = useUI((s) => s.contentCollapsed)
  const galleryColumns = useGalleryPrefs((s) => s.columns)
  const isMobile = useIsMobile()
  const setGalleryColumns = useGalleryPrefs((s) => s.setColumns)
  const galleryKinds = useGalleryPrefs((s) => s.kinds)
  const toggleGalleryKind = useGalleryPrefs((s) => s.toggleKind)
  const sfw = useActivityState((s) => s.sfw)
  const setSfw = useActivityState((s) => s.setSfw)
  const adultCats = useActivityState((s) => s.adultCats)
  const nsfw = anyAdultOn(adultCats)

  // Feed source / range / pinned now live in a store so the RIGHT panel
  // can drive them (Shell B: feed controls live in the right column).
  const source = useFeedSource((s) => s.source)
  const days = useFeedSource((s) => s.days)
  const refreshNonce = useFeedSource((s) => s.refreshNonce)
  const setPinned = useFeedSource((s) => s.setPinned)
  const setPinBusy = useFeedSource((s) => s.setPinBusy)
  const setPinErr = useFeedSource((s) => s.setPinErr)
  const [items, setItems] = useState<FeedItem[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  // Tile hover action sheet (§10.7) — like/repost/reply/follow, now or
  // scheduled, via the existing ScheduleDialog.
  const [actionDialog, setActionDialog] = useState<
    | null
    | {
        kind: 'like' | 'repost' | 'reply' | 'follow'
        subject: string
        subjectCid?: string
        parentText?: string
        authorHandle?: string
      }
  >(null)

  // Per-source cache so toggling between sources is instant and resumes
  // paginating where it left off rather than refetching from scratch.
  const cacheRef = useRef<
    Map<string, { items: FeedItem[]; cursor: string | null; done: boolean }>
  >(new Map())
  const runRef = useRef(0)
  const refreshSeenRef = useRef(0)
  const sourceKey =
    source.kind === 'feed' || source.kind === 'list'
      ? `${source.kind}:${source.uri}`
      : source.kind

  // Pinned feeds + lists (once per account) for the source bar.
  useEffect(() => {
    if (!acc || acc.deactivated) {
      setPinned([])
      return
    }
    setPinBusy(true)
    setPinErr(null)
    void withFreshAccess(acc.id, async () => {
      const prefs = await api.xrpc<{ preferences?: SavedFeedsPref[] }>({
        accountId: acc.id,
        method: 'GET',
        path: 'app.bsky.actor.getPreferences',
      })
      const feedUris: string[] = []
      const listUris: string[] = []
      for (const p of prefs.preferences ?? []) {
        if (p.$type === 'app.bsky.actor.defs#savedFeedsPrefV2' && Array.isArray(p.items)) {
          for (const it of p.items) {
            if (!it.pinned) continue
            if (it.type === 'feed') feedUris.push(it.value)
            else if (it.type === 'list') listUris.push(it.value)
          }
        } else if (p.$type === 'app.bsky.actor.defs#savedFeedsPref') {
          for (const u of p.pinned ?? []) feedUris.push(u)
        }
      }
      const out: PinnedSource[] = []
      if (feedUris.length) {
        const qs = feedUris.map((u) => 'feeds=' + encodeURIComponent(u)).join('&')
        const got = await api.xrpc<{ feeds?: FeedView[] }>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.feed.getFeedGenerators?${qs}`,
        })
        for (const f of got.feeds ?? [])
          out.push({ uri: f.uri, name: f.displayName, kind: 'feed' })
      }
      for (const lu of listUris) {
        try {
          const r = await api.xrpc<{ list?: { name?: string } }>({
            accountId: acc.id,
            method: 'GET',
            path: `app.bsky.graph.getList?list=${encodeURIComponent(lu)}&limit=1`,
          })
          out.push({ uri: lu, name: r.list?.name ?? 'list', kind: 'list' })
        } catch {
          /* skip a list we can't resolve */
        }
      }
      // Drop a pinned feed that's the same as the built-in Discover button.
      setPinned(out.filter((p) => p.uri !== DISCOVER_FEED))
    })
      .catch((e) => setPinErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setPinBusy(false))
  }, [acc?.id, acc?.deactivated])

  // Posts for the active source — resumes from cache, then auto-paginates
  // back over the chosen day range so the gallery fills every time.
  useEffect(() => {
    if (!acc || acc.deactivated) {
      setItems([])
      return
    }
    const accId = acc.id
    const myRun = ++runRef.current
    let cancelled = false
    const DAY_MS = 86_400_000
    const MAX_PAGES = 14
    const cutoff = Date.now() - days * DAY_MS
    const pathFor = (cur: string | null) => {
      const c = cur ? `&cursor=${encodeURIComponent(cur)}` : ''
      if (source.kind === 'discovery')
        return `app.bsky.feed.getFeed?feed=${encodeURIComponent(DISCOVER_FEED)}&limit=50${c}`
      if (source.kind === 'likes')
        return `app.bsky.feed.getActorLikes?actor=${encodeURIComponent(acc.did)}&limit=50${c}`
      if (source.kind === 'feed')
        return `app.bsky.feed.getFeed?feed=${encodeURIComponent(source.uri)}&limit=50${c}`
      if (source.kind === 'list')
        return `app.bsky.feed.getListFeed?list=${encodeURIComponent(source.uri)}&limit=50${c}`
      return `app.bsky.feed.getTimeline?limit=50${c}`
    }
    const oldestMs = (its: FeedItem[]) => {
      const last = its[its.length - 1]?.post
      return last ? postedMs(last) : Infinity
    }

    setErr(null)
    setLightboxIndex(null)

    // Honour an explicit refresh by dropping this source's cache.
    if (refreshNonce !== refreshSeenRef.current) {
      cacheRef.current.delete(sourceKey)
    }
    const cache = cacheRef.current.get(sourceKey)
    let collected: FeedItem[] = cache ? [...cache.items] : []
    const seen = new Set(collected.map((i) => i.post?.uri).filter(Boolean) as string[])
    let cursor: string | null = cache?.cursor ?? null
    let done = cache?.done ?? false
    setItems(collected)

    async function run() {
      // Already have enough history cached for this range — show it as-is.
      if (collected.length && oldestMs(collected) < cutoff) {
        if (myRun === runRef.current) refreshSeenRef.current = refreshNonce
        return
      }
      setBusy(true)
      try {
        let pages = 0
        while (!cancelled && !done && pages < MAX_PAGES) {
          if (collected.length && oldestMs(collected) < cutoff) break
          const data = await withFreshAccess(accId, () =>
            api.xrpc<{ feed?: FeedItem[]; cursor?: string }>({
              accountId: accId,
              method: 'GET',
              path: pathFor(cursor),
            }),
          )
          if (cancelled || myRun !== runRef.current) return
          const page = data.feed ?? []
          for (const it of page) {
            const uri = it.post?.uri
            if (uri && !seen.has(uri)) {
              seen.add(uri)
              collected.push(it)
            }
          }
          cursor = data.cursor ?? null
          done = !cursor || page.length === 0
          pages++
          setItems([...collected])
          cacheRef.current.set(sourceKey, { items: collected, cursor, done })
        }
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e))
      } finally {
        if (myRun === runRef.current) {
          refreshSeenRef.current = refreshNonce
          if (!cancelled) setBusy(false)
        }
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [acc?.id, acc?.deactivated, sourceKey, source, days, refreshNonce])

  type FTile = {
    uri: string
    cid: string
    src: string
    alt?: string
    isVideo: boolean
    isText: boolean
    text?: string
    playlistUrl?: string
    fullsize?: string
    author: string
    authorDid?: string
    isAdult: boolean
    ms: number
  }
  const tiles = useMemo<FTile[]>(() => {
    const wantTxt = galleryKinds.includes('txt')
    const wantImg = galleryKinds.includes('img')
    const wantVid = galleryKinds.includes('vid')
    // Sensitivity gate — non-adult → sfw; adult → its category flag.
    // All flags off intentionally shows nothing.
    const passSens = (cat: AdultCategory | null) => (cat ? adultCats[cat] : sfw)
    const out: FTile[] = []
    const seen = new Set<string>()
    for (const it of items) {
      const p = it.post
      if (!p?.uri) continue
      const cat = adultCategory(p)
      const adult = cat !== null
      if (!passSens(cat)) continue
      const ms = postedMs(p)
      const author = p.author.handle
      const authorDid = p.author.did
      const media = allImagesOf(p.embed)
      if (media.length === 0) {
        if (!wantTxt) continue
        const txt = (p.record.text ?? '').trim()
        if (!txt) continue
        out.push({ uri: p.uri, cid: p.cid, src: '', isVideo: false, isText: true, text: txt, author, authorDid, isAdult: adult, ms })
      } else {
        for (const m of media) {
          const isVid = m.isVideo === true
          if (isVid ? !wantVid : !wantImg) continue
          if (seen.has(m.src)) continue
          seen.add(m.src)
          out.push({
            uri: p.uri,
            cid: p.cid,
            src: m.src,
            alt: m.alt,
            isVideo: isVid,
            isText: false,
            text: p.record.text,
            playlistUrl: m.playlistUrl,
            fullsize: m.fullsize,
            author,
            authorDid,
            isAdult: adult,
            ms,
          })
        }
      }
    }
    out.sort((a, b) => b.ms - a.ms)
    return out
  }, [items, galleryKinds, sfw, adultCats])

  const contributors = useMemo(
    () => new Set(tiles.map((t) => t.author)).size,
    [tiles],
  )

  function srcBtn(active: boolean) {
    return active
      ? 'block-active px-2 py-0.5 text-[11px]'
      : 'border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-200 hover:bg-white/10'
  }

  if (acc?.deactivated) {
    return (
      <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-100">
        <div className="mb-1 font-bold uppercase tracking-widest">
          live feed unavailable
        </div>
        <p>
          @{acc.handle} is deactivated, so we can't fetch a fresh feed. The
          follows / blocks / profile tabs still render from cache.
        </p>
      </div>
    )
  }

  return (
    <div>
      <div
        className={clsx(
          'mb-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-400',
          ribbonCollapsed && 'hidden',
        )}
      >
        {acc ? (
          <span className="text-ink-300">
            as <strong className="text-white">@{acc.handle}</strong>
          </span>
        ) : null}
        <span className="tabular-nums text-ink-500">
          {tiles.length} tiles · {contributors} account{contributors === 1 ? '' : 's'}
        </span>
        {busy ? (
          <span className="flex items-center gap-1 text-[color:var(--accent-strong)]">
            <span className="inline-block h-2 w-2 animate-pulse bg-[color:var(--accent-strong)]" />
            pulling…
          </span>
        ) : (
          <span className="text-ink-600" title="served from the local cache — only new posts are fetched">
            · cached
          </span>
        )}
        <span className="mx-1 h-4 w-px bg-white/10" />
        <span className="text-ink-400">cols</span>
        <input
          type="range"
          min={2}
          max={12}
          step={1}
          value={galleryColumns}
          onChange={(e) => setGalleryColumns(parseInt(e.target.value, 10))}
          className="w-28 accent-[#6a7aa0]"
          aria-label="gallery columns"
        />
        <span className="w-5 text-right tabular-nums text-white">{galleryColumns}</span>
        <span className="text-ink-500">· filters → right panel ▸</span>
      </div>

      {err ? (
        <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      {busy && tiles.length === 0 ? (
        <div className="text-xs text-ink-300">loading feed…</div>
      ) : null}
      {!busy && tiles.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
          nothing to show in this source yet.
        </div>
      ) : null}

      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${capCols(galleryColumns, isMobile)}, minmax(0, 1fr))` }}
      >
        {tiles.map((t, idx) => {
          return (
            <button
              key={t.isText ? `txt:${t.uri}:${idx}` : `${t.src}:${idx}`}
              type="button"
              onClick={() => setLightboxIndex(idx)}
              className="group relative aspect-square overflow-hidden rounded-md border border-white/[0.07] bg-white/5 hover:border-white/30"
              title={`@${t.author}`}
            >
              {t.isText ? (
                <div className="flex h-full w-full flex-col gap-1 px-2 pb-7 pt-7 text-left">
                  <span className="text-[9px] uppercase tracking-wide text-ink-400">
                    ✎ @{t.author}
                  </span>
                  <p
                    className="line-clamp-[10] overflow-hidden whitespace-pre-wrap break-words text-ink-100"
                    style={{ fontSize: '12px', lineHeight: 1.35 }}
                  >
                    {t.text}
                  </p>
                </div>
              ) : (
                <div
                  className={
                    blurAdult && t.isAdult
                      ? 'h-full w-full blur-md transition group-hover:blur-0'
                      : 'h-full w-full'
                  }
                >
                  <TilePreview
                    src={t.src}
                    fullsize={t.fullsize}
                    isVideo={t.isVideo}
                    playlistUrl={t.playlistUrl}
                  />
                </div>
              )}
              <span className="absolute left-1 top-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-white">
                @{t.author}
              </span>
              {t.isAdult ? (
                <span className="absolute right-1 top-1 rounded-full border border-rose-400/30 bg-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-white">
                  18+
                </span>
              ) : null}
              {/* hover action sheet — like / repost / reply / follow */}
              <span className="absolute inset-x-1 top-1/2 z-10 flex -translate-y-1/2 items-center justify-center gap-1 opacity-0 transition group-hover:opacity-100">
                {(
                  [
                    { k: 'like', label: '♡' },
                    { k: 'repost', label: '↻' },
                    { k: 'reply', label: '💬' },
                    { k: 'follow', label: '⊕' },
                  ] as { k: 'like' | 'repost' | 'reply' | 'follow'; label: string }[]
                ).map((a) => (
                  <span
                    key={a.k}
                    role="button"
                    tabIndex={-1}
                    title={`${a.k} — now or scheduled`}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (a.k === 'follow') {
                        if (!t.authorDid) return
                        setActionDialog({
                          kind: 'follow',
                          subject: t.authorDid,
                          authorHandle: t.author,
                        })
                      } else {
                        setActionDialog({
                          kind: a.k,
                          subject: t.uri,
                          subjectCid: t.cid,
                          parentText: t.text,
                          authorHandle: t.author,
                        })
                      }
                    }}
                    className="cursor-pointer bg-black/75 px-2 py-1 text-[12px] leading-none text-white hover:bg-[#41526e] hover:text-white"
                  >
                    {a.label}
                  </span>
                ))}
              </span>
              {t.ms > 0 ? (
                <span
                  className="absolute bottom-1 right-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-ink-100"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                  title={fullClockMs(t.ms)}
                >
                  <LiveAgo whenMs={t.ms} />
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {lightboxIndex != null ? (
        <ImageLightbox
          tiles={tiles.map<LightboxTile>((t) => ({
            postUri: t.uri,
            src: t.src,
            alt: t.alt,
            isVideo: t.isVideo,
            isText: t.isText,
            text: t.text,
            playlistUrl: t.playlistUrl,
            fullsize: t.fullsize,
            source: 'feed',
            isAdult: t.isAdult,
            authorHandle: t.author,
            whenIso: new Date(t.ms).toISOString(),
          }))}
          index={lightboxIndex}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          blurAdult={blurAdult}
          counts={{
            total: tiles.length,
            safe: tiles.filter((t) => !t.isAdult).length,
            adult: tiles.filter((t) => t.isAdult).length,
          }}
        />
      ) : null}
      {actionDialog ? (
        <ScheduleDialog
          open
          kind={actionDialog.kind}
          subject={actionDialog.subject}
          subjectCid={actionDialog.subjectCid}
          replyParentUri={
            actionDialog.kind === 'reply' ? actionDialog.subject : undefined
          }
          replyRootUri={
            actionDialog.kind === 'reply' ? actionDialog.subject : undefined
          }
          replyParentText={actionDialog.parentText}
          replyParentAuthorHandle={actionDialog.authorHandle}
          onClose={() => setActionDialog(null)}
        />
      ) : null}
    </div>
  )
}

/* ───────── profile (active account's own) ───────── */

interface FullProfile {
  did: string
  handle: string
  displayName?: string
  description?: string
  avatar?: string
  banner?: string
  followsCount?: number
  followersCount?: number
  postsCount?: number
}

function ProfileTab() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const [p, setP] = useState<FullProfile | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [fromCache, setFromCache] = useState(false)
  // Per-handle gallery buffer, mirroring the /profile page so the
  // gallery keeps its browse state across home-tab switches.
  const galleryBuffersRef = useRef<Map<string, GalleryBuffer>>(new Map())

  useEffect(() => {
    if (!acc) return
    let cancelled = false
    setBusy(true)
    setErr(null)
    setFromCache(false)
    void (async () => {
      // Always read whatever's in IndexedDB first so deactivated /
      // offline / rate-limited accounts still render their last-known
      // state instantly. The gallery below reads its tiles from the
      // records cache regardless, so we only need the profile header.
      const cachedProfile = await getCachedProfileByDid(acc.did)
      if (cachedProfile?.profile && !cancelled) {
        setP(cachedProfile.profile as unknown as FullProfile)
        setFromCache(true)
      } else if (!cancelled) {
        // Fallback: if db.profiles is empty (e.g. boot hydration ran
        // before v0.18.14 added the upsertProfile path), synthesize a
        // minimal profile from the persisted Zustand Account record
        // so we still render the rail-known handle / displayName /
        // avatar instead of "no cached profile yet".
        setP({
          did: acc.did,
          handle: acc.handle,
          displayName: acc.displayName ?? undefined,
          avatar: acc.avatar ?? undefined,
        } as FullProfile)
        setFromCache(true)
      }
      // Dead account → stop here; the gallery renders from cache.
      if (acc.deactivated) {
        if (!cancelled) setBusy(false)
        return
      }
      try {
        const prof = await withFreshAccess(acc.id, () =>
          api.xrpc<FullProfile>({
            accountId: acc.id,
            method: 'GET',
            path: `app.bsky.actor.getProfile?actor=${encodeURIComponent(acc.did)}`,
          }),
        )
        if (cancelled) return
        setP(prof)
        setFromCache(false)
        // Persist the fresh profile so deactivated/offline runs see it next time.
        await upsertProfile({
          did: prof.did ?? acc.did,
          handle: prof.handle ?? acc.handle,
          uri: `at://${prof.did ?? acc.did}`,
          profile: prof as unknown as Record<string, unknown>,
          fetched_at: Date.now(),
        })
      } catch (e) {
        if (cancelled) return
        // If we already painted from cache, stay quiet and just note
        // we're in cache-only mode. Only surface the error if we have
        // literally nothing to show.
        if (!cachedProfile) {
          setErr(e instanceof Error ? e.message : String(e))
        } else {
          setFromCache(true)
        }
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [acc])

  if (!acc) return null
  if (busy && !p) return <div className="text-xs text-ink-300">loading profile…</div>
  if (err && !p) {
    return (
      <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
        {err}
      </div>
    )
  }
  if (!p) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
        no cached profile yet for @{acc.handle}. Pull data once while the account
        is live and it'll render here even after deactivation.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {fromCache ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
          showing cached profile —{' '}
          {acc.deactivated
            ? 'live calls paused while this account is deactivated'
            : 'live call failed, falling back to last-known data'}
          .
        </div>
      ) : null}
      <div className="glass-tinted overflow-hidden">
        {p.banner ? (
          <img src={p.banner} alt="" className="h-32 w-full object-cover" />
        ) : (
          <div className="h-12 w-full bg-gradient-to-r from-sky-500/30 to-violet-500/30" />
        )}
        <div className="flex items-end gap-3 p-4">
          {p.avatar ? (
            <img
              src={p.avatar}
              alt=""
              className="-mt-12 h-20 w-20 rounded-2xl border-4 border-ink-900 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="-mt-12 h-20 w-20 rounded-2xl border-4 border-ink-900 bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold text-white">
              {p.displayName ?? '@' + p.handle}
            </div>
            <div className="text-xs text-ink-300">@{p.handle}</div>
            <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-ink-300">
              <span>
                <strong className="text-white">{p.followsCount?.toLocaleString() ?? 0}</strong>{' '}
                following
              </span>
              <span>
                <strong className="text-white">{p.followersCount?.toLocaleString() ?? 0}</strong>{' '}
                followers
              </span>
              <span>
                <strong className="text-white">{p.postsCount?.toLocaleString() ?? 0}</strong>{' '}
                posts
              </span>
            </div>
          </div>
        </div>
        {p.description ? (
          <p className="border-t border-white/10 px-4 py-3 text-sm text-ink-100 whitespace-pre-wrap">
            {p.description}
          </p>
        ) : null}
      </div>

      {/* Gallery-only — same media gallery as the /profile page (posts /
          replies / reposts / likes via the source pills). No list view. */}
      <Gallery
        key={p.handle.toLowerCase()}
        targetHandle={p.handle}
        targetDid={p.did}
        accountId={acc.id}
        knownPostsTotal={p.postsCount ?? null}
        fullPullRunning={false}
        sharedBufferRef={galleryBuffersRef}
        controlsInPanel
      />
    </div>
  )
}

/* ───────── feeds tab (saved + pinned feedgens) ───────── */

interface SavedFeedsPref {
  $type?: string
  items?: { id: string; type: string; value: string; pinned: boolean }[]
  pinned?: string[]
  saved?: string[]
}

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

function FeedsTab() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const [feeds, setFeeds] = useState<FeedView[]>([])
  const [pinnedSet, setPinnedSet] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [openFeed, setOpenFeed] = useState<FeedView | null>(null)
  const [posts, setPosts] = useState<FeedItem[]>([])

  useEffect(() => {
    if (!acc) return
    if (acc.deactivated) {
      setBusy(false)
      setErr(null)
      setFeeds([])
      return
    }
    setBusy(true)
    setErr(null)
    void withFreshAccess(acc.id, async () => {
      const prefs = await api.xrpc<{ preferences?: SavedFeedsPref[] }>({
        accountId: acc.id,
        method: 'GET',
        path: 'app.bsky.actor.getPreferences',
      })
      const allUris = new Set<string>()
      const pinned = new Set<string>()
      for (const p of prefs.preferences ?? []) {
        if (p.$type === 'app.bsky.actor.defs#savedFeedsPrefV2' && Array.isArray(p.items)) {
          for (const it of p.items) {
            if (it.type !== 'feed') continue
            allUris.add(it.value)
            if (it.pinned) pinned.add(it.value)
          }
        } else if (p.$type === 'app.bsky.actor.defs#savedFeedsPref') {
          for (const u of p.saved ?? []) allUris.add(u)
          for (const u of p.pinned ?? []) {
            allUris.add(u)
            pinned.add(u)
          }
        }
      }
      setPinnedSet(pinned)
      if (allUris.size === 0) {
        setFeeds([])
        return
      }
      const qs = Array.from(allUris)
        .map((u) => 'feeds=' + encodeURIComponent(u))
        .join('&')
      const got = await api.xrpc<{ feeds?: FeedView[] }>({
        accountId: acc.id,
        method: 'GET',
        path: `app.bsky.feed.getFeedGenerators?${qs}`,
      })
      setFeeds(got.feeds ?? [])
    })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [acc])

  async function open(f: FeedView) {
    if (!acc) return
    setOpenFeed(f)
    setPosts([])
    try {
      const r = await withFreshAccess(acc.id, () =>
        api.xrpc<{ feed?: FeedItem[] }>({
          accountId: acc.id,
          method: 'GET',
          path: `app.bsky.feed.getFeed?feed=${encodeURIComponent(f.uri)}&limit=30`,
        }),
      )
      setPosts(r.feed ?? [])
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  if (acc?.deactivated)
    return (
      <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-100">
        <div className="mb-1 font-bold uppercase tracking-widest">
          saved feeds need a live session
        </div>
        <p>
          Saved / pinned feed metadata lives in <code>app.bsky.actor.getPreferences</code>{' '}
          which requires authenticated calls. While @{acc.handle} is deactivated
          we can't refresh this list. The follows / blocks / profile / affinity
          tabs still render from cache.
        </p>
      </div>
    )
  if (busy && feeds.length === 0)
    return <div className="text-xs text-ink-300">loading saved feeds…</div>
  if (err)
    return (
      <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
        {err}
      </div>
    )
  if (feeds.length === 0)
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
        no saved or pinned feeds. Pin some on bsky.app and they'll show here.
      </div>
    )

  if (openFeed) {
    return (
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => {
              setOpenFeed(null)
              setPosts([])
            }}
          >
            ◀ all feeds
          </button>
          <h3 className="text-base font-bold text-white">{openFeed.displayName}</h3>
          <span className="text-[11px] text-ink-300">
            by @{openFeed.creator.handle}
          </span>
        </div>
        <div className="space-y-2">
          {posts.map((it) => (
            <article key={it.post.uri} className="glass p-3 text-sm">
              <header className="mb-1 flex items-center gap-2 text-xs">
                {it.post.author.avatar ? (
                  <img
                    src={it.post.author.avatar}
                    alt=""
                    className="h-6 w-6 rounded-md object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                <span className="font-semibold text-white">
                  {it.post.author.displayName ?? '@' + it.post.author.handle}
                </span>
                <span className="text-ink-400">@{it.post.author.handle}</span>
              </header>
              <p className="whitespace-pre-wrap text-ink-100">
                {it.post.record.text ?? ''}
              </p>
            </article>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {feeds.map((f) => (
        <button
          type="button"
          key={f.uri}
          onClick={() => open(f)}
          className="glass flex items-start gap-2 p-3 text-left text-xs hover:bg-white/10"
        >
          {f.avatar ? (
            <img
              src={f.avatar}
              alt=""
              className="h-10 w-10 shrink-0 rounded-lg object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="h-10 w-10 shrink-0 rounded-lg bg-gradient-to-br from-emerald-500/40 to-sky-500/40" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate text-sm font-semibold text-white">
                {f.displayName}
              </span>
              {pinnedSet.has(f.uri) ? (
                <span
                  className="rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] uppercase tracking-widest text-amber-100"
                  title="pinned"
                >
                  ★ pinned
                </span>
              ) : null}
            </div>
            <div className="truncate text-[10px] text-ink-300">
              by @{f.creator.handle} · ❤︎ {f.likeCount ?? 0}
            </div>
            {f.description ? (
              <p className="mt-1 line-clamp-2 text-[11px] text-ink-200">
                {f.description}
              </p>
            ) : null}
          </div>
        </button>
      ))}
    </div>
  )
}

/* ───────── follows tab (the actual list of who you follow) ───────── */

function FollowsList() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const navigate = useNavigate()
  const [rows, setRows] = useState<CachedRecordRow[]>([])
  const [count, setCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [actors, setActors] = useState<Map<string, ActorProfileLite>>(new Map())

  const handle = acc?.handle.toLowerCase() ?? ''

  async function refresh() {
    if (!handle) return
    const list = await listCached(handle, COLLECTIONS.follows, 0, 5000)
    setRows(list)
    setCount(await activeCount('follows'))
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle])

  async function pull(full = false) {
    setBusy(true)
    setErr(null)
    setProgress(0)
    try {
      const res = await pullCollection('follows', {
        full,
        onProgress: (p) => setProgress(p.pulled),
      })
      if (res.error) setErr(res.error)
      await refresh()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Hydrate follow-subject DIDs → profiles so the gallery shows real
  // avatars + handles instead of raw DIDs.
  useEffect(() => {
    if (rows.length === 0) return
    const dids = rows
      .map((r) => (r.value as { subject?: string }).subject)
      .filter((s): s is string => !!s && s.startsWith('did:'))
    if (dids.length === 0) return
    let cancelled = false
    void hydrateActors(dids.slice(0, 500)).then((map) => {
      if (!cancelled) setActors(map)
    })
    return () => {
      cancelled = true
    }
  }, [rows])

  const items = useMemo<UserGalleryItem[]>(
    () =>
      rows.map((r) => {
        const v = r.value as { subject?: string; createdAt?: string }
        const did = v.subject ?? ''
        const actor = did ? actors.get(did) : undefined
        return {
          did,
          handle: actor?.handle ?? '',
          displayName: actor?.displayName,
          avatar: actor?.avatar,
          missing: actor?.missing,
          subtitle: actor?.handle ? '@' + actor.handle : did || '(unknown)',
          lastActiveIso: typeof v.createdAt === 'string' ? v.createdAt : undefined,
        }
      }),
    [rows, actors],
  )

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline gap-2 text-xs text-ink-300">
        <span>
          <strong className="text-white">{count.toLocaleString()}</strong> cached
          follows for @{acc?.handle}
        </span>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => pull(false)}
          disabled={busy}
        >
          {busy ? `pulling… +${progress}` : '⤓ pull new'}
        </button>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => pull(true)}
          disabled={busy}
        >
          ⟳ full re-pull
        </button>
      </div>
      {err ? (
        <div className="surface-tool mb-3 px-3 py-2 text-xs text-rose-100">{err}</div>
      ) : null}
      <UserGallery
        items={items}
        sorts={['recent', 'alpha']}
        defaultSort="recent"
        emptyHint="nothing cached yet — hit ⤓ above to pull your follows."
      />
    </div>
  )
}

/* ───────── users destination (watched accounts as a gallery) ───────── */

function UsersTab() {
  const tabs = useTabs((s) => s.tabs)
  const groups = useGroups((s) => s.groups)
  const [groupId, setGroupId] = useState<string | null>(null)
  const group = groups.find((g) => g.id === groupId) ?? null

  const items = useMemo<UserGalleryItem[]>(() => {
    const src = group
      ? tabs.filter((t) => group.handles.includes(t.handle.toLowerCase()))
      : tabs
    return src.map((t) => ({
      did: t.did ?? undefined,
      handle: t.handle,
      displayName: t.displayName ?? undefined,
      avatar: t.avatar ?? undefined,
      colorHex: colorForHandle(t.handle),
      subtitle: '@' + t.handle,
      lastActiveIso: t.lastSeenAt ?? undefined,
    }))
  }, [tabs, group])

  const pillCls = (active: boolean) =>
    `glass-button text-[11px] ${active ? 'block-active' : ''}`

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
        <span>
          <strong className="text-white">{tabs.length}</strong> account
          {tabs.length === 1 ? '' : 's'} — people from your notifications &amp;
          activity. Hover a tile to follow or ✕ dismiss.
        </span>
        {groups.length > 0 ? (
          <>
            <span className="text-ink-500">·</span>
            <button
              type="button"
              onClick={() => setGroupId(null)}
              className={pillCls(!groupId)}
            >
              all
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroupId(g.id)}
                className={pillCls(groupId === g.id)}
              >
                {g.name}{' '}
                <span className={groupId === g.id ? '' : 'text-ink-400'}>
                  {g.handles.length}
                </span>
              </button>
            ))}
          </>
        ) : (
          <span className="text-[10px] text-ink-500">
            tip: make groups under the helm (▾ top-left) to filter here
          </span>
        )}
      </div>
      <UserGallery
        items={items}
        sorts={['alpha', 'recent']}
        defaultSort="recent"
        showActorActions
        emptyHint={
          group
            ? `no accounts in "${group.name}" yet — tag some under the helm.`
            : 'no accounts yet — they appear as people show up in your notifications & activity.'
        }
      />
    </div>
  )
}

/* ───────── activity tab (24h rolling — full media) ───────── */

interface AuthorFeedItem {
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
      reply?: unknown
      labels?: { values?: { val: string }[] }
    }
    labels?: { val: string }[]
    embed?: PostEmbedView
    indexedAt: string
    likeCount?: number
    repostCount?: number
    replyCount?: number
  }
  reason?: { $type?: string }
}

// Adult detection — labels OR hashtags. Single source of truth in
// lib/embedMedia.ts so the gallery NSFW filter, the activity
// classifier, and AffinityMeter all agree. Bluesky often DOESN'T label
// adult content; the hashtag fallback inside isAdultPostShared
// catches what labels miss.
const isAdultPost = isAdultPostShared

type ActivityKind = 'post' | 'reply' | 'repost' | 'like'

interface ActivityHomeItem {
  /** Composite ID — for posts/reposts/replies the post URI is enough,
   *  but for likes we need a per-tab id so the same post liked by two
   *  tabs each show as a separate activity row. */
  id: string
  uri: string
  cid: string
  indexedAt: string
  fromHandle: string
  text: string
  authorHandle: string
  authorAvatar?: string
  embed?: PostEmbedView
  likeCount: number
  repostCount: number
  replyCount: number
  kind: ActivityKind
  isAdult: boolean
  adultCat: AdultCategory | null
}

type ActivitySubTab =
  | 'combo'
  | 'posts'
  | 'reposts'
  | 'replies'
  | 'likes'
  | 'overlap'

// Activity-tab poll. 5 min by design — the activity loop fires
// getAuthorFeed + listRecords (likes) + hydratePostUris PER OPEN TAB
// every tick, so a 30s cadence with several tabs open burned tens of
// thousands of worker requests per day. The 24h rolling buffer +
// visibilitychange gate make a slower poll feel fine; a manual ⟳
// will be added if needed.
const ACTIVITY_POLL_MS = 5 * 60 * 1000
// Default retention; the actual prune window comes from
// useActivityState.windowHours so it matches the slider in the
// toolbar. Kept here so module-level helpers (mergeAndPrune) have a
// fallback if they're called without a state read.
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const ACTIVITY_RETENTION_MS = DAY_MS

/** Friendly label for the slider — auto-switches between hours and
 *  days as the value crosses 24/72/168/etc. */
function formatWindow(hours: number): string {
  if (hours < 24) return `${hours}h`
  if (hours % 24 === 0) return `${hours / 24}d`
  const d = Math.floor(hours / 24)
  const h = hours % 24
  return `${d}d ${h}h`
}

function rkeyOf(uri: string): string | null {
  const m = uri.match(/^at:\/\/[^/]+\/[^/]+\/([^/]+)$/)
  return m ? m[1] : null
}

/** Pull `#hashtag` tokens from post text. Lowercased, deduped. */
function extractTags(text: string): string[] {
  const out = new Set<string>()
  const re = /#[A-Za-z0-9_]{2,40}/g
  for (const m of text.matchAll(re)) out.add(m[0].toLowerCase())
  return Array.from(out)
}

/** Walk a post embed and return all image alt strings (skipping
 *  empties). Handles plain image embeds + recordWithMedia. */
function imageAltsOf(embed: PostEmbedView | undefined): string[] {
  if (!embed) return []
  const out: string[] = []
  const e = embed as Record<string, unknown>
  const list = (e.images as { alt?: string }[] | undefined) ?? []
  for (const im of list) if (im.alt && im.alt.trim()) out.push(im.alt.trim())
  const media = e.media as Record<string, unknown> | undefined
  if (media) {
    const mi = (media.images as { alt?: string }[] | undefined) ?? []
    for (const im of mi) if (im.alt && im.alt.trim()) out.push(im.alt.trim())
  }
  return out
}

function ActivityHome() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const tabs = useTabs((s) => s.tabs)
  const setSharedItems = useActivityState((s) => s.setItems)
  const sharedSubTab = useActivityState((s) => s.subTab)
  const setSharedSubTab = useActivityState((s) => s.setSubTab)
  const sfw = useActivityState((s) => s.sfw)
  const setSfw = useActivityState((s) => s.setSfw)
  const adultCats = useActivityState((s) => s.adultCats)
  const nsfw = anyAdultOn(adultCats)
  const windowHours = useActivityState((s) => s.windowHours)
  const setWindowHours = useActivityState((s) => s.setWindowHours)
  const backfilling = useActivityState((s) => s.backfilling)
  const setBackfilling = useActivityState((s) => s.setBackfilling)
  const apiRateLimited = useApiHealth((s) => s.rateLimited)
  const apiNetworkDown = useApiHealth((s) => s.networkDown)
  const clearApiHealth = useApiHealth((s) => s.clear)
  // Bumped by the "♻ retry now" button to force the poll effect to
  // re-trigger immediately even when nothing else changed.
  const [refreshNonce, setRefreshNonce] = useState(0)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const toggleTab = useActivityState((s) => s.toggleTab)
  const selectAllTabs = useActivityState((s) => s.selectAllTabs)
  const pollIntervalSec = useActivityState((s) => s.pollIntervalSec)
  const setPollIntervalSec = useActivityState((s) => s.setPollIntervalSec)
  const collapsedSections = useActivityState((s) => s.collapsedSections)
  const toggleSection = useActivityState((s) => s.toggleSection)
  const retentionMs = windowHours * 60 * 60 * 1000
  const pollMs = pollIntervalSec * 1000

  function isCollapsed(name: string) {
    return collapsedSections.includes(name)
  }

  // Current gallery membership — a handle dismissed (✕) from the right panel
  // is gone from `tabs`, so requiring membership here hides their cached
  // activity immediately (not just on the next poll).
  const tabHandleSet = useMemo(
    () => new Set(tabs.map((t) => t.handle.toLowerCase())),
    [tabs],
  )
  function isTabSelected(handle: string): boolean {
    const h = handle.toLowerCase()
    return tabHandleSet.has(h) && !excludedTabs.includes(h)
  }
  const [items, setItems] = useState<ActivityHomeItem[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  /** Last successful poll wall-clock — used by the fullscreen header
   *  pill so the operator can SEE polling is alive ("polled 12s ago"),
   *  and trigger a manual refresh when they expected something new and
   *  didn't get it. */
  const [lastPolledAt, setLastPolledAt] = useState<number | null>(null)
  // Gallery fullscreen overlay state. Local — no need to persist across
  // reloads; reopening from the toolbar takes one click.
  const [galleryFullscreen, setGalleryFullscreen] = useState(false)
  const blurAdult = useUI((s) => s.blurAdult)
  const ribbonCollapsed = useUI((s) => s.contentCollapsed)
  const galleryKinds = useGalleryPrefs((s) => s.kinds)
  const toggleGalleryKind = useGalleryPrefs((s) => s.toggleKind)
  const galleryColumns = useGalleryPrefs((s) => s.columns)
  const isMobile = useIsMobile()
  const setGalleryColumns = useGalleryPrefs((s) => s.setColumns)
  const galleryFsColumns = useGalleryPrefs((s) => s.fsColumns)
  const setGalleryFsColumns = useGalleryPrefs((s) => s.setFsColumns)
  const overlapWindowMs = useGalleryPrefs((s) => s.overlapWindowMs)
  const setOverlapWindow = useGalleryPrefs((s) => s.setOverlapWindow)
  // Heat colours are opt-in (advanced panel, signed-in users) — default off.
  const heatOn = useGalleryPrefs((s) => s.heatOn)
  const heatUnlocked = useUnlocked()
  const showHeat = heatOn && heatUnlocked
  const subTab = sharedSubTab as ActivitySubTab
  const setSubTab = setSharedSubTab as (s: ActivitySubTab) => void
  const navigate = useNavigate()
  const kindEnabled = (k: GalleryKind) => galleryKinds.includes(k)
  const activeGridCols = galleryFullscreen ? galleryFsColumns : galleryColumns

  // Gallery filtering: each account uses its own override if it has one,
  // otherwise the GLOBAL filter (txt/img/vid · sfw/nsfw) — so editing the
  // global "all accounts" filter applies everywhere, and ✎-ing a single
  // account overrides just that one.
  const userFilters = useUserFilters((s) => s.filters)
  const globalFilter = useMemo(
    () => ({ kinds: galleryKinds, sfw, adultCats }),
    [galleryKinds, sfw, adultCats],
  )

  /** sfw + per-category gate for an item, using its author's filter
   *  (override → global). */
  function passesFlag(it: { adultCat: AdultCategory | null; fromHandle: string }) {
    return filterPasses(
      userFilterFor(userFilters, it.fromHandle, globalFilter),
      it.adultCat,
    )
  }

  useEffect(() => {
    let cancelled = false
    async function pollOnce() {
      if (!acc || tabs.length === 0) {
        setItems([])
        return
      }
      // Don't poll while the worker is rate-limited / unreachable or
      // while the active account is deactivated — the banner tells
      // the user; we just keep the existing buffer visible and let
      // the cached views (follows, blocks, gallery from cache) carry
      // the load.
      if (isApiBlocked() || acc.deactivated) return
      setBusy(true)
      setErr(null)
      const fresh: ActivityHomeItem[] = []
      try {
        // Serial per-tab — Promise.all on all tabs at once was
        // hammering the worker with 22+ parallel calls and producing
        // a thundering herd of 524s when bsky was slow. One tab at
        // a time still parallels its two inner calls (author feed +
        // likes) but the upstream pressure is bounded.
        for (const t of tabs) {
          if (cancelled) break
          await (async () => {
            // Skip tabs that have lost their DID / handle. Without
            // either, the request body's actor= comes out empty and
            // bsky returns 400 InvalidRequest. Better to silently
            // skip than spam the failure log.
            const actor = (t.did ?? t.handle ?? '').trim()
            if (!actor) return
            // 1. Author feed → posts / replies / reposts.
            // Direct AppView (no worker hop) so a Cloudflare 524
            // on our proxy doesn't break content loading.
            try {
              const r = await api.appView<{ feed?: AuthorFeedItem[] }>({
                path: `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=30`,
                accountDid: acc.did,
              })
              for (const it of r.feed ?? []) {
                const p = it.post
                if (!p?.uri || !p.indexedAt) continue
                const isRepost =
                  it.reason?.$type === 'app.bsky.feed.defs#reasonRepost'
                const isReply = !!(p.record as { reply?: unknown } | undefined)?.reply
                const kind: ActivityKind = isRepost ? 'repost' : isReply ? 'reply' : 'post'
                fresh.push({
                  id: `${kind}:${t.handle}:${p.uri}`,
                  uri: p.uri,
                  cid: p.cid,
                  indexedAt: p.indexedAt,
                  fromHandle: t.handle,
                  text: p.record?.text ?? '',
                  authorHandle: p.author?.handle ?? '?',
                  authorAvatar: p.author?.avatar,
                  embed: p.embed,
                  likeCount: p.likeCount ?? 0,
                  repostCount: p.repostCount ?? 0,
                  replyCount: p.replyCount ?? 0,
                  kind,
                  isAdult: isAdultPost(p),
                  adultCat: adultCategory(p),
                })
              }
            } catch {
              /* skip this tab on error */
            }

            // 2. Likes via listRecords on app.bsky.feed.like, filter
            //    to the active windowDays, hydrate the subject post
            //    URIs in batches.
            try {
              if (!t.did) return
              const cutoffIso = new Date(
                Date.now() - retentionMs,
              ).toISOString()
              const r = await withFreshAccess(acc.id, () =>
                api.xrpc<{
                  records?: {
                    uri: string
                    value: { subject?: { uri?: string }; createdAt?: string }
                  }[]
                }>({
                  accountId: acc.id,
                  method: 'GET',
                  path: `com.atproto.repo.listRecords?repo=${encodeURIComponent(t.did!)}&collection=app.bsky.feed.like&limit=50`,
                }),
              )
              const recent = (r.records ?? []).filter(
                (rec) =>
                  rec.value?.createdAt &&
                  rec.value.createdAt >= cutoffIso &&
                  rec.value.subject?.uri,
              )
              const subjectUris = recent
                .map((rec) => rec.value.subject!.uri!)
                .filter(Boolean)
              if (subjectUris.length > 0) {
                const hydrated = await hydratePostUris(subjectUris)
                // Liked a text-only reply? Find the image up the
                // thread (parent → root) so the gallery surfaces the
                // visually-relevant content instead of an empty text
                // tile.
                const ancestors = await resolveAncestorImageEmbeds(hydrated)
                for (const rec of recent) {
                  const subj = rec.value.subject!.uri!
                  const post = hydrated.get(subj)
                  if (!post) continue
                  const anc = ancestors.get(subj)
                  fresh.push({
                    id: `like:${t.handle}:${rec.uri}`,
                    uri: post.uri,
                    cid: post.cid,
                    indexedAt: rec.value.createdAt!,
                    fromHandle: t.handle,
                    text: post.record?.text ?? '',
                    authorHandle: post.author?.handle ?? '?',
                    authorAvatar: post.author?.avatar,
                    embed: anc?.embed ?? (post.embed as PostEmbedView | undefined),
                    likeCount: post.likeCount ?? 0,
                    repostCount: post.repostCount ?? 0,
                    replyCount: post.replyCount ?? 0,
                    kind: 'like',
                    // Re-evaluate adult-ness against whatever embed we
                    // ended up showing — otherwise an SFW comment that
                    // points to an NSFW root would render the NSFW
                    // image unflagged.
                    isAdult:
                      isAdultPost(post) ||
                      (anc ? isAdultPost(anc.ancestorPost) : false),
                    adultCat:
                      adultCategory(post) ??
                      (anc ? adultCategory(anc.ancestorPost) : null),
                  })
                }
              }
            } catch {
              /* skip likes for this tab on error */
            }
          })()
        }
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e))
      } finally {
        // Always clear busy — even after a cancellation — so the
        // shared "refreshing…" indicator doesn't get stuck on. The
        // !cancelled gate only protects the items state because
        // mergeAndPrune assumes a still-mounted view.
        setBusy(false)
        if (!cancelled) {
          setItems((prev) => mergeAndPrune(prev, fresh, retentionMs))
          setLastPolledAt(Date.now())
        }
      }
    }
    void pollOnce()
    let id: ReturnType<typeof setInterval> | null = setInterval(
      pollOnce,
      pollMs,
    )
    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        if (id) {
          clearInterval(id)
          id = null
        }
      } else if (!id) {
        id = setInterval(pollOnce, pollMs)
        void pollOnce()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (document.visibilityState === 'hidden' && id) {
      clearInterval(id)
      id = null
    }
    return () => {
      cancelled = true
      if (id) clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [acc, tabs, pollMs, refreshNonce])

  // Backfill pagination — when the slider grows past what's already
  // in the buffer, paginate each tab's author-feed + likes back to
  // the new cutoff. Skip on shrink (instant — prune does it). Skip
  // when the API is blocked or the active account is deactivated.
  // Capped per-tab to BACKFILL_MAX_PAGES so the worker bill stays
  // bounded.
  const BACKFILL_MAX_PAGES = 10
  useEffect(() => {
    if (!acc || tabs.length === 0) return
    if (acc.deactivated) return
    if (isApiBlocked()) return
    let cancelled = false
    void (async () => {
      const cutoffMs = Date.now() - retentionMs
      const cutoffIso = new Date(cutoffMs).toISOString()
      // Find the OLDEST item already in the buffer per tab. If we
      // already have something older than cutoff, no backfill needed.
      const oldestByHandle = new Map<string, number>()
      for (const it of items) {
        const t = Date.parse(it.indexedAt)
        if (Number.isNaN(t)) continue
        const cur = oldestByHandle.get(it.fromHandle)
        if (cur == null || t < cur) oldestByHandle.set(it.fromHandle, t)
      }
      // Decide which tabs need work.
      const needs = tabs.filter((t) => {
        if (!isTabSelected(t.handle)) return false
        const oldest = oldestByHandle.get(t.handle)
        return oldest == null || oldest > cutoffMs
      })
      if (needs.length === 0) return
      setBackfilling(true)
      try {
        const fresh: ActivityHomeItem[] = []
        await Promise.all(
          needs.map(async (t) => {
            const actor = (t.did ?? t.handle ?? '').trim()
            if (!actor) return
            // 1. Author feed — paginate via cursor until oldest item
            //    crosses cutoff or we run out.
            try {
              let cursor: string | undefined
              let pages = 0
              while (!cancelled && pages < BACKFILL_MAX_PAGES) {
                const r = await withFreshAccess(acc.id, () =>
                  api.xrpc<{ feed?: AuthorFeedItem[]; cursor?: string }>({
                    accountId: acc.id,
                    method: 'GET',
                    path: `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
                  }),
                )
                const feed = r.feed ?? []
                let lastTs = Number.POSITIVE_INFINITY
                for (const it of feed) {
                  const p = it.post
                  if (!p?.uri || !p.indexedAt) continue
                  const ts = Date.parse(p.indexedAt)
                  if (!Number.isNaN(ts) && ts < lastTs) lastTs = ts
                  const isRepost =
                    it.reason?.$type === 'app.bsky.feed.defs#reasonRepost'
                  const isReply = !!(p.record as { reply?: unknown } | undefined)?.reply
                  const kind: ActivityKind = isRepost
                    ? 'repost'
                    : isReply
                      ? 'reply'
                      : 'post'
                  fresh.push({
                    id: `${kind}:${t.handle}:${p.uri}`,
                    uri: p.uri,
                    cid: p.cid,
                    indexedAt: p.indexedAt,
                    fromHandle: t.handle,
                    text: p.record?.text ?? '',
                    authorHandle: p.author?.handle ?? '?',
                    authorAvatar: p.author?.avatar,
                    embed: p.embed,
                    likeCount: p.likeCount ?? 0,
                    repostCount: p.repostCount ?? 0,
                    replyCount: p.replyCount ?? 0,
                    kind,
                    isAdult: isAdultPost(p),
                  adultCat: adultCategory(p),
                  })
                }
                pages++
                if (!r.cursor || lastTs < cutoffMs) break
                cursor = r.cursor
              }
            } catch {
              /* skip */
            }
            // 2. Likes via listRecords — paginate similarly. Hydrate
            //    subjects in batches; hydratePostUris already caches
            //    for 30d.
            try {
              if (!t.did) return
              let cursor: string | undefined
              let pages = 0
              const subjectByLikeUri = new Map<string, string>()
              const createdByLikeUri = new Map<string, string>()
              while (!cancelled && pages < BACKFILL_MAX_PAGES) {
                const r = await withFreshAccess(acc.id, () =>
                  api.xrpc<{
                    records?: {
                      uri: string
                      value: { subject?: { uri?: string }; createdAt?: string }
                    }[]
                    cursor?: string
                  }>({
                    accountId: acc.id,
                    method: 'GET',
                    path: `com.atproto.repo.listRecords?repo=${encodeURIComponent(t.did!)}&collection=app.bsky.feed.like&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
                  }),
                )
                const recs = r.records ?? []
                let oldestSeen = Number.POSITIVE_INFINITY
                for (const rec of recs) {
                  const ts = rec.value?.createdAt
                    ? Date.parse(rec.value.createdAt)
                    : NaN
                  if (!Number.isNaN(ts) && ts < oldestSeen) oldestSeen = ts
                  if (
                    rec.value?.createdAt &&
                    rec.value.createdAt >= cutoffIso &&
                    rec.value.subject?.uri
                  ) {
                    subjectByLikeUri.set(rec.uri, rec.value.subject.uri)
                    createdByLikeUri.set(rec.uri, rec.value.createdAt)
                  }
                }
                pages++
                if (!r.cursor || oldestSeen < cutoffMs) break
                cursor = r.cursor
              }
              const uris = Array.from(new Set(subjectByLikeUri.values()))
              if (uris.length === 0) return
              const hydrated = await hydratePostUris(uris)
              const ancestors = await resolveAncestorImageEmbeds(hydrated)
              for (const [likeUri, subj] of subjectByLikeUri) {
                const post = hydrated.get(subj)
                if (!post) continue
                const anc = ancestors.get(subj)
                fresh.push({
                  id: `like:${t.handle}:${likeUri}`,
                  uri: post.uri,
                  cid: post.cid,
                  indexedAt: createdByLikeUri.get(likeUri)!,
                  fromHandle: t.handle,
                  text: post.record?.text ?? '',
                  authorHandle: post.author?.handle ?? '?',
                  authorAvatar: post.author?.avatar,
                  embed: anc?.embed ?? (post.embed as PostEmbedView | undefined),
                  likeCount: post.likeCount ?? 0,
                  repostCount: post.repostCount ?? 0,
                  replyCount: post.replyCount ?? 0,
                  kind: 'like',
                  isAdult:
                    isAdultPost(post) ||
                    (anc ? isAdultPost(anc.ancestorPost) : false),
                  adultCat:
                    adultCategory(post) ??
                    (anc ? adultCategory(anc.ancestorPost) : null),
                })
              }
            } catch {
              /* skip likes */
            }
          }),
        )
        if (!cancelled && fresh.length > 0) {
          setItems((prev) => mergeAndPrune(prev, fresh, retentionMs))
        }
      } finally {
        // Always clear the backfilling chip — even when cancelled
        // — so it can't get stuck "⤓ backfilling…" forever after an
        // account switch or apiHealth state change.
        setBackfilling(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // Re-run only when the cutoff grows; ignore items churn so a
    // poll arriving doesn't restart the backfill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retentionMs, acc?.id, tabs.length])

  // Tick + prune so items roll off as they age past the active
  // window cutoff. Re-arms whenever windowHours changes so a
  // shrink takes effect on the next tick.
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now())
      setItems((prev) => {
        const cutoff = Date.now() - retentionMs
        const next = prev.filter((it) => Date.parse(it.indexedAt) >= cutoff)
        return next.length === prev.length ? prev : next
      })
    }, 1000)
    return () => clearInterval(id)
  }, [retentionMs])

  const visible = useMemo(() => {
    const cutoff = now - retentionMs
    return items
      .filter((it) => Date.parse(it.indexedAt) >= cutoff)
      .sort((a, b) => (a.indexedAt < b.indexedAt ? 1 : -1))
  }, [items, now])

  /** Visible items that pass BOTH the per-tab selection and the
   *  SFW/NSFW flag combo. All sub-tabs derive from this. */
  const flagged = useMemo(
    () =>
      visible.filter(
        (it) => isTabSelected(it.fromHandle) && passesFlag(it),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, userFilters, excludedTabs, globalFilter, tabHandleSet],
  )

  // Push the flag-filtered window into the shared store so the
  // right-panel ✦ AI button (in AISummary) sees exactly what the
  // operator is currently looking at.
  useEffect(() => {
    setSharedItems(
      flagged.map((it) => ({
        id: it.id,
        uri: it.uri,
        indexedAt: it.indexedAt,
        fromHandle: it.fromHandle,
        authorHandle: it.authorHandle,
        text: it.text,
        tags: extractTags(it.text ?? ''),
        alts: imageAltsOf(it.embed),
        imageCount: imageAltsOf(it.embed).length,
        isAdult: it.isAdult,
        likeCount: it.likeCount,
        repostCount: it.repostCount,
        replyCount: it.replyCount,
        kind: it.kind,
      })),
    )
  }, [flagged, setSharedItems])

  const counts = useMemo(() => {
    const c = { post: 0, repost: 0, reply: 0, like: 0, overlap: 0, combo: 0 }
    const surfaces = new Map<string, Set<string>>()
    for (const it of flagged) {
      c[it.kind]++
      c.combo++
      const set = surfaces.get(it.uri) ?? new Set<string>()
      set.add(`${it.kind}:${it.fromHandle}`)
      surfaces.set(it.uri, set)
    }
    for (const set of surfaces.values()) {
      if (set.size >= 2) c.overlap++
    }
    return c
  }, [flagged])

  /** Items grouped by URI with 2+ different (kind, fromHandle)
   *  surfacers — i.e. the same post appears via multiple kinds or
   *  tabs in the 24h window. Sorted by surface count desc. */
  const overlapGroups = useMemo(() => {
    if (subTab !== 'overlap') return []
    const byUri = new Map<
      string,
      {
        primary: ActivityHomeItem
        surfaced: { kind: ActivityKind; fromHandle: string; whenIso: string }[]
      }
    >()
    for (const it of flagged) {
      const g =
        byUri.get(it.uri) ?? { primary: it, surfaced: [] }
      const key = `${it.kind}:${it.fromHandle}`
      if (!g.surfaced.some((s) => `${s.kind}:${s.fromHandle}` === key)) {
        g.surfaced.push({
          kind: it.kind,
          fromHandle: it.fromHandle,
          whenIso: it.indexedAt,
        })
      }
      if (it.kind === 'post' && g.primary.kind !== 'post') g.primary = it
      byUri.set(it.uri, g)
    }
    // Overlap requires ≥2 DISTINCT @handles touching the same post.
    // @a liked + @a reposted is still ONE handle and doesn't count.
    function distinctHandles(g: { surfaced: { fromHandle: string }[] }) {
      return new Set(g.surfaced.map((s) => s.fromHandle)).size
    }
    return Array.from(byUri.values())
      .filter((g) => distinctHandles(g) >= 2)
      .sort((a, b) => {
        const dh = distinctHandles(b) - distinctHandles(a)
        if (dh !== 0) return dh
        // Tiebreaker: more total surfacer actions wins.
        return b.surfaced.length - a.surfaced.length
      })
  }, [flagged, subTab])

  if (!acc) return null
  if (tabs.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
        no open tabs — search a handle in the bar above and click a result so the
        activity feed has something to watch.
      </div>
    )
  }

  const subTabs: { key: ActivitySubTab; label: string; n: number }[] = [
    { key: 'combo', label: 'all', n: counts.combo },
    { key: 'posts', label: '✎ posts', n: counts.post },
    { key: 'reposts', label: '↻ reposts', n: counts.repost },
    { key: 'replies', label: '↩ replies', n: counts.reply },
    { key: 'likes', label: '♡ likes', n: counts.like },
    { key: 'overlap', label: '⇆ overlap', n: counts.overlap },
  ]

  // Items the active sub-tab will display. Overlap has its own
  // pre-grouped renderer below; the rest filter `flagged` by kind.
  const subTabItems: ActivityHomeItem[] =
    subTab === 'combo'
      ? flagged
      : subTab === 'overlap'
        ? []
        : flagged.filter((it) => {
            if (subTab === 'posts') return it.kind === 'post'
            if (subTab === 'reposts') return it.kind === 'repost'
            if (subTab === 'replies') return it.kind === 'reply'
            return it.kind === 'like'
          })

  // Reset lightbox when sub-tab / flags change.
  useEffect(() => {
    setLightboxIndex(null)
  }, [subTab, sfw, nsfw])

  // Drop fullscreen in overlap mode — it has its own render path the
  // overlay doesn't wrap.
  useEffect(() => {
    if (subTab === 'overlap') setGalleryFullscreen(false)
  }, [subTab])

  // ESC closes the fullscreen overlay. Lightbox already handles its
  // own ESC; this fires only when the lightbox is closed.
  useEffect(() => {
    if (!galleryFullscreen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && lightboxIndex == null) setGalleryFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [galleryFullscreen, lightboxIndex])

  // Gallery tiles for the active sub-tab — fan out per image (multi-
  // image posts emit one tile per image), de-dup by IMAGE URL so two
  // posts that share an image only render once, multi-surfacer "+N"
  // badge intact. Text-only posts emit a single text tile when the
  // `txt` gallery filter is on, so the gallery is a complete view of
  // the activity stream rather than media-only.
  const subTabTiles = useMemo(() => {
    type Tile = {
      uri: string
      src: string
      alt?: string
      isVideo: boolean
      isText: boolean
      text?: string
      playlistUrl?: string
      fullsize?: string
      item: ActivityHomeItem
      surfaced: { kind: ActivityKind; fromHandle: string; whenIso: string }[]
    }
    const out: Tile[] = []
    const bySrc = new Map<string, number>()
    const byText = new Map<string, number>()
    for (const it of subTabItems) {
      // Kind filter — each author's override, else the global filter.
      const uf = userFilterFor(userFilters, it.fromHandle, globalFilter)
      const wantTxt = uf.kinds.includes('txt')
      const wantImg = uf.kinds.includes('img')
      const wantVid = uf.kinds.includes('vid')
      const media = allImagesOf(it.embed)
      const hasMedia = media.length > 0
      if (!hasMedia) {
        // Text-only post — emit one tile keyed by post URI so multiple
        // surfacers fold into the +N badge just like media tiles.
        if (!wantTxt) continue
        const txt = (it.text ?? '').trim()
        if (!txt) continue
        const idx = byText.get(it.uri)
        if (idx !== undefined) {
          const tile = out[idx]
          const dup = tile.surfaced.some(
            (s) => s.kind === it.kind && s.fromHandle === it.fromHandle,
          )
          if (!dup)
            tile.surfaced.push({
              kind: it.kind,
              fromHandle: it.fromHandle,
              whenIso: it.indexedAt,
            })
          continue
        }
        byText.set(it.uri, out.length)
        out.push({
          uri: it.uri,
          src: '',
          isVideo: false,
          isText: true,
          text: txt,
          item: it,
          surfaced: [
            { kind: it.kind, fromHandle: it.fromHandle, whenIso: it.indexedAt },
          ],
        })
        continue
      }
      for (const m of media) {
        const isVid = m.isVideo === true
        if (isVid && !wantVid) continue
        if (!isVid && !wantImg) continue
        const idx = bySrc.get(m.src)
        if (idx !== undefined) {
          const tile = out[idx]
          const dup = tile.surfaced.some(
            (s) => s.kind === it.kind && s.fromHandle === it.fromHandle,
          )
          if (!dup)
            tile.surfaced.push({
              kind: it.kind,
              fromHandle: it.fromHandle,
              whenIso: it.indexedAt,
            })
          continue
        }
        bySrc.set(m.src, out.length)
        out.push({
          uri: it.uri,
          src: m.src,
          alt: m.alt,
          isVideo: isVid,
          isText: false,
          text: it.text,
          playlistUrl: m.playlistUrl,
          fullsize: m.fullsize,
          item: it,
          surfaced: [
            { kind: it.kind, fromHandle: it.fromHandle, whenIso: it.indexedAt },
          ],
        })
      }
    }
    // Strict posted-time order (newest first) so adjacency = time
    // proximity — the overlap-heat colouring below reads neighbours.
    out.sort((a, b) => postedMs(b.item) - postedMs(a.item))
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTabItems, userFilters, globalFilter])

  // Per-tile overlap heat: posts that land within overlapWindowMs of a
  // time-neighbour (across ANY account) heat up yellow→red. Index-aligned
  // with subTabTiles, which the grid AND the lightbox map in order.
  const subTabHeat = useMemo(
    () =>
      computeOverlapHeat(
        // account = the WATCHED account that surfaced the tile (the @handle
        // shown on it), so two tiles from the same surfacer never colour —
        // heat only fires between DIFFERENT watched accounts. Using the post
        // author here was wrong: one account reposting two different people
        // looked like two accounts and lit up.
        subTabTiles.map((t) => ({
          ms: postedMs(t.item),
          account: t.surfaced[0]?.fromHandle ?? t.item.fromHandle,
        })),
        overlapWindowMs,
      ),
    [subTabTiles, overlapWindowMs],
  )
  const hotCount = useMemo(
    () => subTabHeat.filter((h) => h.hot).length,
    [subTabHeat],
  )

  // Overlap-mode gallery tiles. Lifted out of the JSX IIFE so the
  // lightbox under the grid can map the same tile list back to
  // LightboxTile and show every (kind, @handle) pill on the zoomed
  // view.
  const overlapTiles = useMemo(() => {
    if (subTab !== 'overlap') return []
    type OverlapTile = {
      uri: string
      src: string
      alt?: string
      isVideo: boolean
      playlistUrl?: string
      fullsize?: string
      item: ActivityHomeItem
      surfaced: { kind: ActivityKind; fromHandle: string; whenIso: string }[]
    }
    const tiles: OverlapTile[] = []
    const bySrc = new Map<string, number>()
    for (const g of overlapGroups) {
      const media = allImagesOf(g.primary.embed)
      if (media.length === 0) continue
      for (const m of media) {
        const idx = bySrc.get(m.src)
        if (idx !== undefined) {
          // Same image showing up in two overlap groups — fold their
          // surfacers into one tile so the lightbox lists everyone.
          const tile = tiles[idx]
          for (const s of g.surfaced) {
            if (
              !tile.surfaced.some(
                (x) => x.kind === s.kind && x.fromHandle === s.fromHandle,
              )
            ) {
              tile.surfaced.push(s)
            }
          }
          continue
        }
        bySrc.set(m.src, tiles.length)
        tiles.push({
          uri: g.primary.uri,
          src: m.src,
          alt: m.alt,
          isVideo: m.isVideo === true,
          playlistUrl: m.playlistUrl,
          fullsize: m.fullsize,
          item: g.primary,
          surfaced: [...g.surfaced],
        })
      }
    }
    return tiles
  }, [overlapGroups, subTab])

  return (
    <div>
      {/* Controls (slice · filters · users · window · poll) live in the
          right panel now — only a slim status + fullscreen stays inline. */}
      <div
        className={clsx(
          'mb-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-400',
          ribbonCollapsed && 'hidden',
        )}
      >
        {acc ? (
          <span className="text-ink-300">
            as <strong className="text-white">@{acc.handle}</strong>
          </span>
        ) : null}
        <span className="tabular-nums text-ink-500">
          {visible.length} items · {subTab}
        </span>
        {busy ? (
          <span className="flex items-center gap-1 text-[color:var(--accent-strong)]">
            <span className="inline-block h-2 w-2 animate-pulse bg-[color:var(--accent-strong)]" />
            pulling…
          </span>
        ) : (
          <span
            className="text-ink-600"
            title="served from the local cache — only new posts are fetched on refresh"
          >
            · cached
          </span>
        )}
        {showHeat && hotCount > 0 ? (
          <span className="text-amber-200">{hotCount} hot</span>
        ) : null}
        {subTab !== 'overlap' ? (
          <>
            <span className="mx-1 h-4 w-px bg-white/10" />
            <span className="text-ink-400">cols</span>
            <input
              type="range"
              min={2}
              max={12}
              step={1}
              value={galleryColumns}
              onChange={(e) => setGalleryColumns(parseInt(e.target.value, 10))}
              className="w-28 accent-[#6a7aa0]"
              aria-label="gallery columns"
            />
            <span className="w-5 text-right tabular-nums text-white">
              {galleryColumns}
            </span>
            {!isMobile ? (
              <button
                type="button"
                onClick={() => setGalleryFullscreen((v) => !v)}
                className={`ml-auto px-3 py-1 text-[12px] font-black hover:bg-white/10 hover:text-white ${
                  galleryFullscreen ? 'text-white' : 'text-ink-100'
                }`}
                style={{ boxShadow: 'inset 0 -5px 0 #8aa0c8' }}
                title="expand gallery to full window (esc to close)"
              >
                ⤢ fullscreen
              </button>
            ) : null}
          </>
        ) : null}
        <span
          className={
            subTab !== 'overlap' ? 'text-ink-500' : 'ml-auto text-ink-500'
          }
        >
          controls → right panel ▸
        </span>
      </div>

      {err ? (
        <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}

      {subTab === 'overlap' ? (
        // Overlap gallery: tile each overlapping post that has media.
        // The +N badge on each tile reflects the overlap count
        // (length of g.surfaced), so likes-only overlaps are
        // visible at a glance. Click opens the lightbox so every
        // surfacer is listed on the zoomed-in view.
        (() => {
          if (overlapTiles.length === 0 && !busy) {
            return (
              <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
                no overlapping media in the last 24h — every image-bearing
                post was surfaced by a single (kind, tab) combo.
              </div>
            )
          }
          return (
            <>
              <div className="mb-2 text-[10px] text-ink-400">
                {overlapTiles.length} overlapping image
                {overlapTiles.length === 1 ? '' : 's'}{' '}— click any tile to
                see every (kind, @handle) that surfaced it.
              </div>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-4">
                {overlapTiles.map((t, idx) => {
                  const first = t.surfaced[0]
                  // +N counts EXTRA distinct handles touching this
                  // image, not extra (kind, handle) action pairs —
                  // overlap is about people not actions.
                  const handleCount = new Set(
                    t.surfaced.map((s) => s.fromHandle),
                  ).size
                  const extra = handleCount - 1
                  const tooltip = t.surfaced
                    .map(
                      (s) =>
                        `${
                          s.kind === 'like'
                            ? '♡ liked'
                            : s.kind === 'repost'
                              ? '↻ reposted'
                              : s.kind === 'reply'
                                ? '↩ replied'
                                : '✎ posted'
                        } by @${s.fromHandle}`,
                    )
                    .join('\n')
                  return (
                    <button
                      key={t.src}
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      className="group relative aspect-square overflow-hidden rounded-md border border-amber-400/40 bg-white/5 hover:border-white/60"
                      title={tooltip}
                    >
                      <TilePreview
                        src={t.src}
                        fullsize={t.fullsize}
                        isVideo={t.isVideo}
                        playlistUrl={t.playlistUrl}
                      />
                      <span className="absolute left-1 top-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-white">
                        {first.kind === 'like'
                          ? '♡'
                          : first.kind === 'repost'
                            ? '↻'
                            : first.kind === 'reply'
                              ? '↩'
                              : '✎'}{' '}
                        @{first.fromHandle}
                        <span className="ml-1 text-amber-200">+{extra}</span>
                      </span>
                      {t.item.isAdult ? (
                        <span className="absolute right-1 top-1 rounded-full border border-rose-400/30 bg-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-white">
                          18+
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
              {lightboxIndex != null ? (
                <ImageLightbox
                  tiles={overlapTiles.map<LightboxTile>((t) => ({
                    postUri: t.uri,
                    src: t.src,
                    alt: t.alt,
                    isVideo: t.isVideo,
                    playlistUrl: t.playlistUrl,
                    fullsize: t.fullsize,
                    source: t.surfaced[0].kind,
                    isAdult: t.item.isAdult,
                    authorHandle: t.item.authorHandle,
                    whenIso: t.item.indexedAt,
                    surfacers: t.surfaced,
                  }))}
                  index={lightboxIndex}
                  onIndex={setLightboxIndex}
                  onClose={() => setLightboxIndex(null)}
                  blurAdult={blurAdult}
                  counts={{
                    total: overlapTiles.length,
                    safe: overlapTiles.filter((t) => !t.item.isAdult).length,
                    adult: overlapTiles.filter((t) => t.item.isAdult).length,
                  }}
                  sensitivity={sfw && nsfw ? 'all' : nsfw ? 'adult' : 'safe'}
                />
              ) : null}
            </>
          )
        })()
      ) : (
        subTabTiles.length === 0 && !busy ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            nothing in this view — flip a kind / sfw flag, switch sub-tab, or
            wait for new activity.
          </div>
        ) : (
          <div
            className={
              galleryFullscreen
                ? 'fixed inset-0 z-50 flex flex-col overflow-auto bg-ink-950/95 p-3 backdrop-blur-sm'
                : ''
            }
          >
            {galleryFullscreen ? (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-ink-200">
                <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5">
                  ▦ gallery · fullscreen
                </span>
                <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5">
                  {subTabTiles.length} tiles · {activeGridCols} cols
                </span>
                {/* Polling visibility: confirms the background fetch
                    is alive while staring at the wall of tiles, and
                    gives a one-click force-refresh when something
                    feels stale. */}
                <span
                  className={`rounded-full border px-2 py-0.5 ${
                    busy
                      ? 'border-sky-400/40 bg-sky-500/15 text-sky-100'
                      : 'border-white/10 bg-white/5'
                  }`}
                  title={
                    lastPolledAt
                      ? `last poll: ${new Date(lastPolledAt).toLocaleTimeString()}`
                      : 'no poll yet'
                  }
                >
                  {busy
                    ? '⟳ polling…'
                    : lastPolledAt
                      ? `polled ${Math.max(0, Math.floor((now - lastPolledAt) / 1000))}s ago · next ${Math.max(0, Math.ceil((lastPolledAt + pollMs - now) / 1000))}s`
                      : 'waiting for first poll…'}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-0.5 hover:bg-white/10 disabled:opacity-50"
                  onClick={() => setRefreshNonce((n) => n + 1)}
                  disabled={busy}
                  title="force a fresh poll right now"
                >
                  <RefreshIcon size={11} /> refresh
                </button>
                <label className="ml-1 flex items-center gap-1 text-ink-300">
                  cols
                  <input
                    type="range"
                    min={3}
                    max={20}
                    step={1}
                    value={galleryFsColumns}
                    onChange={(e) =>
                      setGalleryFsColumns(parseInt(e.target.value, 10))
                    }
                    className="accent-[color:var(--accent-strong)]"
                  />
                  <span className="w-6 text-right tabular-nums text-white">
                    {galleryFsColumns}
                  </span>
                </label>
                <button
                  type="button"
                  className="ml-auto rounded-full border border-white/15 bg-white/5 px-2 py-0.5 hover:bg-white/10"
                  onClick={() => setGalleryFullscreen(false)}
                >
                  ✕ close fullscreen
                </button>
              </div>
            ) : null}
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `repeat(${capCols(activeGridCols, isMobile)}, minmax(0, 1fr))`,
              }}
            >
              {subTabTiles.map((t, idx) => {
                const first = t.surfaced[0]
                const extra = t.surfaced.length - 1
                const tooltip = t.surfaced
                  .map(
                    (s) =>
                      `${
                        s.kind === 'like'
                          ? '♡ liked'
                          : s.kind === 'repost'
                            ? '↻ reposted'
                            : s.kind === 'reply'
                              ? '↩ replied'
                              : '✎ posted'
                      } by @${s.fromHandle}`,
                  )
                  .join('\n')
                const tileKey = t.isText ? `txt:${t.uri}` : t.src
                // Scale text-tile font inversely with column count so a
                // wide 2-col layout shows comfortable reading-size text
                // and a packed 16-col grid still fits a few lines per
                // tile instead of getting clipped to one. Clamped
                // 11..18px so we never go below readable.
                const textPx = Math.max(
                  11,
                  Math.min(18, Math.round(24 - activeGridCols * 0.8)),
                )
                const pm = postedMs(t.item)
                const h = showHeat ? subTabHeat[idx] : undefined
                return (
                  <button
                    key={tileKey}
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    className="group relative aspect-square overflow-hidden rounded-md border bg-white/5 hover:border-white/30"
                    style={{
                      borderColor: h?.hot
                        ? (h.color ?? undefined)
                        : 'rgba(255,255,255,0.07)',
                    }}
                    title={tooltip}
                  >
                    {h?.hot ? (
                      <span
                        className="absolute inset-x-0 top-0 z-10 h-[3px]"
                        style={{ background: h.color ?? undefined }}
                      />
                    ) : null}
                    {t.isText ? (
                      // Padding clears the absolute badges above (pt-7)
                      // and the ago pill below (pb-7) so words never
                      // sit under an overlay.
                      <div className="flex h-full w-full flex-col gap-1 px-2 pb-7 pt-7 text-left">
                        <span className="text-[9px] uppercase tracking-wide text-ink-400">
                          ✎ text · @{t.item.authorHandle}
                        </span>
                        <p
                          className="line-clamp-[10] overflow-hidden whitespace-pre-wrap break-words text-ink-100"
                          style={{
                            fontSize: `${textPx}px`,
                            lineHeight: 1.35,
                          }}
                        >
                          {t.text}
                        </p>
                      </div>
                    ) : (
                      <TilePreview
                        src={t.src}
                        fullsize={t.fullsize}
                        isVideo={t.isVideo}
                        playlistUrl={t.playlistUrl}
                      />
                    )}
                    <span className="absolute left-1 top-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-white">
                      {first.kind === 'like'
                        ? '♡'
                        : first.kind === 'repost'
                          ? '↻'
                          : first.kind === 'reply'
                            ? '↩'
                            : '✎'}{' '}
                      @{first.fromHandle}
                      {extra > 0 ? (
                        <span className="ml-1 text-amber-200">+{extra}</span>
                      ) : null}
                    </span>
                    {t.item.isAdult ? (
                      <span className="absolute right-1 top-1 rounded-full border border-rose-400/30 bg-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-white">
                        18+
                      </span>
                    ) : null}
                    {pm > 0 ? (
                      <span
                        className="absolute bottom-1 right-1 flex items-center gap-1 rounded-full border border-white/10 bg-ink-900/70 px-1.5 py-0.5 text-[9px]"
                        style={{
                          color: h?.color ?? '#7e93b3',
                          fontWeight: h?.hot ? 700 : 500,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        title={fullClockMs(pm)}
                      >
                        <LiveAgo whenMs={pm} />
                        {h?.hot ? <span>Δ{formatGap(h.gapMs)}</span> : null}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            {lightboxIndex != null ? (
              <ImageLightbox
                tiles={subTabTiles.map<LightboxTile>((t) => ({
                  postUri: t.uri,
                  src: t.src,
                  alt: t.alt,
                  isVideo: t.isVideo,
                  isText: t.isText,
                  text: t.text,
                  playlistUrl: t.playlistUrl,
                  fullsize: t.fullsize,
                  source: t.surfaced[0].kind,
                  isAdult: t.item.isAdult,
                  authorHandle: t.item.authorHandle,
                  whenIso: t.item.indexedAt,
                  // Pass every (kind, fromHandle) surfacer through so
                  // the lightbox can list "liked by @a + reposted by
                  // @b + posted by @c" when an image was surfaced by
                  // multiple watched tabs.
                  surfacers: t.surfaced,
                }))}
                index={lightboxIndex}
                onIndex={setLightboxIndex}
                onClose={() => setLightboxIndex(null)}
                blurAdult={blurAdult}
                counts={{
                  total: subTabTiles.length,
                  safe: subTabTiles.filter((t) => !t.item.isAdult).length,
                  adult: subTabTiles.filter((t) => t.item.isAdult).length,
                }}
                sensitivity={sfw && nsfw ? 'all' : nsfw ? 'adult' : 'safe'}
              />
            ) : null}
          </div>
        )
      )}
    </div>
  )
}

/**
 * Toolbar section wrapper used inside ActivityHome. When `collapsed`
 * is true, renders a small clickable chip showing the summary so it
 * fits next to its neighbours in the same flex-wrap row. When
 * expanded, renders the children inside a full-width row with a ▾
 * collapse button.
 *
 * Two layouts share one container — collapsed = inline chip,
 * expanded = `flex-basis: 100%` to claim its own line.
 */
function ActivitySection({
  name,
  label,
  summary,
  collapsed,
  onToggle,
  title,
  children,
}: {
  name: string
  label: string
  summary: React.ReactNode
  collapsed: boolean
  onToggle: () => void
  title?: string
  children: React.ReactNode
}) {
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggle}
        title={title ?? `expand ${label}`}
        className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-200 hover:bg-white/10"
        data-section={name}
      >
        <span className="text-ink-400">▸ {label}</span>{' '}
        <span className="text-white">{summary}</span>
      </button>
    )
  }
  return (
    <div
      className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px]"
      title={title}
      data-section={name}
    >
      <button
        type="button"
        onClick={onToggle}
        className="rounded px-1 text-ink-300 hover:text-white"
        title={`collapse ${label}`}
      >
        ▾
      </button>
      {children}
    </div>
  )
}

/**
 * When a tracked user likes a text-only reply, the like has no media to
 * surface in the gallery — the visually-relevant content lives further
 * up the thread (usually the OP image they were commenting on). This
 * helper walks `record.reply.parent` then `record.reply.root` for every
 * text-only reply in `hydrated`, batch-hydrates those ancestor URIs
 * (the AppView call dedupes + the post cache stores them for 30d), and
 * returns the first ancestor with media per subject URI. Callers
 * substitute the ancestor's embed for gallery rendering while keeping
 * the like's own author / timestamp / surfacer intact.
 */
async function resolveAncestorImageEmbeds(
  hydrated: Map<string, HydratedPost>,
): Promise<
  Map<
    string,
    { embed: PostEmbedView; ancestorUri: string; ancestorPost: HydratedPost }
  >
> {
  type Need = { subjectUri: string; candidates: string[] }
  const needs: Need[] = []
  for (const [uri, post] of hydrated) {
    const subjectEmbed = post.embed as PostEmbedView | undefined
    if (allImagesOf(subjectEmbed).length > 0) continue
    const reply = post.record?.reply
    const cands: string[] = []
    if (reply?.parent?.uri) cands.push(reply.parent.uri)
    if (reply?.root?.uri && reply.root.uri !== reply.parent?.uri) {
      cands.push(reply.root.uri)
    }
    if (cands.length === 0) continue
    needs.push({ subjectUri: uri, candidates: cands })
  }
  if (needs.length === 0) return new Map()
  const allUris = Array.from(new Set(needs.flatMap((n) => n.candidates)))
  const ancestors = await hydratePostUris(allUris)
  const out = new Map<
    string,
    { embed: PostEmbedView; ancestorUri: string; ancestorPost: HydratedPost }
  >()
  for (const n of needs) {
    for (const c of n.candidates) {
      const p = ancestors.get(c)
      if (!p) continue
      const embed = p.embed as PostEmbedView | undefined
      if (!embed || allImagesOf(embed).length === 0) continue
      out.set(n.subjectUri, { embed, ancestorUri: c, ancestorPost: p })
      break
    }
  }
  return out
}

function mergeAndPrune(
  prev: ActivityHomeItem[],
  fresh: ActivityHomeItem[],
  retentionMs: number = ACTIVITY_RETENTION_MS,
): ActivityHomeItem[] {
  const cutoff = Date.now() - retentionMs
  const byId = new Map<string, ActivityHomeItem>()
  for (const it of prev) {
    if (Date.parse(it.indexedAt) >= cutoff) byId.set(it.id, it)
  }
  for (const it of fresh) {
    if (Date.parse(it.indexedAt) >= cutoff) byId.set(it.id, it)
  }
  return Array.from(byId.values())
}

/* ───────── AI feed (provider key in panel → curated gallery) ───────── */

function AiHome() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const agents = useAiSettings((s) => s.agents)
  const selectedProvider = useAiFeed((s) => s.selectedProvider)
  const prompt = useAiFeed((s) => s.prompt)
  const buildNonce = useAiFeed((s) => s.buildNonce)
  const setBusyShared = useAiFeed((s) => s.setBusy)
  const saveBuild = useAiFeed((s) => s.saveBuild)
  const buildKey = acc ? aiFeedBuildKey(acc.did, selectedProvider) : ''
  const blurAdult = useUI((s) => s.blurAdult)
  const galleryColumns = useGalleryPrefs((s) => s.columns)
  const isMobile = useIsMobile()
  const setGalleryColumns = useGalleryPrefs((s) => s.setColumns)
  const galleryKinds = useGalleryPrefs((s) => s.kinds)
  const sfw = useActivityState((s) => s.sfw)
  const adultCats = useActivityState((s) => s.adultCats)
  const nsfw = anyAdultOn(adultCats)

  const agent = agents.find(
    (a) => a.id === aiFeedAgentId(selectedProvider) && a.apiKey.trim(),
  )
  const anyKey = agents.some(
    (a) => a.id.startsWith('ai-feed-') && a.apiKey.trim(),
  )

  // Seed from the persisted build (if any) so leaving the tab / reloading
  // shows the curated feed instantly instead of forcing a fresh AI call.
  const [items, setItems] = useState<FeedItem[]>(
    () => (useAiFeed.getState().builds[buildKey]?.items as FeedItem[]) ?? [],
  )
  const [summary, setSummary] = useState(
    () => useAiFeed.getState().builds[buildKey]?.summary ?? '',
  )
  const [builtAt, setBuiltAt] = useState<number | null>(
    () => useAiFeed.getState().builds[buildKey]?.builtAt ?? null,
  )
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  // Re-hydrate when the account or provider changes (key change).
  useEffect(() => {
    const b = useAiFeed.getState().builds[buildKey]
    setItems((b?.items as FeedItem[]) ?? [])
    setSummary(b?.summary ?? '')
    setBuiltAt(b?.builtAt ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildKey])

  // Pull the curated content — the CHEAP part (public getAuthorFeed +
  // searchPosts reads, no AI). Accounts' recent posts AND posts matching the
  // AI-picked hashtags. Reused by build() and the auto-refresh.
  const fetchContent = useCallback(
    async (handles: string[], hashtags: string[] = []): Promise<FeedItem[]> => {
      if (!acc) return []
      const collected: FeedItem[] = []
      const seen = new Set<string>()
      const push = (it: FeedItem | undefined) => {
        const uri = it?.post?.uri
        if (uri && !seen.has(uri)) {
          seen.add(uri)
          collected.push(it as FeedItem)
        }
      }
      for (const h of handles) {
        try {
          const r = await api.appView<{ feed?: FeedItem[] }>({
            path: `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(h)}&limit=12`,
            accountDid: acc.did,
          })
          for (const it of r.feed ?? []) push(it)
        } catch {
          /* skip an account that won't resolve */
        }
      }
      for (const tag of hashtags) {
        const q = tag.startsWith('#') ? tag : `#${tag}`
        try {
          // searchPosts isn't on the public AppView — it needs an authed
          // request, so route it through the worker (api.xrpc) like the
          // campaign search does.
          const r = await withFreshAccess(acc.id, () =>
            api.xrpc<{ posts?: FeedItem['post'][] }>({
              accountId: acc.id,
              method: 'GET',
              path: `app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&limit=15`,
            }),
          )
          for (const p of r.posts ?? []) push({ post: p } as FeedItem)
        } catch {
          /* skip a tag that won't resolve */
        }
      }
      collected.sort((a, b) => postedMs(b.post) - postedMs(a.post))
      return collected
    },
    [acc],
  )

  const build = useCallback(async () => {
    if (!acc || !agent) return
    setBusy(true)
    setBusyShared(true)
    setErr(null)
    try {
      const handle = acc.handle.toLowerCase()
      const likeRows = await listAllCached(handle, COLLECTIONS.likes)
      const likeUris = likeRows
        .map((r) => (r.value as { subject?: { uri?: string } }).subject?.uri)
        .filter((u): u is string => !!u)
        .slice(0, 40)
      const likeMap = await hydratePostUris(likeUris)
      const likedSnippets = Array.from(likeMap.values())
        .map((p) => ({
          author: p.author?.handle ?? '',
          text: (p.record?.text ?? '').replace(/\s+/g, ' ').slice(0, 140),
        }))
        .filter((x) => x.text)
        .slice(0, 30)
      const likerRows = await listLikersForTarget(handle)
      const likerCount = new Map<string, number>()
      for (const r of likerRows)
        likerCount.set(r.likerHandle, (likerCount.get(r.likerHandle) ?? 0) + 1)
      const topLikers = Array.from(likerCount.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([h, n]) => ({ handle: h, likes: n }))
      const postRows = await listAllCached(handle, COLLECTIONS.posts)
      const tagCount = new Map<string, number>()
      for (const r of postRows) {
        const text = (r.value as { text?: string }).text ?? ''
        for (const m of text.matchAll(/#[A-Za-z0-9_]{2,40}/g)) {
          const t = m[0].toLowerCase()
          tagCount.set(t, (tagCount.get(t) ?? 0) + 1)
        }
      }
      const topTags = Array.from(tagCount.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30)
        .map(([t, n]) => ({ tag: t, count: n }))

      const request = prompt.trim()
      // A directed prompt drives the feed on its own; only the taste-based
      // mode needs cached signals.
      if (
        !request &&
        likedSnippets.length === 0 &&
        topLikers.length === 0 &&
        topTags.length === 0
      ) {
        throw new Error(
          'describe what you want above, OR open this account’s profile, pull likes (and 🔍 pull likers), then build.',
        )
      }
      const system = request
        ? `You build a custom Bluesky feed around what the user is LOOKING FOR. Use their request plus their taste signals (recent likes, top likers, top tags) and pick Bluesky accounts AND hashtags that best match. Respond with STRICT JSON ONLY:
{"summary":"1-2 sentences on the feed","accounts":["handle-without-@", ...],"hashtags":["#tag", ...]}
Give 8-16 handles and 5-12 real, commonly-used Bluesky hashtags relevant to the request.`
        : `You curate a custom Bluesky feed. From the user's recent LIKES (snippets), top LIKERS, and top TAGS, pick the accounts AND hashtags whose recent posts make the best personalised feed. Respond with STRICT JSON ONLY:
{"summary":"1-2 sentences on the vibe","accounts":["handle-without-@", ...],"hashtags":["#tag", ...]}
Give 10-18 handles and 4-10 hashtags — favour the likers + handles inferable from the snippets.`
      const payload = JSON.stringify({
        request: request || undefined,
        account: '@' + acc.handle,
        likedSnippets,
        topLikers,
        topTags,
      })
      const raw = await callAgent(agent, system, payload)
      const parsed = parseJsonish<{
        summary?: string
        accounts?: string[]
        hashtags?: string[]
      }>(raw)
      setSummary(parsed.summary ?? '')
      const handles = (parsed.accounts ?? [])
        .map((h) => h.replace(/^@/, '').trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 18)
      const hashtags = (parsed.hashtags ?? [])
        .map((t) => (t.startsWith('#') ? t : `#${t}`).trim().toLowerCase())
        .filter((t) => t.length > 1)
        .slice(0, 12)
      const collected = await fetchContent(handles, hashtags)
      setItems(collected)
      const at = Date.now()
      setBuiltAt(at)
      // Persist the curation (summary + HANDLES + HASHTAGS) + content so the
      // feed survives reloads AND can auto-refresh its content (no AI) later.
      saveBuild(aiFeedBuildKey(acc.did, selectedProvider), {
        summary: parsed.summary ?? '',
        handles,
        hashtags,
        items: collected,
        builtAt: at,
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setBusyShared(false)
    }
  }, [acc, agent, selectedProvider, prompt, saveBuild, setBusyShared, fetchContent])

  // Re-pull the curated accounts' recent posts and persist — NO AI call.
  // Used by the auto-refresh so the feed keeps updating on the same criteria.
  const refresh = useCallback(async () => {
    const b = useAiFeed.getState().builds[buildKey]
    const handles = (b?.handles as string[] | undefined) ?? []
    const hashtags = (b?.hashtags as string[] | undefined) ?? []
    if (!acc || (handles.length === 0 && hashtags.length === 0)) return
    try {
      const collected = await fetchContent(handles, hashtags)
      if (collected.length === 0) return
      setItems(collected)
      const at = Date.now()
      setBuiltAt(at)
      saveBuild(buildKey, {
        summary: b?.summary ?? '',
        handles,
        hashtags,
        items: collected,
        builtAt: at,
      })
    } catch {
      /* silent background refresh */
    }
  }, [acc, buildKey, fetchContent, saveBuild])

  // Run a full (AI) build when the panel's build button bumps the nonce.
  useEffect(() => {
    if (buildNonce > 0) void build()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildNonce])

  // Auto-update the curated feed's CONTENT (not the curation): refresh on
  // mount if stale, then every few minutes. New posts from the same accounts
  // flow in without re-running the AI.
  useEffect(() => {
    const b = useAiFeed.getState().builds[buildKey]
    if (!b?.handles?.length && !b?.hashtags?.length) return
    const STALE_MS = 2 * 60_000
    if (!b.builtAt || Date.now() - b.builtAt > STALE_MS) void refresh()
    const id = setInterval(() => void refresh(), 4 * 60_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildKey, refresh])

  type AiTile = {
    uri: string
    src: string
    alt?: string
    isVideo: boolean
    isText: boolean
    text?: string
    playlistUrl?: string
    fullsize?: string
    author: string
    isAdult: boolean
    ms: number
  }
  const tiles = useMemo<AiTile[]>(() => {
    const wantTxt = galleryKinds.includes('txt')
    const wantImg = galleryKinds.includes('img')
    const wantVid = galleryKinds.includes('vid')
    const passSens = (cat: AdultCategory | null) => (cat ? adultCats[cat] : sfw)
    const out: AiTile[] = []
    const seen = new Set<string>()
    for (const it of items) {
      const p = it.post
      if (!p?.uri) continue
      const cat = adultCategory(p)
      const adult = cat !== null
      if (!passSens(cat)) continue
      const ms = postedMs(p)
      const author = p.author.handle
      const media = allImagesOf(p.embed)
      if (media.length === 0) {
        if (!wantTxt) continue
        const txt = (p.record.text ?? '').trim()
        if (!txt) continue
        out.push({ uri: p.uri, src: '', isVideo: false, isText: true, text: txt, author, isAdult: adult, ms })
      } else {
        for (const m of media) {
          const isVid = m.isVideo === true
          if (isVid ? !wantVid : !wantImg) continue
          if (seen.has(m.src)) continue
          seen.add(m.src)
          out.push({ uri: p.uri, src: m.src, alt: m.alt, isVideo: isVid, isText: false, text: p.record.text, playlistUrl: m.playlistUrl, fullsize: m.fullsize, author, isAdult: adult, ms })
        }
      }
    }
    out.sort((a, b) => b.ms - a.ms)
    return out
  }, [items, galleryKinds, sfw, adultCats])

  if (!anyKey) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-ink-200">
        ✦ <strong className="text-white">AI custom feed</strong> — add an AI
        provider key in the right panel (OpenAI · Claude · Grok · Gemini), then
        hit <strong>build</strong>. The AI reads your cached likes, likers &amp;
        tags and curates a gallery.
      </div>
    )
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
        <span className="text-ink-300">
          ✦ AI feed · <strong className="text-white">{selectedProvider}</strong>
        </span>
        {builtAt ? (
          <span className="text-ink-500" title={new Date(builtAt).toLocaleString()}>
            · updated <LiveAgo whenMs={builtAt} /> · auto-refreshes (no AI)
          </span>
        ) : null}
        {summary ? <span className="text-ink-500">· {summary}</span> : null}
        <span className="mx-1 h-4 w-px bg-white/10" />
        <span>cols</span>
        <input
          type="range"
          min={2}
          max={12}
          step={1}
          value={galleryColumns}
          onChange={(e) => setGalleryColumns(parseInt(e.target.value, 10))}
          className="w-28 accent-[#6a7aa0]"
          aria-label="gallery columns"
        />
        <span className="w-5 text-right tabular-nums text-white">{galleryColumns}</span>
        <span className="tabular-nums text-ink-500">· {tiles.length} tiles</span>
      </div>
      {err ? (
        <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      {busy ? (
        <div className="text-xs text-ink-300">
          asking {selectedProvider} + fetching the curated accounts…
        </div>
      ) : null}
      {!busy && tiles.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
          {agent
            ? 'hit ✦ build / rebuild feed in the right panel →'
            : `no key for ${selectedProvider} — add one in the right panel, or pick a provider marked ✓.`}
        </div>
      ) : null}
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${capCols(galleryColumns, isMobile)}, minmax(0, 1fr))` }}
      >
        {tiles.map((t, idx) => (
          <button
            key={t.isText ? `txt:${t.uri}:${idx}` : `${t.src}:${idx}`}
            type="button"
            onClick={() => setLightboxIndex(idx)}
            className="group relative aspect-square overflow-hidden border border-white/[0.07] bg-white/5 hover:border-white/30"
            title={`@${t.author}`}
          >
            {t.isText ? (
              <div className="flex h-full w-full flex-col gap-1 px-2 pb-7 pt-7 text-left">
                <span className="text-[9px] uppercase tracking-wide text-ink-400">
                  ✎ @{t.author}
                </span>
                <p
                  className="line-clamp-[10] overflow-hidden whitespace-pre-wrap break-words text-ink-100"
                  style={{ fontSize: '12px', lineHeight: 1.35 }}
                >
                  {t.text}
                </p>
              </div>
            ) : (
              <div
                className={
                  blurAdult && t.isAdult
                    ? 'h-full w-full blur-md transition group-hover:blur-0'
                    : 'h-full w-full'
                }
              >
                <TilePreview
                  src={t.src}
                  fullsize={t.fullsize}
                  isVideo={t.isVideo}
                  playlistUrl={t.playlistUrl}
                />
              </div>
            )}
            <span className="absolute left-1 top-1 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-white">
              @{t.author}
            </span>
            {t.isAdult ? (
              <span className="absolute right-1 top-1 bg-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-white">
                18+
              </span>
            ) : null}
            {t.ms > 0 ? (
              <span
                className="absolute bottom-1 right-1 bg-ink-900/70 px-1.5 py-0.5 text-[9px] text-ink-100"
                title={fullClockMs(t.ms)}
              >
                <LiveAgo whenMs={t.ms} />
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
            isText: t.isText,
            text: t.text,
            playlistUrl: t.playlistUrl,
            fullsize: t.fullsize,
            source: 'ai',
            isAdult: t.isAdult,
            authorHandle: t.author,
            whenIso: new Date(t.ms).toISOString(),
          }))}
          index={lightboxIndex}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          blurAdult={blurAdult}
          counts={{
            total: tiles.length,
            safe: tiles.filter((t) => !t.isAdult).length,
            adult: tiles.filter((t) => t.isAdult).length,
          }}
        />
      ) : null}
    </div>
  )
}

/* ───────── blocks tab (cached) ───────── */

function RecordsTab({ kind }: { kind: 'blocks' }) {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const [rows, setRows] = useState<CachedRecordRow[]>([])
  const [count, setCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [actors, setActors] = useState<Map<string, ActorProfileLite>>(new Map())

  const handle = acc?.handle.toLowerCase() ?? ''
  const collection = useMemo<CollectionKey>(() => kind, [kind])

  async function refresh() {
    if (!handle) return
    const list = await listCached(handle, COLLECTIONS[collection], 0, 500)
    setRows(list)
    setCount(await activeCount(collection))
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, collection])

  async function pull(full = false) {
    setBusy(true)
    setErr(null)
    setProgress(0)
    try {
      const res = await pullCollection(collection, {
        full,
        onProgress: (p) => setProgress(p.pulled),
      })
      if (res.error) setErr(res.error)
      await refresh()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Hydrate blocked DIDs → profiles for the user-gallery tiles.
  useEffect(() => {
    if (rows.length === 0) return
    const dids = rows
      .map((r) => (r.value as { subject?: string }).subject)
      .filter((s): s is string => !!s && s.startsWith('did:'))
    if (dids.length === 0) return
    let cancelled = false
    void hydrateActors(dids.slice(0, 500)).then((map) => {
      if (!cancelled) setActors(map)
    })
    return () => {
      cancelled = true
    }
  }, [rows])

  const items = useMemo<UserGalleryItem[]>(
    () =>
      rows.map((r) => {
        const v = r.value as { subject?: string; createdAt?: string }
        const did = v.subject ?? ''
        const actor = did ? actors.get(did) : undefined
        return {
          did,
          handle: actor?.handle ?? '',
          displayName: actor?.displayName,
          avatar: actor?.avatar,
          missing: actor?.missing,
          subtitle: actor?.handle ? '@' + actor.handle : did || '(unknown)',
          lastActiveIso: typeof v.createdAt === 'string' ? v.createdAt : undefined,
          chips: typeof v.createdAt === 'string'
            ? [`blocked ${new Date(v.createdAt).toLocaleDateString()}`]
            : undefined,
        }
      }),
    [rows, actors],
  )

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline gap-2 text-xs text-ink-300">
        <span>
          <strong className="text-white">{count.toLocaleString()}</strong> cached{' '}
          {kind} for @{acc?.handle}
        </span>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => pull(false)}
          disabled={busy}
        >
          {busy ? `pulling… +${progress}` : `⤓ pull new`}
        </button>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => pull(true)}
          disabled={busy}
        >
          ⟳ full re-pull
        </button>
      </div>
      {err ? (
        <div className="surface-tool mb-3 px-3 py-2 text-xs text-rose-100">{err}</div>
      ) : null}
      <UserGallery
        items={items}
        sorts={['recent', 'alpha']}
        defaultSort="recent"
        emptyHint="nothing cached yet — hit ⤓ above."
      />
    </div>
  )
}
