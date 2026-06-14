import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AtUri } from '@atproto/api'
import { api, withFreshAccess } from '../api/client'
import { useAccounts } from '../store/accounts'
import { PostMedia, type PostEmbedView } from '../components/PostMedia'
import { RelativeTime } from '../components/RelativeTime'
import { Surfacers } from '../components/Surfacers'
import { PostEngagement } from '../components/PostEngagement'

interface ThreadPost {
  uri: string
  cid: string
  author: { did: string; handle: string; displayName?: string; avatar?: string }
  record?: { text?: string; reply?: { parent?: { uri?: string }; root?: { uri?: string } } }
  embed?: PostEmbedView
  indexedAt: string
  likeCount?: number
  repostCount?: number
  replyCount?: number
}

interface ThreadNode {
  $type?: string
  post?: ThreadPost
  parent?: ThreadNode
  replies?: ThreadNode[]
}

interface GetThreadResp {
  thread?: ThreadNode
}

/**
 * Render a Bluesky post + its parent chain + replies tree.
 * Reached via /post/:handle/:rkey — the handle is resolved to a DID
 * with getProfile, then app.bsky.feed.getPostThread is called for
 * the at-uri.
 */
export function ThreadView() {
  const { handle: rawHandle, rkey } = useParams<{ handle: string; rkey: string }>()
  const handle = (rawHandle ?? '').replace(/^@/, '').toLowerCase()
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const navigate = useNavigate()
  const [thread, setThread] = useState<ThreadNode | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!acc || !handle || !rkey) return
    setBusy(true)
    setErr(null)
    setThread(null)
    void withFreshAccess(acc.id, async () => {
      // Resolve handle → DID, then build at-uri.
      const profile = await api.xrpc<{ did: string }>({
        accountId: acc.id,
        method: 'GET',
        path: `app.bsky.actor.getProfile?actor=${encodeURIComponent(handle)}`,
      })
      const uri = `at://${profile.did}/app.bsky.feed.post/${rkey}`
      const r = await api.xrpc<GetThreadResp>({
        accountId: acc.id,
        method: 'GET',
        path: `app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}`,
      })
      setThread(r.thread ?? null)
    })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [acc, handle, rkey])

  if (!handle || !rkey) {
    return <main className="p-4 text-xs text-ink-300">no post.</main>
  }
  if (!acc) {
    return (
      <main className="p-4 text-xs text-ink-300">sign in to read posts.</main>
    )
  }

  // Walk the parent chain into an array (oldest → newest above the
  // focused post).
  const parents: ThreadPost[] = []
  let cursor: ThreadNode | undefined = thread?.parent
  while (cursor?.post) {
    parents.push(cursor.post)
    cursor = cursor.parent
  }
  parents.reverse()

  return (
    <main className="mx-auto w-full max-w-5xl space-y-2 p-4">
      <div className="mb-2 flex items-center gap-2 text-xs">
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => navigate(-1)}
        >
          ◀ back
        </button>
        <a
          href={`https://bsky.app/profile/${handle}/post/${rkey}`}
          target="_blank"
          rel="noreferrer"
          className="glass-button text-xs"
        >
          open on bsky ↗
        </a>
      </div>
      {err ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}
      {busy && !thread ? (
        <div className="text-xs text-ink-300">loading thread…</div>
      ) : null}

      {/* Parent chain — compact above the focused post. */}
      <div className="space-y-2 opacity-90">
        {parents.map((p) => (
          <PostCard key={p.uri} post={p} compact />
        ))}
      </div>

      {/* Focused post — full size, plus the full bsky-side engagement
          breakdown (everyone who liked / reposted / quoted, not just
          the operator's open tabs). */}
      {thread?.post ? (
        <div className="ring-1 ring-[#41526e] rounded-2xl">
          <PostCard post={thread.post} />
          <div className="px-3 pb-3">
            <PostEngagement postUri={thread.post.uri} />
          </div>
        </div>
      ) : null}

      {/* Replies. */}
      {thread?.replies && thread.replies.length > 0 ? (
        <div className="mt-3 border-l border-white/10 pl-3">
          <div className="mb-2 text-[10px] uppercase tracking-widest text-ink-300">
            replies ({thread.replies.length})
          </div>
          <div className="space-y-2">
            {thread.replies.map((r) =>
              r.post ? (
                <ReplyTree key={r.post.uri} node={r} depth={0} />
              ) : null,
            )}
          </div>
        </div>
      ) : null}
    </main>
  )
}

function ReplyTree({ node, depth }: { node: ThreadNode; depth: number }) {
  if (!node.post) return null
  const children = node.replies ?? []
  return (
    <div className={depth > 0 ? 'border-l border-white/10 pl-3' : ''}>
      <PostCard post={node.post} compact />
      {children.length > 0 ? (
        <div className="mt-2 space-y-2">
          {children.map((c) =>
            c.post ? <ReplyTree key={c.post.uri} node={c} depth={depth + 1} /> : null,
          )}
        </div>
      ) : null}
    </div>
  )
}

function PostCard({ post, compact }: { post: ThreadPost; compact?: boolean }) {
  const navigate = useNavigate()
  const at = (() => {
    try {
      return new AtUri(post.uri)
    } catch {
      return null
    }
  })()
  const rkey = at?.rkey ?? ''
  const handle = post.author.handle
  return (
    <article className={compact ? 'glass p-2 text-xs' : 'glass p-3 text-sm'}>
      <header className="mb-1 flex items-center gap-2 text-xs">
        {post.author.avatar ? (
          <img
            src={post.author.avatar}
            alt=""
            className="h-6 w-6 rounded-md object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="h-6 w-6 rounded-md bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
        )}
        <button
          type="button"
          onClick={() => navigate(`/profile/${encodeURIComponent(handle)}`)}
          className="font-semibold text-white hover:underline"
        >
          {post.author.displayName ?? '@' + handle}
        </button>
        <span className="text-ink-400">@{handle}</span>
        <RelativeTime
          iso={post.indexedAt}
          className="ml-auto text-[10px] text-ink-500"
        />
      </header>
      <button
        type="button"
        className="block w-full text-left"
        onClick={() => {
          if (rkey) navigate(`/post/${encodeURIComponent(handle)}/${rkey}`)
        }}
        title="open thread"
      >
        <p className="whitespace-pre-wrap text-ink-100">{post.record?.text ?? ''}</p>
        <PostMedia embed={post.embed} />
      </button>
      <Surfacers postUri={post.uri} className="mt-2" />
      <footer className="mt-2 flex flex-wrap gap-3 text-[11px] text-ink-300">
        <span>♡ {post.likeCount ?? 0}</span>
        <span>↻ {post.repostCount ?? 0}</span>
        <span>💬 {post.replyCount ?? 0}</span>
      </footer>
    </article>
  )
}
