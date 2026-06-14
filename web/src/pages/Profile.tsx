import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import clsx from 'clsx'
import { api, withFreshAccess } from '../api/client'
import {
  COLLECTIONS,
  pullCollection,
  targetCount,
  type CollectionKey,
} from '../api/pull'
import { autoSync, type AutoSyncEvent } from '../api/autoSync'
import {
  fullCachePull,
  type FullPullProgress,
} from '../api/fullCachePull'
import {
  getPullMeta,
  listLikersForTarget,
  listManifests,
  type LikerRecordRow,
  type LikerSourceKind,
  type PullManifestRow,
  type PullMetaRow,
} from '../cache/db'
import { pullLikersFor, type LikersPullProgress } from '../api/pullLikers'
import {
  bulkGetCachedPosts,
  countCached,
  getCachedProfileByHandle,
  listAllCached,
  listCached,
  type CachedRecordRow,
} from '../cache/db'
import { WarningIcon } from '../components/Icons'
import { useAccounts } from '../store/accounts'
import { useTabs } from '../store/tabs'
import { useUI } from '../store/ui'
import { ScheduleDialog } from '../scheduler/dialog'
import { PostMedia, type PostEmbedView } from '../components/PostMedia'
import { hydratePostUris, type HydratedPost } from '../api/hydratePosts'
import { hydrateActors, type ActorProfileLite } from '../api/hydrateActors'
import { RelativeTime } from '../components/RelativeTime'
import { ImageLightbox } from '../components/ImageLightbox'
import { TilePreview } from '../components/TilePreview'
import { UserGallery, type UserGalleryItem } from '../components/UserGallery'
import { LiveAgo } from '../components/LiveAgo'
import {
  useGalleryPrefs,
  type GallerySource,
  type Sensitivity,
} from '../store/galleryPrefs'
import {
  computeOverlapHeat,
  clockMs,
  fullClockMs,
  formatGap,
} from '../lib/overlapHeat'

