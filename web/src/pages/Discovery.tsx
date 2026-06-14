import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, withFreshAccess } from '../api/client'
import { useAccounts } from '../store/accounts'
import { useTabs } from '../store/tabs'
import { PostOpenLink } from '../components/PostOpenLink'

interface ActorSuggestion {
  did: string
  handle: string
  displayName?: string
  avatar?: string
  description?: string
  /** AppView viewer state — `following` is the follow-record URI if the
   *  active account already follows this actor. */
  viewer?: { following?: string }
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

interface PopularPost {
  post: {
    uri: string
    cid: string
    author: { did: string; handle: string; displayName?: string; avatar?: string }
    record: { text?: string }
    indexedAt: string
    likeCount?: number
    repostCount?: number
  }
}

/**
 * Avatar that swaps to a gradient placeholder when the image fails to
 * load. Suggested-account / feed avatars frequently 404 (deleted CDN
 * blobs, deactivated accounts) and without this the browser paints an
 * ugly broken-image glyph — the "pfps don't load" complaint. `tone`
 * picks the placeholder gradient so accounts vs feeds read differently.
 */
function Avatar({
  src,
  size = 'h-11 w-11',
  rounded = 'rounded-lg',
  tone = 'account',
}: {
  src?: string
  size?: string
  rounded?: string
  tone?: 'account' | 'feed' | 'post'
}) {
  const [failed, setFailed] = useState(false)
  const gradient =
    tone === 'feed'
      ? 'from-emerald-500/40 to-sky-500/40'
      : tone === 'post'
        ? 'from-amber-500/40 to-rose-500/40'
        : 'from-sky-500/40 to-violet-500/40'
  if (!src || failed) {
    return (
      <div
        className={`${size} ${rounded} shrink-0 bg-gradient-to-br ${gradient}`}
        aria-hidden
      />
    )
  }
  return (
    <img
      src={src}
      alt=""
      className={`${size} ${rounded} shrink-0 object-cover`}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

export function Discovery() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  // Explicit discovery pick re-adds (and un-dismisses) a user.
  const openTab = useTabs((s) => s.open)
  const navigate = useNavigate()
  const [actors, setActors] = useState<ActorSuggestion[]>([])
  const [feeds, setFeeds] = useState<FeedView[]>([])
  const [popular, setPopular] = useState<PopularPost[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Follow-all state: dids we've followed this session + progress.
  const [followed, setFollowed] = useState<Set<string>>(new Set())
  const [following, setFollowing] = useState(false)
  const [followDone, setFollowDone] = useState(0)
  const [followErr, setFollowErr] = useState<string | null>(null)

  const isFollowing = (a: ActorSuggestion) =>
    !!a.viewer?.following || followed.has(a.did)

  async function followOne(a: ActorSuggestion): Promise<void> {
    if (!acc || isFollowing(a)) return
    await withFreshAccess(acc.id, () =>
      api.xrpc({
        accountId: acc.id,
        method: 'POST',
        path: 'com.atproto.repo.createRecord',
        body: {
          repo: acc.did,
          collection: 'app.bsky.graph.follow',
          record: {
            $type: 'app.bsky.graph.follow',
            subject: a.did,
            createdAt: new Date().toISOString(),
          },
        },
      }),
    )
    setFollowed((prev) => new Set(prev).add(a.did))
  }

  async function followAll() {
    if (!acc || following) return
    setFollowing(true)
    setFollowErr(null)
    setFollowDone(0)
    const todo = actors.filter((a) => !isFollowing(a))
    try {
      for (let i = 0; i < todo.length; i++) {
        await followOne(todo[i])
        setFollowDone(i + 1)
        // Gentle pacing — writes are rate-limited (points budget).
        await new Promise((r) => setTimeout(r, 250))
      }
    } catch (e) {
      setFollowErr(e instanceof Error ? e.message : String(e))
    } finally {
      setFollowing(false)
    }
  }

  useEffect(() => {
    if (!acc) return
    setBusy(true)
    setErr(null)
    void withFreshAccess(acc.id, async () => {
      const [a, f, p] = await Promise.all([
        api
          .xrpc<{ actors?: ActorSuggestion[] }>({
            accountId: acc.id,
            method: 'GET',
            path: 'app.bsky.actor.getSuggestions?limit=25',
          })
          .catch(() => ({ actors: [] })),
        api
          .xrpc<{ feeds?: FeedView[] }>({
            accountId: acc.id,
            method: 'GET',
            path: 'app.bsky.feed.getSuggestedFeeds?limit=25',
          })
          .catch(() => ({ feeds: [] })),
        api
          .xrpc<{ feed?: PopularPost[] }>({
            accountId: acc.id,
            method: 'GET',
            path:
              'app.bsky.feed.getFeed?feed=' +
              encodeURIComponent(
                'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot',
              ) +
              '&limit=25',
          })
          .catch(() => ({ feed: [] })),
      ])
      setActors(a.actors ?? [])
      setFeeds(f.feeds ?? [])
      setPopular(p.feed ?? [])
    })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [acc])

  if (!acc) {
    return (
      <main className="mx-auto max-w-3xl p-4 text-sm text-ink-200">
        sign in on the left rail to load discovery.
      </main>
    )
  }

  return (
    <main className="w-full space-y-6 p-4">
      {/* Page intro — tells the operator exactly what this surface is so
          they're not staring at an unlabelled grid of strangers. */}
      <header className="glass-tinted px-4 py-3">
        <h1 className="text-lg font-bold text-white">Discover</h1>
        <p className="mt-0.5 text-xs text-ink-300">
          Suggestions from Bluesky for{' '}
          <strong className="text-white">@{acc.handle}</strong> — accounts and
          custom feeds you might like, plus what's trending right now. Tap any
          account to open its profile.
        </p>
      </header>

      {err ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      {busy && actors.length === 0 ? (
        <div className="text-xs text-ink-300">loading discovery…</div>
      ) : null}

      <section>
        <div className="mb-2 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-white">
              Suggested accounts{' '}
              <span className="text-xs font-normal text-ink-400">
                ({actors.length})
              </span>
            </h2>
            <p className="text-[11px] text-ink-400">
              People Bluesky thinks you might want to follow · tap a card to open
              their profile
            </p>
          </div>
          {actors.length > 0 ? (
            (() => {
              const remaining = actors.filter((a) => !isFollowing(a)).length
              return (
                <button
                  type="button"
                  onClick={() => void followAll()}
                  disabled={following || remaining === 0}
                  className="shrink-0 whitespace-nowrap bg-[#41526e] px-3 py-1.5 text-xs font-bold text-white hover:brightness-125 disabled:opacity-50"
                  title="follow every suggested account"
                >
                  {following
                    ? `following ${followDone}/${
                        actors.filter((a) => !isFollowing(a)).length + followDone
                      }…`
                    : remaining === 0
                      ? '✓ all followed'
                      : `Follow all (${remaining})`}
                </button>
              )
            })()
          ) : null}
        </div>
        {followErr ? (
          <div className="mb-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
            follow-all: {followErr}
          </div>
        ) : null}
        {!busy && actors.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            no account suggestions right now.
          </div>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {actors.map((a) => (
            <button
              key={a.did}
              type="button"
              onClick={() => {
                openTab({
                  handle: a.handle,
                  did: a.did,
                  displayName: a.displayName ?? null,
                  avatar: a.avatar ?? null,
                })
                navigate(`/profile/${encodeURIComponent(a.handle)}`)
              }}
              className="glass group flex items-start gap-3 p-3 text-left text-xs hover:bg-white/10"
              title={`open @${a.handle}`}
            >
              <Avatar src={a.avatar} tone="account" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate text-sm font-semibold text-white">
                    {a.displayName ?? '@' + a.handle}
                  </span>
                  <span className="ml-auto shrink-0">
                    {isFollowing(a) ? (
                      <span className="text-[10px] font-bold text-emerald-300">
                        ✓ following
                      </span>
                    ) : (
                      <span
                        role="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation()
                          void followOne(a).catch((err) =>
                            setFollowErr(
                              err instanceof Error ? err.message : String(err),
                            ),
                          )
                        }}
                        className="cursor-pointer bg-[#41526e] px-1.5 py-0.5 text-[10px] font-bold text-white hover:brightness-125"
                      >
                        ＋ follow
                      </span>
                    )}
                  </span>
                </div>
                <div className="truncate text-[11px] text-ink-300">@{a.handle}</div>
                {a.description ? (
                  <p className="mt-1 line-clamp-2 text-[11px] text-ink-200">
                    {a.description}
                  </p>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-2">
          <h2 className="text-base font-bold text-white">
            Suggested feeds{' '}
            <span className="text-xs font-normal text-ink-400">
              ({feeds.length})
            </span>
          </h2>
          <p className="text-[11px] text-ink-400">
            Custom feeds (algorithmic timelines) Bluesky recommends — pin them
            on bsky.app to browse here
          </p>
        </div>
        {!busy && feeds.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            no feed suggestions right now.
          </div>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {feeds.map((f) => (
            <article key={f.uri} className="glass flex items-start gap-3 p-3 text-xs">
              <Avatar src={f.avatar} tone="feed" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">
                  {f.displayName}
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
            </article>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-2">
          <h2 className="text-base font-bold text-white">Popular right now</h2>
          <p className="text-[11px] text-ink-400">
            Trending posts across Bluesky (the “What's Hot” feed)
          </p>
        </div>
        {!busy && popular.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            nothing trending right now.
          </div>
        ) : null}
        <div className="space-y-2">
          {popular.map((it) => {
            const p = it.post
            return (
              <article key={p.uri} className="glass p-3 text-sm">
                <header className="mb-1 flex items-center gap-2 text-xs">
                  <Avatar
                    src={p.author.avatar}
                    tone="post"
                    size="h-6 w-6"
                    rounded="rounded-md"
                  />
                  <span className="font-semibold text-white">
                    {p.author.displayName ?? '@' + p.author.handle}
                  </span>
                  <span className="text-ink-400">@{p.author.handle}</span>
                  <span className="ml-auto text-[10px] text-ink-500">
                    ♡ {p.likeCount ?? 0} · ↻ {p.repostCount ?? 0}
                  </span>
                </header>
                <p className="whitespace-pre-wrap text-sm text-ink-100">
                  {p.record.text ?? ''}
                </p>
                <div className="mt-1 text-right">
                  <PostOpenLink uri={p.uri} handle={p.author.handle} />
                </div>
              </article>
            )
          })}
        </div>
      </section>
    </main>
  )
}