interface ProfileResp {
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

interface FeedItem {
  post: {
    uri: string
    cid: string
    author: { did: string; handle: string; displayName?: string; avatar?: string }
    record: {
      text?: string
      reply?: { parent?: { uri?: string }; root?: { uri?: string } }
    }
    embed?: PostEmbedView
    indexedAt: string
    likeCount?: number
    repostCount?: number
    replyCount?: number
  }
}

type ProfileTab =
  | 'posts'
  | 'replies'
  | 'reposts'
  | 'likes'
  | 'follows'
  | 'blocks'
  | 'lists'
  | 'packs'
  | 'feeds'
  | 'gallery'
  | 'likers'

const PROFILE_TABS: { key: ProfileTab; label: string; coll?: CollectionKey }[] = [
  { key: 'posts', label: 'posts', coll: 'posts' },
  { key: 'replies', label: 'replies', coll: 'posts' },
  { key: 'reposts', label: 'reposts', coll: 'reposts' },
  { key: 'likes', label: 'likes', coll: 'likes' },
  { key: 'follows', label: 'follows', coll: 'follows' },
  { key: 'blocks', label: 'blocks', coll: 'blocks' },
  { key: 'lists', label: 'lists', coll: 'lists' },
  { key: 'packs', label: 'packs', coll: 'packs' },
  { key: 'feeds', label: 'feeds', coll: 'feeds' },
  { key: 'gallery', label: 'gallery' },
  { key: 'likers', label: 'likers' },
]

export function Profile() {
  const { handle: rawHandle } = useParams<{ handle: string }>()
  const handleParam = (rawHandle ?? '').replace(/^@/, '').toLowerCase()
  const navigate = useNavigate()
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  // autoAdd (not open): viewing a profile seeds the gallery but NEVER
  // resurrects someone the operator dismissed (✕).
  const upsertOpenTab = useTabs((s) => s.autoAdd)
  const [profile, setProfile] = useState<ProfileResp | null>(null)
  const [tab, setTab] = useState<ProfileTab>('posts')
  const [err, setErr] = useState<string | null>(null)
  const [pullAll, setPullAll] = useState<{
    running: boolean
    current: string
    counts: Record<string, number>
    error?: string
  } | null>(null)
  const [sync, setSync] = useState<{
    running: boolean
    current?: CollectionKey
    counts: Record<string, number>
    lastPulledAt?: number
    errors: string[]
  }>({ running: false, counts: {}, errors: [] })
  const [fullPull, setFullPull] = useState<{
    running: boolean
    current?: CollectionKey
    pulled: Record<string, number>
    deleted: Record<string, number>
    completed: Record<string, boolean>
    errors: string[]
  } | null>(null)
  const [manifests, setManifests] = useState<PullManifestRow[]>([])
  const fullPullCancel = useRef(false)
  const skipRefsRef = useRef<Partial<Record<CollectionKey, { current: boolean }>>>({})
  // Per-handle gallery buffer kept up here so the Gallery component
  // can remount cleanly per handle (key=) without losing browse state.
  const galleryBuffersRef = useRef<Map<string, GalleryBuffer>>(new Map())

  // Resolve handle → profile + DID via getProfile (uses active account auth).
  // On failure (target deactivated / suspended / 404), fall back to the
  // cached profile row so the records tabs can still render from the
  // local cache. If even that's missing, synthesize a minimal stub so
  // we don't get stuck on the loading screen.
  useEffect(() => {
    if (!handleParam || !acc) return
    setErr(null)
    let cancelled = false
    void withFreshAccess(acc.id, () =>
      api.xrpc<ProfileResp>({
        accountId: acc.id,
        method: 'GET',
        path: `app.bsky.actor.getProfile?actor=${encodeURIComponent(handleParam)}`,
      }),
    )
      .then((p) => {
        if (cancelled) return
        setProfile(p)
        upsertOpenTab({
          handle: p.handle,
          did: p.did,
          displayName: p.displayName ?? null,
          avatar: p.avatar ?? null,
        })
      })
      .catch(async (e) => {
        if (cancelled) return
        const reason = e instanceof Error ? e.message : String(e)
        // Try the cached profile row first — populated by past
        // hydration / autoSync. If found, mount it and surface a
        // banner with the live error.
        const cached = await getCachedProfileByHandle(handleParam).catch(
          () => undefined,
        )
        if (cached) {
          const prof = cached.profile as Record<string, unknown> | null
          setProfile({
            did: cached.did,
            handle: cached.handle,
            displayName: (prof?.displayName as string | undefined) ?? undefined,
            description: (prof?.description as string | undefined) ?? undefined,
            avatar: (prof?.avatar as string | undefined) ?? undefined,
            banner: (prof?.banner as string | undefined) ?? undefined,
            followersCount: (prof?.followersCount as number | undefined) ?? 0,
            followsCount: (prof?.followsCount as number | undefined) ?? 0,
            postsCount: (prof?.postsCount as number | undefined) ?? 0,
          } as ProfileResp)
          setErr(`${reason} — showing cached profile + records`)
          return
        }
        // No cached profile either — synthesize a stub so the
        // RecordsView can still try listCached(handleParam, ...).
        setProfile({
          did: '',
          handle: handleParam,
          displayName: undefined,
          description: undefined,
          avatar: undefined,
          banner: undefined,
          followersCount: 0,
          followsCount: 0,
          postsCount: 0,
        } as ProfileResp)
        setErr(`${reason} — showing cached records only`)
      })
    return () => {
      cancelled = true
    }
  }, [handleParam, acc, upsertOpenTab])

  // Background auto-sync: as soon as we know the target's DID, walk every
  // collection's incremental delta. Skips anything pulled in the last 5
  // minutes (cooldown) so re-mounts are cheap.
  useEffect(() => {
    if (!profile) return
    const ctrl = new AbortController()
    setSync({ running: true, counts: {}, errors: [] })
    const counts: Record<string, number> = {}
    void autoSync({
      targetHandle: profile.handle,
      targetDid: profile.did,
      signal: ctrl.signal,
      onEvent: (e: AutoSyncEvent) => {
        if (e.status === 'running' || e.status === 'done') {
          counts[e.collection] = e.pulled
        }
        setSync((prev) => ({
          running: e.status === 'running',
          current: e.status === 'running' ? e.collection : undefined,
          counts: { ...counts },
          lastPulledAt: prev.lastPulledAt,
          errors: e.error ? [...prev.errors, `${e.collection}: ${e.error}`] : prev.errors,
        }))
      },
    }).then(async () => {
      // Pick up the freshest lastPulledAt across collections.
      const metas: PullMetaRow[] = []
      for (const c of Object.keys(COLLECTIONS) as CollectionKey[]) {
        const m = await getPullMeta(profile.handle.toLowerCase(), COLLECTIONS[c])
        if (m) metas.push(m)
      }
      const latest = metas.reduce(
        (max, m) => (m.lastPulledAt > max ? m.lastPulledAt : max),
        0,
      )
      setSync((prev) => ({
        ...prev,
        running: false,
        current: undefined,
        lastPulledAt: latest > 0 ? latest : Date.now(),
      }))
    })
    return () => {
      ctrl.abort()
    }
  }, [profile])

  async function refreshManifests() {
    if (!profile) return
    const ms = await listManifests(profile.handle.toLowerCase())
    setManifests(ms)
  }

  async function runFullCachePull() {
    if (!profile) return
    fullPullCancel.current = false
    // Fresh per-collection skip refs each run. Skipping a collection is
    // surfaced via the ✕ button on its row in the progress strip.
    const skipRefs: Partial<Record<CollectionKey, { current: boolean }>> = {
      posts: { current: false },
      reposts: { current: false },
      likes: { current: false },
      follows: { current: false },
      blocks: { current: false },
      lists: { current: false },
      packs: { current: false },
      feeds: { current: false },
    }
    skipRefsRef.current = skipRefs
    setFullPull({
      running: true,
      pulled: {},
      deleted: {},
      completed: {},
      errors: [],
    })
    const ctrl = new AbortController()
    // Bridge our cancel ref to AbortController.
    const cancelPoll = setInterval(() => {
      if (fullPullCancel.current) ctrl.abort()
    }, 200)
    try {
      await fullCachePull({
        targetHandle: profile.handle,
        targetDid: profile.did,
        profile: { postsCount: profile.postsCount, followsCount: profile.followsCount },
        signal: ctrl.signal,
        skipRefs,
        onProgress: (p: FullPullProgress) => {
          setFullPull((prev) =>
            prev
              ? {
                  ...prev,
                  current: p.collection,
                  pulled: { ...prev.pulled, [p.collection]: p.pulled },
                  deleted: { ...prev.deleted, [p.collection]: p.deletedThisWalk },
                  completed: { ...prev.completed, [p.collection]: p.completed },
                  errors: p.error
                    ? [...prev.errors, `${p.collection}: ${p.error}`]
                    : prev.errors,
                }
              : prev,
          )
        },
      })
    } finally {
      clearInterval(cancelPoll)
      setFullPull((prev) => (prev ? { ...prev, running: false } : prev))
      await refreshManifests()
    }
  }

  // Refresh manifest readout whenever profile or sync changes.
  useEffect(() => {
    void refreshManifests()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, sync.running])

  async function runPullAll() {
    if (!profile) return
    const collections: CollectionKey[] = [
      'posts',
      'reposts',
      'likes',
      'follows',
      'blocks',
      'lists',
      'packs',
      'feeds',
    ]
    const counts: Record<string, number> = {}
    setPullAll({ running: true, current: 'starting…', counts })
    for (const c of collections) {
      setPullAll({ running: true, current: c, counts: { ...counts } })
      const res = await pullCollection(c, {
        targetHandle: profile.handle,
        targetDid: profile.did,
        full: false,
        onProgress: (p) => {
          counts[c] = p.pulled
          setPullAll({ running: true, current: c, counts: { ...counts } })
        },
      })
      if (res.error) {
        setPullAll({ running: false, current: c, counts, error: res.error })
        return
      }
    }
    setPullAll({ running: false, current: 'done', counts })
  }

  if (!acc) {
    return (
      <main className="w-full p-4 text-sm text-ink-200">
        sign in to load profiles.
      </main>
    )
  }
  if (!handleParam) {
    return <main className="w-full p-4 text-sm">no handle.</main>
  }
  if (!profile) {
    // Only show the bare loading screen when there's no profile AND
    // no fallback yet. The catch above always sets profile (cached
    // or stub), so this only runs during the initial in-flight fetch.
    return (
      <main className="w-full p-4 text-xs text-ink-300">loading @{handleParam}…</main>
    )
  }

  return (
    <main className="w-full space-y-3 p-4">
      {err ? (
        <div className="flex items-center gap-1 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          <WarningIcon size={13} className="shrink-0" /> {err}
        </div>
      ) : null}
      <div className="glass-tinted overflow-hidden">
        {profile.banner ? (
          <img src={profile.banner} alt="" className="h-32 w-full object-cover" />
        ) : (
          <div className="h-12 w-full bg-gradient-to-r from-sky-500/30 to-violet-500/30" />
        )}
        <div className="flex items-end gap-3 p-4">
          {profile.avatar ? (
            <img
              src={profile.avatar}
              alt=""
              className="-mt-12 h-20 w-20 rounded-2xl border-4 border-ink-900 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="-mt-12 h-20 w-20 rounded-2xl border-4 border-ink-900 bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold text-white">
              {profile.displayName ?? '@' + profile.handle}
            </div>
            <div className="text-xs text-ink-300">@{profile.handle}</div>
            <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-ink-300">
              <span>
                <strong className="text-white">
                  {profile.followsCount?.toLocaleString() ?? 0}
                </strong>{' '}
                following
              </span>
              <span>
                <strong className="text-white">
                  {profile.followersCount?.toLocaleString() ?? 0}
                </strong>{' '}
                followers
              </span>
              <span>
                <strong className="text-white">
                  {profile.postsCount?.toLocaleString() ?? 0}
                </strong>{' '}
                posts
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              className="glass-button text-xs"
              onClick={() => navigate(-1)}
            >
              ◀ back
            </button>
            <button
              type="button"
              className="glass-button text-xs"
              disabled={pullAll?.running || fullPull?.running}
              onClick={runPullAll}
              title="incremental pull-all: walk every collection from cached tip"
              style={{ borderColor: '#41526e', color: 'var(--accent-strong)' }}
            >
              {pullAll?.running ? `pulling ${pullAll.current}…` : '⤓ pull all'}
            </button>
            <button
              type="button"
              className="glass-button text-xs"
              disabled={fullPull?.running || pullAll?.running}
              onClick={() => void runFullCachePull()}
              title="walk every collection from scratch (ignores cached tip), records deletions, marks manifest complete"
              style={{ borderColor: '#fbbf24', color: '#fcd34d' }}
            >
              {fullPull?.running ? `🔍 ${fullPull.current ?? '…'}` : '🔍 cache fully'}
            </button>
            {fullPull?.running ? (
              <button
                type="button"
                className="glass-button text-xs"
                onClick={() => {
                  fullPullCancel.current = true
                }}
              >
                ✕ stop
              </button>
            ) : null}
          </div>
        </div>
        {profile.description ? (
          <p className="border-t border-white/10 px-4 py-3 text-sm whitespace-pre-wrap text-ink-100">
            {profile.description}
          </p>
        ) : null}
      </div>

      <SyncStatusBar sync={sync} />

      {fullPull ? (
        <div className="glass flex flex-col gap-1 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-baseline gap-2">
            <strong className="text-white">
              {fullPull.running
                ? `🔍 cache fully — ${fullPull.current ?? '…'}`
                : '✓ full cache pass done'}
            </strong>
            {fullPull.errors.length > 0 ? (
              <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-rose-100">
                {fullPull.errors.length} error{fullPull.errors.length === 1 ? '' : 's'}
              </span>
            ) : null}
            {!fullPull.running ? (
              <button
                type="button"
                className="ml-auto rounded text-ink-400 hover:text-rose-300"
                onClick={() => setFullPull(null)}
                aria-label="dismiss"
              >
                ✕
              </button>
            ) : null}
          </div>
          {/* Per-collection rows in priority order, top-to-bottom, with
              per-row ✕ skip while the pull is running. The manifest is
              authoritative once a row's ✓ ticks. */}
          <div className="grid gap-0.5">
            {(
              [
                'posts',
                'reposts',
                'likes',
                'follows',
                'blocks',
                'lists',
                'packs',
                'feeds',
              ] as CollectionKey[]
            ).map((c) => {
              const pulled = fullPull.pulled[c] ?? 0
              const deleted = fullPull.deleted[c] ?? 0
              const completed = fullPull.completed[c]
              const isCurrent = fullPull.running && fullPull.current === c
              return (
                <div
                  key={c}
                  className={`flex items-center gap-2 rounded px-2 py-0.5 ${
                    isCurrent ? 'bg-white/5' : ''
                  }`}
                >
                  <span className="w-16 shrink-0 font-mono text-ink-300">{c}</span>
                  <span className="text-ink-200">
                    +{pulled.toLocaleString()}
                    {deleted ? ` · -${deleted.toLocaleString()}` : ''}
                  </span>
                  <span className="ml-2 flex-1 text-[10px] text-ink-400">
                    {completed
                      ? '✓ complete'
                      : isCurrent
                        ? 'walking…'
                        : pulled > 0
                          ? 'partial'
                          : fullPull.running
                            ? 'queued'
                            : '—'}
                  </span>
                  {fullPull.running && !completed ? (
                    <button
                      type="button"
                      onClick={() => {
                        const ref = skipRefsRef.current[c]
                        if (ref) ref.current = true
                      }}
                      className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-ink-300 hover:bg-white/10 hover:text-rose-300"
                      title={`skip ${c} and move to the next collection`}
                    >
                      ✕ skip
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      {manifests.length > 0 ? (
        <div className="glass flex flex-wrap items-baseline gap-1.5 px-3 py-2 text-[10px] text-ink-300">
          <span className="text-[10px] uppercase tracking-widest text-ink-400">
            cache manifest
          </span>
          {manifests.map((m) => {
            const interrupted = !m.completed && !!m.lastCursor
            return (
              <span
                key={m.id}
                className={`rounded-full border px-2 py-0.5 ${
                  m.completed
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                    : interrupted
                      ? 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100'
                      : 'border-amber-400/30 bg-amber-500/10 text-amber-100'
                }`}
                title={
                  (m.lastFullWalkAt
                    ? `last full walk ${new Date(m.lastFullWalkAt).toLocaleString()}`
                    : 'never fully walked') +
                  (m.deletedThisWalk
                    ? ` · ${m.deletedThisWalk} marked deleted at last walk`
                    : '') +
                  (interrupted
                    ? ` · interrupted, will resume from saved cursor (${m.lastCursorAt ? new Date(m.lastCursorAt).toLocaleString() : ''})`
                    : '')
                }
              >
                {m.collection.split('.').slice(-1)[0]}{' '}
                {m.totalCached.toLocaleString()}
                {m.totalKnown != null && m.totalKnown !== m.totalCached
                  ? ` / ${m.totalKnown.toLocaleString()}`
                  : ''}
                {m.completed ? ' ✓' : interrupted ? ' ↻' : ' …'}
              </span>
            )
          })}
          {manifests.some((m) => !m.completed && m.lastCursor) ? (
            <span className="ml-2 text-[10px] text-fuchsia-200">
              ↻ click 🔍 cache fully — will resume from where it stopped
            </span>
          ) : null}
        </div>
      ) : null}

      {pullAll ? (
        <div className="glass flex flex-wrap items-baseline gap-2 px-3 py-2 text-[11px] text-ink-200">
          <strong className="text-white">
            {pullAll.running ? '⤓ pulling all' : '✓ pull-all done'}
          </strong>
          <span className="text-ink-400">current: {pullAll.current}</span>
          {Object.entries(pullAll.counts).map(([k, v]) => (
            <span key={k} className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5">
              {k} +{v}
            </span>
          ))}
          {pullAll.error ? (
            <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-rose-100">
              {pullAll.error}
            </span>
          ) : null}
          {!pullAll.running ? (
            <button
              type="button"
              className="ml-auto rounded text-ink-400 hover:text-rose-300"
              onClick={() => setPullAll(null)}
              aria-label="dismiss"
            >
              ✕
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1">
        {PROFILE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={clsx(
              'glass-button text-xs',
              t.key === tab && 'border-[#41526e] text-white',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Gallery-only profile: posts / replies / reposts / likes each render
          the media gallery scoped to that single source (no list view). The
          standalone `gallery` tab keeps the multi-source pill switcher.
          follows / blocks / lists / packs / feeds stay as record views —
          they're account / metadata, not media to tile. */}
      {tab === 'gallery' ||
      tab === 'posts' ||
      tab === 'replies' ||
      tab === 'reposts' ||
      tab === 'likes' ? (
        <Gallery
          key={`${profile.handle.toLowerCase()}:${tab}`}
          targetHandle={profile.handle}
          targetDid={profile.did}
          accountId={acc.id}
          knownPostsTotal={profile.postsCount ?? null}
          fullPullRunning={!!fullPull?.running}
          sharedBufferRef={galleryBuffersRef}
          forcedSource={tab === 'gallery' ? undefined : tab}
        />
      ) : tab === 'likers' ? (
        <LikersView targetHandle={profile.handle} />
      ) : (
        <RecordsView
          tab={tab}
          targetHandle={profile.handle}
          targetDid={profile.did}
        />
      )}
    </main>
  )
}

/* ───────── live auto-sync status banner ───────── */

function SyncStatusBar({
  sync,
}: {
  sync: {
    running: boolean
    current?: CollectionKey
    counts: Record<string, number>
    lastPulledAt?: number
    errors: string[]
  }
}) {
  const totalNew = Object.values(sync.counts).reduce((s, n) => s + n, 0)
  const lastPulledAgo = sync.lastPulledAt
    ? formatAgo(Date.now() - sync.lastPulledAt)
    : null
  return (
    <div className="glass flex flex-wrap items-baseline gap-2 px-3 py-2 text-[11px]">
      <strong className="text-white">
        {sync.running
          ? `🔄 syncing ${sync.current ?? '…'}`
          : totalNew > 0
            ? `✓ +${totalNew} synced`
            : '✓ up to date'}
      </strong>
      {Object.entries(sync.counts)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => (
          <span
            key={k}
            className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-100"
          >
            {k} +{v}
          </span>
        ))}
      {!sync.running && lastPulledAgo ? (
        <span className="text-ink-400">last pulled {lastPulledAgo}</span>
      ) : null}
      {sync.errors.length > 0 ? (
        <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-rose-100">
          {sync.errors.length} error{sync.errors.length === 1 ? '' : 's'}
        </span>
      ) : null}
    </div>
  )
}

function formatAgo(ms: number): string {
  if (ms < 60_000) return 'just now'
  const m = Math.floor(ms / 60_000)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

/**
 * Live-counting "ago" formatter. Returns seconds resolution under a
 * minute, m+s under an hour, h+m under a day, then days. The grid uses
 * this with a 30s tick; the lightbox uses it with a 1s tick so the
 * counter ticks up while you sit on the image.
 */
export function formatAgoLive(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 1000) return 'just now'
  const s = Math.floor(diff / 1000)
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  const sr = s - m * 60
  if (m < 60) return sr === 0 ? `${m}m ago` : `${m}m ${sr}s ago`
  const h = Math.floor(m / 60)
  const mr = m - h * 60
  if (h < 24) return mr === 0 ? `${h}h ago` : `${h}h ${mr}m ago`
  const d = Math.floor(h / 24)
  const hr = h - d * 24
  if (d < 30) return hr === 0 ? `${d}d ago` : `${d}d ${hr}h ago`
  const mo = Math.floor(d / 30)
  return `${mo}mo ago`
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`
  const m = Math.floor(s / 60)
  const rest = Math.round(s - m * 60)
  if (m < 60) return rest === 0 ? `${m}m` : `${m}m ${rest}s`
  const h = Math.floor(m / 60)
  const mr = m - h * 60
  return mr === 0 ? `${h}h` : `${h}h ${mr}m`
}

/* ───────── records view (every non-gallery tab) ───────── */

function RecordsView({
  tab,
  targetHandle,
  targetDid,
}: {
  tab: ProfileTab
  targetHandle: string
  targetDid: string
}) {
  const meta = PROFILE_TABS.find((t) => t.key === tab)!
  const collection = meta.coll!
  const [rows, setRows] = useState<CachedRecordRow[]>([])
  const [count, setCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [dialog, setDialog] = useState<
    | null
    | {
        kind: 'like' | 'repost' | 'follow' | 'reply'
        subject: string
        subjectCid?: string
        parentText?: string
        authorHandle?: string
        replyRootUri?: string
      }
  >(null)
  const handleLc = targetHandle.toLowerCase()
  const [hydrated, setHydrated] = useState<Map<string, HydratedPost>>(new Map())
  // For follows/blocks tabs: did → AppView profile (or { missing:true })
  // so the cards can show pfp + handle / "Profile no longer exists".
  const [actors, setActors] = useState<Map<string, ActorProfileLite>>(new Map())
  // Render cap: keep DOM bounded for big buffers (5000 rows × heavy
  // PostMedia would crawl). Sentinel grows by RECORDS_RENDER_STEP.
  const RECORDS_RENDER_STEP = 200
  const [recRenderCap, setRecRenderCap] = useState(RECORDS_RENDER_STEP)
  const recSentinelRef = useRef<HTMLDivElement | null>(null)

  async function refresh() {
    const list = await listCached(handleLc, COLLECTIONS[collection], 0, 5000)
    let filtered = list
    if (tab === 'posts')
      filtered = list.filter(
        (r) => !(r.value as { reply?: unknown }).reply,
      )
    else if (tab === 'replies')
      filtered = list.filter((r) => !!(r.value as { reply?: unknown }).reply)
    setRows(filtered)
    setCount(await targetCount(handleLc, collection))
  }

  useEffect(() => {
    void refresh()
    setRecRenderCap(RECORDS_RENDER_STEP)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleLc, collection, tab])

  // IntersectionObserver on the bottom sentinel — grow render cap.
  useEffect(() => {
    const el = recSentinelRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return
        setRecRenderCap((c) =>
          Math.min(c + RECORDS_RENDER_STEP, rows.length + RECORDS_RENDER_STEP),
        )
      },
      { rootMargin: '600px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [rows.length])

  // Per-tab fresh-on-click: when switching to a tab whose meta is older
  // than the autoSync cooldown, fire just this collection's incremental
  // pull and refresh after.
  useEffect(() => {
    if (!targetDid) return
    const ctrl = new AbortController()
    void autoSync({
      targetHandle: handleLc,
      targetDid,
      only: collection,
      signal: ctrl.signal,
    }).then(() => {
      if (!ctrl.signal.aborted) void refresh()
    })
    return () => {
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleLc, targetDid, collection])

  // Progressive hydration: hydrate AppView posts for the rows that
  // are currently inside the render window (recRenderCap). Each time
  // the sentinel grows the cap, more rows enter the window and we
  // hydrate their embeds + counts. Embeds + media render on every
  // scroll segment, not just the first 200.
  useEffect(() => {
    if (rows.length === 0) return
    const visible = rows.slice(0, recRenderCap)
    let uris: string[] = []
    if (tab === 'posts' || tab === 'replies') {
      uris = visible.map((r) => r.uri)
    } else if (tab === 'likes' || tab === 'reposts') {
      uris = visible
        .map((r) => (r.value as { subject?: { uri?: string } }).subject?.uri ?? '')
        .filter((u) => u.length > 0)
    }
    if (uris.length === 0) return
    // Skip URIs we already have a hydrated entry for so we only fetch
    // the new ones each time the cap grows.
    const need = uris.filter((u) => !hydrated.has(u))
    if (need.length === 0) return
    let cancelled = false
    void hydratePostUris(need.slice(0, 1000)).then((map) => {
      if (cancelled) return
      setHydrated((prev) => {
        const next = new Map(prev)
        for (const [k, v] of map) next.set(k, v)
        return next
      })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, tab, recRenderCap])

  // Follows / blocks: subject is a DID. Batched getProfiles → cards
  // with avatar + handle. Misses become "Profile no longer exists".
  useEffect(() => {
    if (rows.length === 0) return
    if (tab !== 'follows' && tab !== 'blocks') return
    const dids: string[] = []
    for (const r of rows) {
      const s = (r.value as { subject?: unknown }).subject
      if (typeof s === 'string' && s.startsWith('did:')) dids.push(s)
    }
    if (dids.length === 0) return
    let cancelled = false
    void hydrateActors(dids.slice(0, 500)).then((map) => {
      if (cancelled) return
      setActors((prev) => {
        const next = new Map(prev)
        for (const [k, v] of map) next.set(k, v)
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [rows, tab])

  async function pull(full = false) {
    setBusy(true)
    setErr(null)
    setProgress(0)
    try {
      const res = await pullCollection(collection, {
        targetHandle: handleLc,
        targetDid,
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

  // follows / blocks render as a user-gallery (tiles are accounts), not a
  // vertical list (REORG_PLAN §5.2 / §F).
  const isUserTab = tab === 'follows' || tab === 'blocks'
  const userItems = useMemo<UserGalleryItem[]>(() => {
    if (!isUserTab) return []
    return rows.map((r) => {
      const v = r.value as { subject?: unknown; createdAt?: unknown }
      const did = typeof v.subject === 'string' ? v.subject : ''
      const actor = did ? actors.get(did) : undefined
      const createdAt = typeof v.createdAt === 'string' ? v.createdAt : undefined
      return {
        did,
        handle: actor?.handle ?? '',
        displayName: actor?.displayName,
        avatar: actor?.avatar,
        missing: actor?.missing,
        subtitle: actor?.handle ? '@' + actor.handle : did || '(unknown)',
        lastActiveIso: createdAt,
        chips: createdAt
          ? [
              `${tab === 'blocks' ? 'blocked' : 'followed'} ${new Date(
                createdAt,
              ).toLocaleDateString()}`,
            ]
          : undefined,
      }
    })
  }, [isUserTab, rows, actors, tab])

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline gap-2 text-xs text-ink-300">
        <span>
          <strong className="text-white">{rows.length.toLocaleString()}</strong> shown ·{' '}
          {count.toLocaleString()} cached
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
        <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      {rows.length === 0 && !isUserTab ? (
        <div className="surface-tool p-3 text-xs text-ink-300">
          nothing cached yet — hit ⤓ above. (Some collections are empty for accounts
          that don't use them.)
        </div>
      ) : null}
      {isUserTab ? (
        <UserGallery
          items={userItems}
          sorts={['recent', 'alpha']}
          defaultSort="recent"
          emptyHint="nothing cached yet — hit ⤓ above."
        />
      ) : (
        <>
          <div className="space-y-2">
            {rows.slice(0, recRenderCap).map((r) => (
              <RecordRowCard
                key={r.uri}
                row={r}
                tab={tab}
                hydrated={hydrated}
                actors={actors}
                onAct={(payload) => setDialog(payload)}
              />
            ))}
          </div>
          <div
            ref={recSentinelRef}
            className="mt-4 flex items-center justify-center py-4 text-xs text-ink-400"
          >
            {recRenderCap < rows.length
              ? `scroll for more (showing ${recRenderCap.toLocaleString()} / ${rows.length.toLocaleString()})`
              : rows.length > 0
                ? 'end'
                : null}
          </div>
        </>
      )}
      {dialog ? (
        <ScheduleDialog
          open
          kind={dialog.kind}
          subject={dialog.subject}
          subjectCid={dialog.subjectCid}
          replyParentUri={dialog.kind === 'reply' ? dialog.subject : undefined}
          replyRootUri={dialog.replyRootUri}
          replyParentText={dialog.parentText}
          replyParentAuthorHandle={dialog.authorHandle}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  )
}

function RecordRowCard({
  row,
  tab,
  hydrated,
  actors,
  onAct,
}: {
  row: CachedRecordRow
  tab: ProfileTab
  hydrated: Map<string, HydratedPost>
  actors: Map<string, ActorProfileLite>
  onAct: (p: {
    kind: 'like' | 'repost' | 'follow' | 'reply'
    subject: string
    subjectCid?: string
    parentText?: string
    authorHandle?: string
    replyRootUri?: string
  }) => void
}) {
  const v = row.value as Record<string, unknown>
  if (tab === 'posts' || tab === 'replies') {
    const h = hydrated.get(row.uri)
    return (
      <HydratedPostCard
        post={h}
        fallbackText={(v.text as string) ?? ''}
        fallbackUri={row.uri}
        fallbackCid={row.cid ?? null}
        onAct={onAct}
      />
    )
  }
  if (tab === 'likes' || tab === 'reposts') {
    // Cast to `| undefined` first so the `.uri` access is on a real
    // optional. Earlier `(v.subject as {uri?:string}).uri` was a TS-
    // only cast — at runtime if v.subject was undefined, the `.uri`
    // read threw and crashed the tree.
    const subj = v.subject as { uri?: string; cid?: string } | undefined
    const sub = subj?.uri ?? ''
    const cid = subj?.cid ?? null
    const h = hydrated.get(sub)
    return (
      <HydratedPostCard
        post={h}
        fallbackText=""
        fallbackUri={sub}
        fallbackCid={cid}
        onAct={onAct}
        verb={tab === 'likes' ? 'liked' : 'reposted'}
      />
    )
  }
  if (tab === 'follows' || tab === 'blocks') {
    const rawSubject = v.subject
    // Defensive: a follow/block record's subject must be a DID string.
    // If it's an object (corrupt record, future schema, etc) coerce
    // to its JSON form so React doesn't choke on rendering.
    const subjectDid = typeof rawSubject === 'string' ? rawSubject : ''
    const actor = subjectDid ? actors.get(subjectDid) : undefined
    const createdAt = typeof v.createdAt === 'string' ? v.createdAt : undefined
    return (
      <ActorCard
        did={subjectDid}
        actor={actor}
        rkey={row.rkey}
        createdAt={createdAt}
      />
    )
  }
  if (tab === 'lists' || tab === 'packs') {
    const name = asString(v.name)
    const desc = asString(v.description)
    return (
      <article className="glass p-3 text-xs">
        <div className="font-bold text-white">{name || '(unnamed)'}</div>
        {desc ? <p className="text-ink-200">{desc}</p> : null}
        <div className="mt-1 font-mono text-[10px] text-ink-500">{row.rkey}</div>
      </article>
    )
  }
  if (tab === 'feeds') {
    const name = asString(v.displayName)
    const desc = asString(v.description)
    return (
      <article className="glass p-3 text-xs">
        <div className="font-bold text-white">{name || '(unnamed)'}</div>
        {desc ? <p className="text-ink-200">{desc}</p> : null}
        <div className="mt-1 font-mono text-[10px] text-ink-500">{row.rkey}</div>
      </article>
    )
  }
  return null
}

/** Coerce a possibly-non-string value to string. Stops React error
 *  #31 when a typecast lies about the shape. */
function asString(x: unknown): string {
  if (x == null) return ''
  if (typeof x === 'string') return x
  try {
    return String(x)
  } catch {
    return ''
  }
}

function ActorCard({
  did,
  actor,
  rkey,
  createdAt,
}: {
  did: string
  actor: ActorProfileLite | undefined
  rkey: string
  /** ISO timestamp from the follow/block record itself. */
  createdAt?: string
}) {
  const navigate = useNavigate()
  // Live ticker so the "Xd ago" stays current without a remount.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  const loading = !actor && did.startsWith('did:')
  const missing = !!actor?.missing
  const handle = actor?.handle && !missing ? actor.handle : ''
  const display = actor?.displayName ?? (handle ? '@' + handle : '')
  const ts = createdAt ? Date.parse(createdAt) : NaN
  const dateLabel = Number.isFinite(ts)
    ? new Date(ts).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null
  const ago = Number.isFinite(ts) ? agoShort(ts, now) : null
  return (
    <article
      className={clsx(
        'glass flex items-center gap-2 px-3 py-2 text-xs',
        missing && 'opacity-70',
      )}
    >
      {actor?.avatar ? (
        <img
          src={actor.avatar}
          alt=""
          className="h-8 w-8 shrink-0 rounded-md object-cover"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="h-8 w-8 shrink-0 rounded-md bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
      )}
      <div className="min-w-0 flex-1">
        {missing ? (
          <div className="text-rose-200">Profile no longer exists</div>
        ) : loading ? (
          <div className="text-ink-400">…</div>
        ) : handle ? (
          <button
            type="button"
            onClick={() => navigate(`/profile/${encodeURIComponent(handle)}`)}
            className="text-left text-white hover:underline"
          >
            {display}
          </button>
        ) : (
          <div className="text-ink-300">(no handle)</div>
        )}
        <div className="truncate font-mono text-[10px] text-ink-400">
          {handle ? '@' + handle : did || '(unknown did)'}
        </div>
      </div>
      {dateLabel ? (
        <div
          className="flex shrink-0 flex-col items-end leading-tight"
          title={createdAt}
        >
          <span className="text-[10px] text-ink-200">{dateLabel}</span>
          <span className="text-[9px] text-ink-500">{ago} ago</span>
        </div>
      ) : null}
      <div className="font-mono text-[10px] text-ink-500">{rkey}</div>
    </article>
  )
}

/** "5m" / "2h" / "12d" / "3mo" — compact relative time. */
function agoShort(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d`
  if (diff < 365 * 86_400_000) return `${Math.floor(diff / (30 * 86_400_000))}mo`
  return `${Math.floor(diff / (365 * 86_400_000))}y`
}

/* ───────── hydrated post card (rich render) ───────── */

function HydratedPostCard({
  post,
  fallbackText,
  fallbackUri,
  fallbackCid,
  onAct,
  verb,
}: {
  post?: HydratedPost
  fallbackText: string
  fallbackUri: string
  fallbackCid: string | null
  verb?: 'liked' | 'reposted'
  onAct: (p: {
    kind: 'like' | 'repost' | 'follow' | 'reply'
    subject: string
    subjectCid?: string
    parentText?: string
    authorHandle?: string
    replyRootUri?: string
  }) => void
}) {
  // FULL optional-chaining on every nested access — a malformed
  // hydrated post (missing `record`, missing `embed`, etc) shouldn't
  // throw. Earlier `post?.record.text` style had a non-optional
  // `.text` access that crashed when `post.record` was undefined,
  // taking down the whole render tree.
  const text = post?.record?.text ?? fallbackText
  const uri = post?.uri ?? fallbackUri
  const cid = post?.cid ?? fallbackCid ?? undefined
  const author = post?.author
  const replyRoot =
    (post?.record?.reply?.root?.uri as string | undefined) ?? uri
  const embed = post?.embed as PostEmbedView | undefined
  return (
    <article className="glass p-3 text-sm">
      {verb ? (
        <div className="mb-1 text-[10px] uppercase tracking-widest text-ink-400">
          {verb}
        </div>
      ) : null}
      {author ? (
        <header className="mb-1 flex items-center gap-2 text-xs">
          {author.avatar ? (
            <img
              src={author.avatar}
              alt=""
              className="h-6 w-6 rounded-md object-cover"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="font-semibold text-white">
            {author.displayName ?? '@' + author.handle}
          </span>
          <span className="text-ink-400">@{author.handle}</span>
          {post?.indexedAt ? (
            <RelativeTime
              iso={post.indexedAt}
              className="ml-auto text-[10px] text-ink-500"
            />
          ) : null}
        </header>
      ) : null}
      <PostBodyOpener uri={uri} handle={author?.handle}>
        <p className="whitespace-pre-wrap text-ink-100">{text}</p>
        <PostMedia embed={embed} />
      </PostBodyOpener>
      <footer className="mt-2 flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          className="glass-button"
          onClick={() => onAct({ kind: 'like', subject: uri, subjectCid: cid })}
        >
          ♡ {post?.likeCount ?? 0}
        </button>
        <button
          type="button"
          className="glass-button"
          onClick={() => onAct({ kind: 'repost', subject: uri, subjectCid: cid })}
        >
          ↻ {post?.repostCount ?? 0}
        </button>
        <button
          type="button"
          className="glass-button"
          onClick={() =>
            onAct({
              kind: 'reply',
              subject: uri,
              subjectCid: cid,
              parentText: text,
              authorHandle: author?.handle,
              replyRootUri: replyRoot,
            })
          }
        >
          💬 {post?.replyCount ?? 0}
        </button>
        {!post ? (
          <span className="ml-auto text-[10px] text-ink-500">hydrating…</span>
        ) : null}
      </footer>
    </article>
  )
}

/**
 * Wraps the post body so a click opens the thread view. Action buttons
 * remain interactive because they're rendered as siblings, not children.
 */
function PostBodyOpener({
  uri,
  handle,
  children,
}: {
  uri: string
  handle?: string
  children: React.ReactNode
}) {
  const navigate = useNavigate()
  const at = (() => {
    const m = uri.match(/^at:\/\/[^/]+\/[^/]+\/([^/]+)$/)
    return m ? m[1] : ''
  })()
  if (!at || !handle) {
    return <div>{children}</div>
  }
  return (
    <button
      type="button"
      onClick={() => navigate(`/post/${encodeURIComponent(handle)}/${at}`)}
      className="block w-full cursor-pointer text-left"
      title="open thread"
    >
      {children}
    </button>
  )
}

/* ───────── gallery (cache-first; reads db.records → hydratePostUris) ───────── */

const SOURCE_PILLS: { key: GallerySource; label: string; nsid: string }[] = [
  { key: 'posts', label: 'posts', nsid: 'app.bsky.feed.post' },
  { key: 'replies', label: 'replies', nsid: 'app.bsky.feed.post' },
  { key: 'reposts', label: 'reposts', nsid: 'app.bsky.feed.repost' },
  { key: 'likes', label: 'likes', nsid: 'app.bsky.feed.like' },
]

/**
 * How many cached records each gallery loader call consumes per page.
 * hydratePostUris() internally batches at 25/AppView call so we send
 * 4 batched calls per gallery page; that's a sane sweet spot between
 * latency-per-page and total-pages-to-walk-the-cache.
 */
const GALLERY_PAGE_SIZE = 100

/**
 * Per-source ceiling for hydrated posts kept in React state. The
 * records cache in IndexedDB is COMPLETE — this is purely a
 * runaway-state guard so the gallery component doesn't push 250MB+
 * of objects into a single useMemo on a 200k-like profile.
 *
 * 100_000 is high enough that nobody bumps into it on a normal
 * cache; the progressive render-cap (renderCap grows as you scroll)
 * still keeps the actual DOM tile count tiny, so memory stays
 * bounded.
 */
const MAX_POSTS_PER_SOURCE = 100_000

const ADULT_LABELS = new Set([
  'porn',
  'sexual',
  'nudity',
  'sexual-figurative',
  'graphic-media',
  'adult',
  'nsfw',
])

interface Tile {
  postUri: string
  src: string
  /** Full-size image — animated GIFs play here while `src` is static. */
  fullsize?: string
  /** Video HLS playlist URL — when set, the tile autoplays it inline. */
  playlistUrl?: string
  alt?: string
  isVideo: boolean
  /** Text-only tile (post had no media). Rendered as a readable text
   *  card in the grid + lightbox so text posts still show in the
   *  gallery instead of vanishing. */
  isText?: boolean
  /** Post body text — populated for text tiles. */
  text?: string
  source: GallerySource
  isAdult: boolean
  authorHandle?: string
  /** ISO of the most-relevant timestamp:
   *   posts / replies / reposts → post.indexedAt
   *   likes → the user's like.createdAt (when THEY liked it)
   * The lightbox + tile pills count up off this value live. */
  whenIso?: string
}

function extractTiles(
  post: HydratedPost,
  source: GallerySource,
  whenIsoOverride?: string,
): Tile[] {
  try {
    return extractTilesInner(post, source, whenIsoOverride)
  } catch (err) {
    // Bad embed shape, missing field, weird AppView payload — skip
    // this post rather than crashing the whole gallery render.
    // eslint-disable-next-line no-console
    console.warn('[gallery] extractTiles threw, skipping post', post?.uri, err)
    return []
  }
}

function extractTilesInner(
  post: HydratedPost,
  source: GallerySource,
  whenIsoOverride?: string,
): Tile[] {
  const e = post.embed as PostEmbedView | undefined
  const labels = collectLabels(post)
  const isAdult = labels.some((l) => ADULT_LABELS.has(l))
  const whenIso = whenIsoOverride ?? post.indexedAt
  const out: Tile[] = []
  if (e) {
    const imgs = Array.isArray(e.images)
      ? e.images
      : Array.isArray(e.media?.images)
        ? (e.media as PostEmbedView).images ?? []
        : []
    for (const img of imgs) {
      const src = img.thumb ?? img.fullsize
      if (src)
        out.push({
          postUri: post.uri ?? '',
          src,
          fullsize: img.fullsize,
          alt: img.alt,
          isVideo: false,
          source,
          isAdult,
          authorHandle: post.author?.handle,
          whenIso,
        })
    }
    const v = e.thumbnail && e.playlist
      ? { thumb: e.thumbnail, playlist: e.playlist, alt: e.alt }
      : e.media?.thumbnail && e.media?.playlist
        ? { thumb: e.media.thumbnail, playlist: e.media.playlist, alt: e.media.alt }
        : null
    if (v?.thumb) {
      out.push({
        postUri: post.uri,
        src: v.thumb,
        playlistUrl: v.playlist,
        alt: v.alt,
        isVideo: true,
        source,
        isAdult,
        authorHandle: post.author?.handle,
        whenIso,
      })
    }
  }
  // No media on this post → emit a single text tile so text-only posts
  // still appear in the gallery (the feed gallery does the same) rather
  // than silently disappearing now that the post tabs are gallery-only.
  if (out.length === 0) {
    const text = (post.record?.text ?? '').trim()
    if (text) {
      out.push({
        postUri: post.uri ?? '',
        src: '',
        isVideo: false,
        isText: true,
        text,
        source,
        isAdult,
        authorHandle: post.author?.handle,
        whenIso,
      })
    }
  }
  return out
}

function collectLabels(p: HydratedPost): string[] {
  const out = new Set<string>()
  for (const l of p?.labels ?? []) if (l?.val) out.add(l.val)
  for (const l of p?.author?.labels ?? []) if (l?.val) out.add(l.val)
  for (const l of p?.record?.labels?.values ?? []) if (l?.val) out.add(l.val)
  return Array.from(out)
}

export interface GalleryBuffer {
  posts: Record<GallerySource, HydratedPost[]>
  cursors: Record<GallerySource, string | null>
  done: Record<GallerySource, boolean>
  likeWhen: Record<string, string>
  /** How far the user had scrolled (rendered tile cap). Restored so
   *  switching between profile tabs preserves visible-grid depth. */
  renderCap: number
}

export function Gallery({
  targetHandle,
  targetDid,
  accountId,
  knownPostsTotal,
  fullPullRunning,
  sharedBufferRef,
  forcedSource,
  controlsInPanel,
}: {
  targetHandle: string
  targetDid: string
  accountId: string
  knownPostsTotal: number | null
  fullPullRunning: boolean
  /** Per-handle buffer Map kept by the parent so Gallery can remount
   *  cleanly per handle (key=) without losing prior browse state. */
  sharedBufferRef: React.MutableRefObject<Map<string, GalleryBuffer>>
  /** When set, the gallery shows ONLY this source and hides the source-
   *  pill switcher — the profile tab IS the source selector. Lets the
   *  posts / replies / reposts / likes tabs render as galleries instead
   *  of list views. Left undefined on the standalone `gallery` tab,
   *  which keeps the multi-source pills. */
  forcedSource?: GallerySource
  /** When true, the source + sensitivity controls live in the right panel
   *  (ProfileRecordList) instead of this top ribbon — set by the my-profile
   *  tab. The standalone /profile/<handle> page leaves this off and keeps
   *  the ribbon controls. */
  controlsInPanel?: boolean
}) {
  // Persisted prefs — survive profile switches AND reloads.
  const enabledArr = useGalleryPrefs((s) => s.enabledSources)
  const sensitivity = useGalleryPrefs((s) => s.sensitivity)
  const togglePrefSource = useGalleryPrefs((s) => s.toggleSource)
  const setSensitivity = useGalleryPrefs((s) => s.setSensitivity)
  const overlapWindowMs = useGalleryPrefs((s) => s.overlapWindowMs)
  const blurAdult = useUI((s) => s.blurAdult)
  const toggleBlurAdult = useUI((s) => s.toggleBlurAdult)
  const ribbonCollapsed = useUI((s) => s.contentCollapsed)
  // A forced source pins the enabled set to exactly that one source and
  // ignores the persisted multi-select; otherwise honour the store.
  const enabled = useMemo(
    () =>
      forcedSource
        ? new Set<GallerySource>([forcedSource])
        : new Set<GallerySource>(enabledArr),
    [forcedSource, enabledArr],
  )

  // Per-source state. Each source has its own cursor and a separate batch
  // of hydrated posts. Tiles are derived live so toggling a source on/off
  // is instant.
  const [busy, setBusy] = useState<Record<GallerySource, boolean>>({
    posts: false,
    reposts: false,
    replies: false,
    likes: false,
  })
  const [cursors, setCursors] = useState<Record<GallerySource, string | null>>({
    posts: null,
    reposts: null,
    replies: null,
    likes: null,
  })
  // Total cached records per source — read from the `records` Dexie
  // table on mount + after pulls so the source-pill can show "X / Y"
  // (live React state count vs full cache count). Lets the operator
  // tell whether the cap is in the way.
  const [cachedTotals, setCachedTotals] = useState<Record<GallerySource, number>>({
    posts: 0,
    reposts: 0,
    replies: 0,
    likes: 0,
  })
  const [done, setDone] = useState<Record<GallerySource, boolean>>({
    posts: false,
    reposts: false,
    replies: false,
    likes: false,
  })
  const [posts, setPosts] = useState<Record<GallerySource, HydratedPost[]>>({
    posts: [],
    reposts: [],
    replies: [],
    likes: [],
  })
  /** Per-likes-source override of whenIso → the like record's createdAt,
   *  i.e. when the active account liked the post. Falls back to
   *  post.indexedAt when missing. */
  const [likeWhen, setLikeWhen] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  // Hard cap on rendered tiles. The merged buffer can hold tens of
  // thousands; rendering all as DOM nodes at once kills the tab. The
  // bottom sentinel grows this by RENDER_STEP each time it intersects.
  const RENDER_STEP = 200
  const [renderCap, setRenderCap] = useState(RENDER_STEP)
  // Live tick for the "ago" pills on the grid. 30s is granular enough for
  // grid display; the lightbox bumps to 1s for the visible count-up.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const [loadAll, setLoadAll] = useState<{
    running: boolean
    pages: number
    msTotal: number
    likesTotal: number
  } | null>(null)
  const cancelRef = useRef(false)
  const doneRef = useRef(done)
  const busyRef = useRef(busy)
  const enabledRef = useRef(enabled)
  const postsRef = useRef(posts)
  const cursorsRef = useRef(cursors)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const fullPullRunningRef = useRef(fullPullRunning)
  fullPullRunningRef.current = fullPullRunning
  // Read by the IntersectionObserver closure to decide "grow cap" vs
  // "fetch more pages". Both are forward refs to avoid the
  // declaration-order error of pulling tiles.length / renderCap into
  // the observer effect's dep array.
  const tilesLenRef = useRef(0)
  const renderCapRef = useRef(0)
  doneRef.current = done
  busyRef.current = busy
  enabledRef.current = enabled
  postsRef.current = posts
  cursorsRef.current = cursors
  // Closure-safe alias for the unmount save hook below — `likeWhen` is
  // a normal state, so without a ref the cleanup captures the
  // mount-time (empty) value and the persisted buffer would never
  // include the current likeWhen entries.
  const likeWhenRef = useRef(likeWhen)
  likeWhenRef.current = likeWhen
  // Flips true after the first commit. The toggle-on / fullPull-done
  // effects only fire fetches when user interactions change those
  // deps — without this gate they'd also fire on mount, before the
  // buffer-restore setState has committed, and overwrite the
  // restored state with fresh page-1 fetches.
  const mountedRef = useRef(false)
  const handleLc = targetHandle.toLowerCase()
  // Buffer slot key — namespaced by the forced source so the per-source
  // tabs (posts/replies/reposts/likes) don't clobber each other's browse
  // state, and don't collide with the multi-source `gallery` tab. DB
  // reads still use the bare handle; only the in-memory buffer is keyed
  // by this.
  const bufferKey = forcedSource ? `${handleLc}:${forcedSource}` : handleLc

  /**
   * Cache-first author-feed-style loader. Reads cached records from
   * IndexedDB (autoSync already populates these) instead of re-pulling
   * `getAuthorFeed`. URIs are then hydrated through the existing
   * hydratePostUris helper, which checks db.posts cache first and only
   * touches AppView for misses. Result: switching back to a profile
   * you've already viewed renders instantly with zero network.
   */
  async function loadAuthorPage(source: GallerySource, reset: boolean) {
    if (source === 'likes') return
    setBusy((b) => ({ ...b, [source]: true }))
    setErr(null)
    try {
      const isReposts = source === 'reposts'
      const collection = isReposts ? COLLECTIONS.reposts : COLLECTIONS.posts
      const cached = await listAllCached(handleLc, collection)
      // Source-specific filtering on the cached records.
      const filteredRecords = isReposts
        ? cached
        : source === 'replies'
          ? cached.filter((r) => !!(r.value as { reply?: unknown }).reply)
          : cached.filter((r) => !(r.value as { reply?: unknown }).reply)

      // Page 25 records at a time. Cursor for cached sources is just an
      // offset into the filtered array — read via the ref so the
      // load-all loop sees a fresh running offset.
      // Cursor MUST be records-walked, not hydrated-posts-count.
      // hydratePostUris drops deleted/private subjects, so posts.length
      // lags records-walked. Reading the cursor as a separate offset
      // (cursorsRef.current[source]) keeps walking forward.
      const start = reset ? 0 : Number(cursorsRef.current[source] ?? '0')
      const slice = filteredRecords.slice(start, start + GALLERY_PAGE_SIZE)
      if (slice.length === 0) {
        if (reset) {
          setPosts((prev) => ({ ...prev, [source]: [] }))
        }
        setDone((prev) => ({ ...prev, [source]: true }))
        return
      }

      // For reposts the URI we want to hydrate is the original post's
      // URI from the repost record's subject. For posts/replies it's
      // just the cached record's own URI.
      const uris: string[] = []
      const whenByUri: Record<string, string> = {}
      for (const r of slice) {
        if (isReposts) {
          const sub = (r.value as { subject?: { uri?: string } }).subject?.uri
          const createdAt = (r.value as { createdAt?: string }).createdAt
          if (!sub) continue
          uris.push(sub)
          if (typeof createdAt === 'string') whenByUri[sub] = createdAt
        } else {
          uris.push(r.uri)
        }
      }
      const map = await hydratePostUris(uris)
      const newPosts: HydratedPost[] = []
      for (const u of uris) {
        const p = map.get(u)
        if (p && typeof p.uri === 'string') newPosts.push(p)
      }
      // Precompute the merged length so setDone can check the cap
      // without reaching back into the done-state record.
      const priorLen = reset ? 0 : postsRef.current[source].length
      const willHaveLen = Math.min(priorLen + newPosts.length, MAX_POSTS_PER_SOURCE)

      setPosts((prev) => {
        const merged = reset ? newPosts : [...prev[source], ...newPosts]
        return {
          ...prev,
          [source]:
            merged.length > MAX_POSTS_PER_SOURCE
              ? merged.slice(0, MAX_POSTS_PER_SOURCE)
              : merged,
        }
      })
      if (Object.keys(whenByUri).length > 0) {
        setLikeWhen((prev) => (reset ? whenByUri : { ...prev, ...whenByUri }))
      }
      setCursors((prev) => ({ ...prev, [source]: String(start + slice.length) }))
      setDone((prev) => ({
        ...prev,
        [source]:
          start + slice.length >= filteredRecords.length ||
          willHaveLen >= MAX_POSTS_PER_SOURCE,
      }))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy((b) => ({ ...b, [source]: false }))
    }
  }

  async function loadLikesPage(reset: boolean) {
    setBusy((b) => ({ ...b, likes: true }))
    setErr(null)
    try {
      const cached = await listAllCached(handleLc, COLLECTIONS.likes)
      // Cursor for likes is just an offset into the cached array. Read
      // via the ref so the load-all loop sees the running offset (the
      // closure-captured posts.likes.length is stale across re-renders).
      const start = reset ? 0 : Number(cursorsRef.current.likes ?? '0')
      const slice = cached.slice(start, start + GALLERY_PAGE_SIZE)
      if (slice.length === 0) {
        setDone((prev) => ({ ...prev, likes: true }))
        return
      }
      const uris: string[] = []
      const whenByUri: Record<string, string> = {}
      for (const r of slice) {
        const subjUri = (r.value as { subject?: { uri?: string } }).subject?.uri
        const createdAt = (r.value as { createdAt?: string }).createdAt
        if (!subjUri) continue
        uris.push(subjUri)
        if (typeof createdAt === 'string') whenByUri[subjUri] = createdAt
      }
      const map = await hydratePostUris(uris)
      const newPosts: HydratedPost[] = []
      for (const u of uris) {
        const p = map.get(u)
        if (p && typeof p.uri === 'string') newPosts.push(p)
      }
      setPosts((prev) => {
        const merged = reset ? newPosts : [...prev.likes, ...newPosts]
        return {
          ...prev,
          likes:
            merged.length > MAX_POSTS_PER_SOURCE
              ? merged.slice(0, MAX_POSTS_PER_SOURCE)
              : merged,
        }
      })
      setLikeWhen((prev) => (reset ? whenByUri : { ...prev, ...whenByUri }))
      setCursors((prev) => ({ ...prev, likes: String(start + slice.length) }))
      const willLikesLen = Math.min(
        (reset ? 0 : postsRef.current.likes.length) + newPosts.length,
        MAX_POSTS_PER_SOURCE,
      )
      setDone((prev) => ({
        ...prev,
        likes:
          start + slice.length >= cached.length ||
          willLikesLen >= MAX_POSTS_PER_SOURCE,
      }))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy((b) => ({ ...b, likes: false }))
    }
  }

  /**
   * Cold-mount bulk hydrator. For each enabled source, walk every
   * cached record in db.records and bulk-get the matching hydrated
   * AppView post from db.posts. Zero network when the post cache is
   * hot — a refresh shouldn't snap the gallery back to a single
   * page.
   *
   * CAP: at most BULK_LOAD_CAP hydrated posts per source. Larger
   * caches blow up React state + the tile useMemo (a 50k-repost
   * profile produced ~250MB of state and crashed the tab). The
   * cursor is set to the cap so auto-pagination naturally picks up
   * the rest as the user scrolls; nothing is lost.
   *
   * The bulkGet itself is chunked (BULKGET_CHUNK=500) so peak IDB
   * read pressure stays bounded even when uris.length is large.
   */
  async function bulkLoadFromCache() {
    // 10k for the initial bulk so meaningfully-sized caches paint a
    // useful first page; the rest of the records load progressively
    // through the cursor as the user scrolls, up to
    // MAX_POSTS_PER_SOURCE in React state.
    const BULK_LOAD_CAP = 10_000
    const BULKGET_CHUNK = 500
    for (const source of enabledRef.current) {
      try {
        setBusy((b) => ({ ...b, [source]: true }))
        const collection =
          source === 'reposts'
            ? COLLECTIONS.reposts
            : source === 'likes'
              ? COLLECTIONS.likes
              : COLLECTIONS.posts
        const cached = await listAllCached(handleLc, collection)
        const filtered =
          source === 'replies'
            ? cached.filter((r) => !!(r.value as { reply?: unknown }).reply)
            : source === 'posts'
              ? cached.filter((r) => !(r.value as { reply?: unknown }).reply)
              : cached
        // Bound the working slice immediately so we don't hold
        // pointers into a 50k array longer than necessary.
        const capped = filtered.slice(0, BULK_LOAD_CAP)
        const uris: string[] = []
        const whenByUri: Record<string, string> = {}
        for (const r of capped) {
          if (source === 'reposts' || source === 'likes') {
            const sub = (r.value as { subject?: { uri?: string } }).subject?.uri
            const createdAt = (r.value as { createdAt?: string }).createdAt
            if (!sub) continue
            uris.push(sub)
            if (typeof createdAt === 'string') whenByUri[sub] = createdAt
          } else {
            uris.push(r.uri)
          }
        }
        if (uris.length === 0) {
          setPosts((prev) => ({ ...prev, [source]: [] }))
          setCursors((prev) => ({ ...prev, [source]: '0' }))
          setDone((prev) => ({ ...prev, [source]: true }))
          continue
        }
        // Chunked bulkGet — peak memory bounded to BULKGET_CHUNK rows.
        const newPosts: HydratedPost[] = []
        for (let i = 0; i < uris.length; i += BULKGET_CHUNK) {
          const chunk = uris.slice(i, i + BULKGET_CHUNK)
          const got = await bulkGetCachedPosts(chunk)
          for (const cp of got) {
            if (!cp?.value) continue
            const hp = cp.value as unknown as HydratedPost
            // Defensive — drop malformed cache entries that lack the
            // shape the renderer expects. Stops a single bad row from
            // killing the whole gallery render.
            if (!hp || typeof hp.uri !== 'string') continue
            newPosts.push(hp)
          }
        }
        setPosts((prev) => ({ ...prev, [source]: newPosts }))
        // Cursor = how many records we WALKED (capped). Auto-
        // pagination picks up from here as the user scrolls.
        setCursors((prev) => ({ ...prev, [source]: String(capped.length) }))
        // Only mark done if we actually consumed every cached row.
        setDone((prev) => ({
          ...prev,
          [source]: capped.length >= filtered.length,
        }))
        if (Object.keys(whenByUri).length > 0) {
          setLikeWhen((prev) => ({ ...prev, ...whenByUri }))
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy((b) => ({ ...b, [source]: false }))
      }
    }
  }

  // Hydrate from the per-handle buffer (carried by Profile across
  // remounts). On mount, restore prior state if any; on unmount, save
  // the current state back — INCLUDING renderCap so the visible-grid
  // depth survives the round-trip. Single cleanup path so no codepath
  // can use a stale closure value.
  useEffect(() => {
    const buf = sharedBufferRef.current.get(bufferKey)
    if (buf) {
      setPosts(buf.posts)
      setCursors(buf.cursors)
      setDone(buf.done)
      setLikeWhen(buf.likeWhen)
      setRenderCap(buf.renderCap)
    }
    return () => {
      sharedBufferRef.current.set(bufferKey, {
        posts: postsRef.current,
        cursors: cursorsRef.current,
        done: doneRef.current,
        likeWhen: likeWhenRef.current,
        renderCap: renderCapRef.current,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Cold mount (no in-memory buffer): bulk-load EVERYTHING from
  // IndexedDB in one pass instead of fetching just page 1. The
  // records cache + db.posts cache survive a refresh, so we can
  // rehydrate the whole gallery without a single network call when
  // the post-cache is hot. Skipped while full-cache is writing so we
  // don't compete for IDB.
  useEffect(() => {
    if (sharedBufferRef.current.has(bufferKey)) return
    if (fullPullRunningRef.current) return
    queueMicrotask(() => {
      void bulkLoadFromCache()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Live count of every cached record per source — refreshed on
  // mount, on handle change, and after any of the loaders finishes.
  // Used by the source pill to show "live / cached".
  useEffect(() => {
    let cancelled = false
    async function refresh() {
      const [postsN, repostsN, repliesN, likesN] = await Promise.all([
        countCached(handleLc, COLLECTIONS.posts),
        countCached(handleLc, COLLECTIONS.reposts),
        countCached(handleLc, COLLECTIONS.posts), // replies live in app.bsky.feed.post; same collection
        countCached(handleLc, COLLECTIONS.likes),
      ])
      if (!cancelled) {
        setCachedTotals({
          posts: postsN,
          reposts: repostsN,
          replies: repliesN, // approximation — same collection as posts, can't cheaply separate
          likes: likesN,
        })
      }
    }
    void refresh()
    return () => {
      cancelled = true
    }
    // The busy map flipping back to false signals a load just
    // completed, so totals may have grown.
  }, [handleLc, busy.posts, busy.reposts, busy.replies, busy.likes])

  // Toggling a source on AFTER the initial load: kick its page-1 too —
  // unless full-cache is running, in which case wait it out. Skips
  // mount-time so it doesn't race the buffer-restore.
  useEffect(() => {
    if (!mountedRef.current) return
    if (fullPullRunningRef.current) return
    for (const s of enabled) {
      if (
        postsRef.current[s].length === 0 &&
        !busyRef.current[s] &&
        !doneRef.current[s]
      ) {
        if (s === 'likes') void loadLikesPage(true)
        else void loadAuthorPage(s, true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  // When full-cache finishes, refresh page-1 for any source that's
  // still empty so the gallery picks up everything that just landed.
  // Same mount gate.
  useEffect(() => {
    if (!mountedRef.current) return
    if (fullPullRunning) return
    for (const s of enabled) {
      if (
        postsRef.current[s].length === 0 &&
        !busyRef.current[s] &&
        !doneRef.current[s]
      ) {
        if (s === 'likes') void loadLikesPage(true)
        else void loadAuthorPage(s, true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullPullRunning])

  // Window listeners that flush the buffer on tab-hide / page-hide
  // (mobile background, browser closing, hard nav). Belt-and-braces
  // alongside the per-render save and the unmount cleanup.
  useEffect(() => {
    const flush = () => {
      sharedBufferRef.current.set(bufferKey, {
        posts: postsRef.current,
        cursors: cursorsRef.current,
        done: doneRef.current,
        likeWhen: likeWhenRef.current,
        renderCap: renderCapRef.current,
      })
    }
    window.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', flush)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Mount-flag flip + auto-resume. Last [] effect so it runs AFTER
  // the buffer-restore commit. If the restored buffer still has work
  // to do (any enabled source not done), kick a single
  // loadNextPageAllSources so loading continues without waiting for
  // the sentinel to scroll into view. Mid-processing switches now
  // resume seamlessly.
  useEffect(() => {
    mountedRef.current = true
    // Defer one tick so the restore setState commits first.
    queueMicrotask(() => {
      if (fullPullRunningRef.current) return
      const hadBuffer = sharedBufferRef.current.has(bufferKey)
      if (!hadBuffer) return
      const stillMore = Array.from(enabledRef.current).some(
        (s) => !doneRef.current[s] && !busyRef.current[s],
      )
      if (stillMore) loadNextPageAllSources()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toggle(source: GallerySource) {
    togglePrefSource(source)
  }

  // ───── load-all orchestrator ─────
  // Pages every enabled source to completion, measures rolling ms/page,
  // exposes ETA via setLoadAll. Cancels on user click. Uses refs so the
  // loop sees fresh done / busy / enabled / posts / cursors after each
  // await — without that, closure capture pins page 0 forever and the
  // loop spins without making progress.
  const SAFETY_CAP = 2000
  async function startLoadAll() {
    cancelRef.current = false
    const cached = await listCached(handleLc, COLLECTIONS.likes, 0, 5000)
    setLoadAll({
      running: true,
      pages: 0,
      msTotal: 0,
      likesTotal: cached.length,
    })
    let pages = 0
    let msTotal = 0
    let stalls = 0
    let lastTotalProcessed = totalProcessedFromRef()
    while (true) {
      if (cancelRef.current) break
      if (pages >= SAFETY_CAP) {
        setErr('safety cap reached (2000 pages) — stopping')
        break
      }
      const next = Array.from(enabledRef.current).find(
        (s) => !doneRef.current[s] && !busyRef.current[s],
      )
      if (!next) break
      const t0 = performance.now()
      if (next === 'likes') await loadLikesPage(false)
      else await loadAuthorPage(next, false)
      const dt = performance.now() - t0
      pages += 1
      msTotal += dt

      // Stall guard: if 5 consecutive pages produced zero new posts AND
      // nothing flipped to done, something is wrong. Bail loudly.
      const nowProcessed = totalProcessedFromRef()
      if (nowProcessed === lastTotalProcessed) stalls += 1
      else stalls = 0
      lastTotalProcessed = nowProcessed
      if (stalls >= 5) {
        setErr(
          'load-all stalled — 5 pages produced no new posts. Bug? Stop and try again.',
        )
        break
      }

      setLoadAll((prev) => (prev ? { ...prev, pages, msTotal } : prev))
      await new Promise((r) => setTimeout(r, 50))
    }
    setLoadAll((prev) => (prev ? { ...prev, running: false } : prev))
  }

  function totalProcessedFromRef(): number {
    let n = 0
    for (const arr of Object.values(postsRef.current)) n += arr.length
    return n
  }

  /** Fire one more page across every enabled source that's not busy /
   *  done. Used by the IntersectionObserver auto-paginator and the
   *  manual ⤓ next-page button. */
  function loadNextPageAllSources() {
    for (const s of enabledRef.current) {
      if (doneRef.current[s] || busyRef.current[s]) continue
      if (s === 'likes') void loadLikesPage(false)
      else void loadAuthorPage(s, false)
    }
  }

  // IntersectionObserver: when the bottom-of-grid sentinel scrolls into
  // view: 1) bump the render cap so more cached tiles enter the DOM,
  // 2) fire the next page (only when we're already at the cap, so we
  // don't waste a network call before exhausting what we already have
  // in the buffer). Skips entirely while load-all or full-cache is
  // pumping records — both compete with the gallery for IndexedDB
  // writes and would thrash the React tree.
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return
        if (loadAll?.running) return
        if (fullPullRunningRef.current) return
        // Render cap grows first; we fetch more pages only when we've
        // already shown everything in the merged buffer.
        const total = tilesLenRef.current
        const cap = renderCapRef.current
        if (cap < total) {
          setRenderCap((c) => Math.min(c + RENDER_STEP, total + RENDER_STEP))
        } else {
          loadNextPageAllSources()
        }
      },
      { rootMargin: '600px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAll?.running])

  function cancelLoadAll() {
    cancelRef.current = true
  }

  // Aggregate tiles across enabled sources, dedupe by (postUri, src).
  // Build the full deduped + sorted tile list FIRST (no sensitivity
  // filter), then derive the filtered view + counts from it. This way
  // we can show "total · safe · 18+" regardless of which sensitivity
  // pill is active.
  const allTiles = useMemo(() => {
    try {
      const seen = new Set<string>()
      const out: Tile[] = []
      for (const s of enabled) {
        const arr = posts[s]
        if (!arr) continue
        for (const p of arr) {
          if (!p) continue
          // reposts + likes both want the action's createdAt, not the
          // original post's indexedAt. Reuses the same per-uri override
          // map (likeWhen) for simplicity — collisions with the posts
          // source are fine because posts uses the embedded indexedAt
          // directly and ignores the override.
          const override =
            s === 'likes' || s === 'reposts' ? likeWhen[p.uri] : undefined
          for (const t of extractTiles(p, s, override)) {
            const key = `${t.postUri}|${t.src}`
            if (seen.has(key)) continue
            seen.add(key)
            out.push(t)
          }
        }
      }
      out.sort((a, b) => {
        const at = a.whenIso ? Date.parse(a.whenIso) : 0
        const bt = b.whenIso ? Date.parse(b.whenIso) : 0
        return bt - at
      })
      return out
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[gallery] allTiles aggregator threw', err)
      return []
    }
  }, [enabled, posts, likeWhen])

  const tiles = useMemo(() => {
    if (sensitivity === 'all') return allTiles
    if (sensitivity === 'safe') return allTiles.filter((t) => !t.isAdult)
    return allTiles.filter((t) => t.isAdult)
  }, [allTiles, sensitivity])

  const counts = useMemo(() => {
    let safe = 0
    let adult = 0
    for (const t of allTiles) {
      if (t.isAdult) adult += 1
      else safe += 1
    }
    return { total: allTiles.length, safe, adult }
  }, [allTiles])

  // Overlap heat — index-aligned with `tiles` (already sorted newest-first by
  // whenIso). This is a single profile's gallery, so every tile is the SAME
  // person; heat only fires BETWEEN different accounts, so it stays cold here
  // (the ms clock still shows precise post times). Cross-account colouring is
  // the feed / activity gallery's job.
  const heat = useMemo(
    () =>
      computeOverlapHeat(
        tiles.map((t) => ({
          ms: t.whenIso ? Date.parse(t.whenIso) : 0,
          account: targetHandle,
        })),
        overlapWindowMs,
      ),
    [tiles, overlapWindowMs, targetHandle],
  )

  const anyBusy = Object.values(busy).some((b) => b)
  const anyMore = Array.from(enabled).some((s) => !done[s])

  // Sync forward refs so the IntersectionObserver effect (declared
  // earlier in the function) can read fresh values without forcing
  // tiles.length / renderCap into its dep array.
  tilesLenRef.current = tiles.length
  renderCapRef.current = renderCap

  // Belt-and-braces buffer save: once mountedRef has flipped (i.e.
  // restoration has finished and the user is interacting), write
  // the live state to the per-handle Map on EVERY render. The
  // unmount cleanup is supposed to do this on its own, but if it
  // ever fails (timing, error, mobile background-kill) we still
  // have the most recent snapshot. Gated on mountedRef so the
  // empty initial state of a remount doesn't clobber the buffer
  // BEFORE the mount effect restores from it.
  if (mountedRef.current) {
    sharedBufferRef.current.set(bufferKey, {
      posts,
      cursors,
      done,
      likeWhen,
      renderCap,
    })
  }

  // Reset the render cap when the merged tile list shifts shape so we
  // don't try to draw 10k DOM nodes after a filter flip. Skips on the
  // FIRST mount commit so a freshly-restored buffer keeps the depth
  // it had when we last unmounted (otherwise the user sees the cap
  // snap back to 200 the moment they switch profile tabs).
  useEffect(() => {
    if (!mountedRef.current) return
    setRenderCap(RENDER_STEP)
  }, [enabledArr.join(','), sensitivity, targetHandle])

  // Track the current lightbox tile by (postUri, src) so when the
  // filtered set shrinks/grows we can remap to the SAME tile if it
  // still exists, falling back to the closest neighbour by load order.
  const lightboxKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (lightboxIndex == null) {
      lightboxKeyRef.current = null
      return
    }
    const cur = tiles[lightboxIndex]
    if (cur) lightboxKeyRef.current = `${cur.postUri}|${cur.src}`
  }, [lightboxIndex, tiles])

  useEffect(() => {
    if (lightboxIndex == null) return
    const key = lightboxKeyRef.current
    if (!key) return
    if (tiles.length === 0) {
      setLightboxIndex(null)
      return
    }
    // Try to find the same tile.
    const found = tiles.findIndex((t) => `${t.postUri}|${t.src}` === key)
    if (found >= 0) {
      if (found !== lightboxIndex) setLightboxIndex(found)
      return
    }
    // Same tile got filtered out — clamp to the prior index, but no
    // further than the new length.
    setLightboxIndex(Math.min(lightboxIndex, tiles.length - 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles])

  // Estimate: target tile-bearing pages per source, then subtract pages
  // already done (posts.<src>.length / 50). Use known totals where the
  // lexicon hands them to us; fall back to "unknown" otherwise.
  function estimateRemainingPages(): number | null {
    if (!enabled.size) return null
    let pages = 0
    let allKnown = true
    for (const s of enabled) {
      const have = posts[s].length
      let target: number | null = null
      if (s === 'likes') {
        target = loadAll?.likesTotal ?? null
      } else if (knownPostsTotal != null) {
        // postsCount is the upper bound for posts/replies/reposts combined,
        // but we filter author-feed by reason on the client. Use it as a
        // generous upper bound per-source and accept some over-estimate.
        target = knownPostsTotal
      }
      if (target == null) {
        allKnown = false
        continue
      }
      if (done[s]) continue
      const remaining = Math.max(0, target - have)
      pages += Math.ceil(remaining / 50)
    }
    return allKnown ? pages : null
  }
  const remainingPages = estimateRemainingPages()
  const avgMs = loadAll && loadAll.pages > 0 ? loadAll.msTotal / loadAll.pages : 0
  const etaMs =
    loadAll?.running && remainingPages != null && avgMs > 0 ? remainingPages * avgMs : null

  return (
    <div>
      {!forcedSource && !ribbonCollapsed && !controlsInPanel ? (
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[10px] uppercase tracking-widest text-ink-400">
          source
        </span>
        {SOURCE_PILLS.map((p) => {
          const live = posts[p.key].length
          const total = cachedTotals[p.key]
          const capped = live >= MAX_POSTS_PER_SOURCE
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => toggle(p.key)}
              className={clsx(
                'glass-button text-xs',
                enabled.has(p.key) && 'border-[#41526e] text-white',
              )}
              title={
                total > 0
                  ? `${live.toLocaleString()} loaded · ${total.toLocaleString()} cached${
                      capped ? ' · render cap reached' : ''
                    }`
                  : `${live.toLocaleString()} loaded`
              }
            >
              {p.label}
              <span className="ml-1 text-[10px] text-ink-400">
                {live.toLocaleString()}
                {total > live ? (
                  <span className="text-ink-500">
                    {' / '}
                    {total.toLocaleString()}
                  </span>
                ) : null}
                {capped ? <span className="ml-1 text-amber-300">·cap</span> : null}
              </span>
            </button>
          )
        })}
      </div>
      ) : null}
      <div
        className={clsx(
          'mb-3 flex flex-wrap items-center gap-2 text-xs',
          ribbonCollapsed && 'hidden',
        )}
      >
        {!controlsInPanel ? (
          <span className="text-[10px] uppercase tracking-widest text-ink-400">
            filter
          </span>
        ) : null}
        {!controlsInPanel &&
          (
          [
            { key: 'all', label: 'all', count: counts.total, palette: 'neutral' },
            { key: 'safe', label: 'safe', count: counts.safe, palette: 'safe' },
            { key: 'adult', label: '18+', count: counts.adult, palette: 'adult' },
          ] as {
            key: Sensitivity
            label: string
            count: number
            palette: 'neutral' | 'safe' | 'adult'
          }[]
        ).map((s) => {
          const active = sensitivity === s.key
          const base =
            s.palette === 'safe'
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
              : s.palette === 'adult'
                ? 'border-rose-400/40 bg-rose-500/15 text-rose-100'
                : 'border-white/10 bg-white/5'
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setSensitivity(s.key)}
              className={clsx(
                'rounded-full border px-2.5 py-0.5 text-xs transition',
                base,
                active
                  ? 'ring-2 ring-[#41526e] text-white'
                  : 'opacity-80 hover:opacity-100',
              )}
              title={
                s.key === 'all'
                  ? 'show every tile'
                  : s.key === 'safe'
                    ? 'non-adult-labelled tiles only'
                    : 'tiles with porn / sexual / nudity / graphic-media / adult / nsfw labels'
              }
            >
              {s.label} <strong>{s.count.toLocaleString()}</strong>
            </button>
          )
        })}
        <span className="ml-2 text-[10px] text-ink-400">
          showing <strong className="text-white">{tiles.length.toLocaleString()}</strong>
        </span>
        <button
          type="button"
          onClick={toggleBlurAdult}
          className={clsx(
            'rounded-full border px-2 py-0.5 text-[11px] transition',
            blurAdult
              ? 'border-rose-400/40 bg-rose-500/15 text-rose-100'
              : 'border-white/10 bg-white/5 text-ink-300 hover:bg-white/10',
          )}
          title="when ON, adult-labelled tiles are blurred until clicked. default OFF."
        >
          {blurAdult ? '👁 blur 18+' : 'blur off'}
        </button>
        <button
          type="button"
          className="glass-button text-xs"
          disabled={anyBusy || !anyMore || loadAll?.running}
          onClick={loadNextPageAllSources}
          title="auto-load also kicks in as you scroll near the bottom"
        >
          {anyBusy && !loadAll?.running ? 'loading…' : anyMore ? '⤓ next' : 'end'}
        </button>
        {!loadAll?.running ? (
          <button
            type="button"
            className="glass-button text-xs font-bold"
            disabled={!anyMore}
            onClick={() => void startLoadAll()}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
              background: 'rgba(65,82,110,0.3)',
            }}
          >
            ⤓⤓ load ALL
          </button>
        ) : (
          <button
            type="button"
            className="glass-button text-xs"
            onClick={cancelLoadAll}
          >
            ✕ stop
          </button>
        )}
      </div>

      {loadAll ? (
        <div className="mb-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-baseline gap-3">
            <strong className="text-white">
              {loadAll.running ? '⤓⤓ loading all' : '✓ load-all done'}
            </strong>
            <span>
              {loadAll.pages.toLocaleString()} pages ·{' '}
              {avgMs > 0 ? `${(avgMs / 1000).toFixed(2)}s/page` : '—'}
            </span>
            {loadAll.running ? (
              <span className="text-ink-300">
                {remainingPages != null
                  ? `~${remainingPages.toLocaleString()} pages left`
                  : 'unknown total'}
              </span>
            ) : null}
            {etaMs != null ? (
              <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-amber-100">
                ETA {formatDuration(etaMs)}
              </span>
            ) : null}
            <span className="ml-auto text-ink-400">
              {tiles.length.toLocaleString()} tiles · {Object.values(posts)
                .reduce((s, a) => s + a.length, 0)
                .toLocaleString()}{' '}
              posts processed
              {(() => {
                const totalPosts = Object.values(posts).reduce(
                  (s, a) => s + a.length,
                  0,
                )
                if (loadAll.running && totalPosts > 0 && tiles.length === 0) {
                  return ' · all filtered out so far'
                }
                return null
              })()}
            </span>
          </div>
          {remainingPages != null && remainingPages > 0 ? (
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[#41526e] transition-[width] duration-300"
                style={{
                  width: `${Math.min(100, Math.max(0, (loadAll.pages / (loadAll.pages + remainingPages)) * 100))}%`,
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {err ? (
        <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-1 sm:grid-cols-4">
        {tiles.slice(0, renderCap).map((t, i) => {
          const h = heat[i]
          const pm = t.whenIso ? Date.parse(t.whenIso) : 0
          return (
          <button
            type="button"
            key={`${t.postUri}|${t.src}|${i}`}
            onClick={() => setLightboxIndex(i)}
            title={t.alt ?? 'open in lightbox'}
            className="relative aspect-square overflow-hidden rounded-md border bg-black/40"
            style={{
              borderColor: h?.hot
                ? (h.color ?? undefined)
                : 'rgba(255,255,255,0.07)',
            }}
          >
            {h?.hot ? (
              <span
                className="absolute inset-x-0 top-0 z-10 h-[3px]"
                style={{ background: h.color ?? undefined }}
              />
            ) : null}
            {t.isText ? (
              <div className="flex h-full w-full flex-col gap-1 px-2 pb-7 pt-7 text-left">
                <span className="text-[9px] uppercase tracking-wide text-ink-400">
                  ✎ @{t.authorHandle}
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
                className={clsx(
                  'h-full w-full',
                  blurAdult && sensitivity !== 'adult' && t.isAdult
                    ? 'blur-sm hover:blur-0'
                    : '',
                )}
              >
                <TilePreview
                  src={t.src}
                  fullsize={t.fullsize}
                  isVideo={t.isVideo}
                  playlistUrl={t.playlistUrl}
                />
              </div>
            )}
            <span className="absolute inset-x-0 top-1 mx-1 flex justify-between gap-1">
              <span className="rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                {t.source === 'likes' ? '♡' : t.source === 'reposts' ? '↻' : t.source[0]}
              </span>
              {t.isAdult ? (
                <span className="rounded-full bg-rose-500/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                  18+
                </span>
              ) : null}
            </span>
            <span className="absolute inset-x-0 bottom-1 flex items-center justify-between gap-1 px-1">
              {pm > 0 ? (
                <span
                  className="flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px]"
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
              ) : (
                <span />
              )}
              {t.isVideo ? (
                <span className="rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  ▶ video
                </span>
              ) : null}
            </span>
          </button>
          )
        })}
      </div>

      <div
        ref={sentinelRef}
        className="mt-4 flex items-center justify-center py-4 text-xs text-ink-400"
      >
        {fullPullRunning
          ? '⏸ paused — full-cache pull is running…'
          : anyBusy
            ? 'loading more…'
            : renderCap < tiles.length
              ? `scroll for more (showing ${renderCap.toLocaleString()} / ${tiles.length.toLocaleString()})`
              : anyMore
                ? 'scroll for more (auto)'
                : 'end of gallery'}
      </div>

      {lightboxIndex != null && tiles[lightboxIndex] ? (
        <ImageLightbox
          tiles={tiles}
          index={lightboxIndex}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          blurAdult={blurAdult && sensitivity !== 'adult'}
          counts={counts}
          sensitivity={sensitivity}
        />
      ) : null}
    </div>
  )
}

/* ───────── likers tab (who liked an account's posts) ───────── */

const LIKER_PILLS: { key: LikerSourceKind; label: string }[] = [
  { key: 'posts', label: 'posts' },
  { key: 'replies', label: 'replies' },
  { key: 'reposts', label: 'reposts' },
]

interface AggregatedLiker {
  did: string
  handle: string
  displayName?: string
  avatar?: string
  perSource: Record<LikerSourceKind, number>
  total: number
  latestLikedAt: string
}

function LikersView({ targetHandle }: { targetHandle: string }) {
  const handleLc = targetHandle.toLowerCase()
  const navigate = useNavigate()
  const [enabled, setEnabled] = useState<Set<LikerSourceKind>>(
    () => new Set(['posts'] as LikerSourceKind[]),
  )
  const [rows, setRows] = useState<LikerRecordRow[]>([])
  const [busy, setBusy] = useState(false)
  const [pull, setPull] = useState<{
    running: boolean
    progress: Record<string, LikersPullProgress>
    cancel: boolean
  } | null>(null)

  async function refresh() {
    const all = await listLikersForTarget(handleLc)
    setRows(all)
  }

  useEffect(() => {
    setBusy(true)
    void refresh().finally(() => setBusy(false))
  }, [handleLc])

  async function runPull() {
    setPull({ running: true, progress: {}, cancel: false })
    const ctrl = new AbortController()
    const cancelPoll = setInterval(() => {
      setPull((prev) => {
        if (prev?.cancel) ctrl.abort()
        return prev
      })
    }, 200)
    try {
      await pullLikersFor({
        targetHandle: handleLc,
        sources: Array.from(enabled),
        signal: ctrl.signal,
        onProgress: (p) => {
          setPull((prev) =>
            prev
              ? {
                  ...prev,
                  progress: { ...prev.progress, [p.source]: p },
                }
              : prev,
          )
        },
      })
    } finally {
      clearInterval(cancelPoll)
      await refresh()
      setPull((prev) => (prev ? { ...prev, running: false } : prev))
    }
  }

  function toggle(s: LikerSourceKind) {
    setEnabled((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      if (next.size === 0) next.add(s)
      return next
    })
  }

  // Aggregate rows → unique-actor cards filtered by enabled sources.
  const aggregated = useMemo<AggregatedLiker[]>(() => {
    const map = new Map<string, AggregatedLiker>()
    for (const r of rows) {
      if (!enabled.has(r.sourceKind)) continue
      const existing = map.get(r.likerDid)
      if (existing) {
        existing.perSource[r.sourceKind] = (existing.perSource[r.sourceKind] ?? 0) + 1
        existing.total += 1
        if (r.likedAt > existing.latestLikedAt) existing.latestLikedAt = r.likedAt
      } else {
        map.set(r.likerDid, {
          did: r.likerDid,
          handle: r.likerHandle,
          displayName: r.likerDisplayName,
          avatar: r.likerAvatar,
          perSource: { posts: 0, reposts: 0, replies: 0, [r.sourceKind]: 1 } as Record<
            LikerSourceKind,
            number
          >,
          total: 1,
          latestLikedAt: r.likedAt,
        })
      }
    }
    return Array.from(map.values())
  }, [rows, enabled])

  const likerItems = useMemo<UserGalleryItem[]>(
    () =>
      aggregated.map((a) => ({
        did: a.did,
        handle: a.handle,
        displayName: a.displayName,
        avatar: a.avatar,
        subtitle: '@' + a.handle,
        sortValue: a.total,
        lastActiveIso: a.latestLikedAt,
        chips: [
          `total ${a.total}`,
          ...(['posts', 'replies', 'reposts'] as LikerSourceKind[])
            .filter((s) => enabled.has(s) && a.perSource[s])
            .map((s) => `${s} ${a.perSource[s]}`),
        ],
      })),
    [aggregated, enabled],
  )

  const totalEvents = useMemo(
    () => rows.filter((r) => enabled.has(r.sourceKind)).length,
    [rows, enabled],
  )

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[10px] uppercase tracking-widest text-ink-400">
          source
        </span>
        {LIKER_PILLS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => toggle(p.key)}
            className={clsx(
              'glass-button text-xs',
              enabled.has(p.key) && 'border-[#41526e] text-white',
            )}
          >
            {p.label}
            <span className="ml-1 text-[10px] text-ink-400">
              {rows.filter((r) => r.sourceKind === p.key).length}
            </span>
          </button>
        ))}
        <span className="ml-2 text-[10px] text-ink-400">
          <strong className="text-white">{aggregated.length.toLocaleString()}</strong>{' '}
          unique likers · {totalEvents.toLocaleString()} like-events
        </span>
        <button
          type="button"
          className="glass-button text-xs font-bold ml-auto"
          disabled={pull?.running}
          onClick={() => void runPull()}
          style={{
            borderColor: '#fbbf24',
            color: '#fcd34d',
          }}
          title="walk app.bsky.feed.getLikes for every cached post in the enabled sources"
        >
          {pull?.running ? '🔍 pulling likers…' : '🔍 pull likers'}
        </button>
        {pull?.running ? (
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => setPull((prev) => (prev ? { ...prev, cancel: true } : prev))}
          >
            ✕ stop
          </button>
        ) : null}
      </div>
      {pull ? (
        <div className="glass mb-3 flex flex-wrap items-baseline gap-2 px-3 py-2 text-[11px]">
          <strong className="text-white">
            {pull.running ? '🔍 pulling likers' : '✓ likers pulled'}
          </strong>
          {Object.values(pull.progress).map((p) => (
            <span
              key={p.source}
              className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5"
            >
              {p.source}: {p.postsDone}/{p.postsTotal} posts · +{p.likersAdded} likers
            </span>
          ))}
        </div>
      ) : null}

      {busy && rows.length === 0 ? (
        <div className="text-xs text-ink-300">loading cached likers…</div>
      ) : null}

      <UserGallery
        items={likerItems}
        sorts={['value', 'recent', 'alpha']}
        defaultSort="value"
        emptyHint={
          <>
            nothing cached yet — hit 🔍 pull likers above. We'll walk{' '}
            <code className="font-mono">app.bsky.feed.getLikes</code> for every
            cached post in the enabled sources.
          </>
        }
      />
    </div>
  )
}
