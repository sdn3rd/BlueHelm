import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AtUri } from '@atproto/api'
import { useAccounts } from '../store/accounts'
import {
  fetchLikes,
  fetchQuotes,
  fetchReposters,
  type ActorLite,
  type LikeEntry,
  type QuotePost,
} from '../api/postEngagement'

interface Props {
  postUri: string
}

type SectionKey = 'likes' | 'reposts' | 'quotes'

/**
 * For the blown-up (focused) post: fetches and shows EVERYONE on
 * Bluesky who liked / reposted / quoted the post — not just the
 * operator's open tabs (that's what &lt;Surfacers/&gt; covers). Sections
 * are lazily fetched on expand so threads with many cards don't
 * stampede the AppView.
 */
export function PostEngagement({ postUri }: Props) {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const navigate = useNavigate()
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    likes: true,
    reposts: false,
    quotes: false,
  })
  const [likes, setLikes] = useState<LikeEntry[] | null>(null)
  const [reposters, setReposters] = useState<ActorLite[] | null>(null)
  const [quotes, setQuotes] = useState<QuotePost[] | null>(null)
  const [errs, setErrs] = useState<Partial<Record<SectionKey, string>>>({})
  const [loading, setLoading] = useState<Record<SectionKey, boolean>>({
    likes: false,
    reposts: false,
    quotes: false,
  })

  function load(section: SectionKey) {
    if (!acc) return
    if (loading[section]) return
    if (section === 'likes' && likes != null) return
    if (section === 'reposts' && reposters != null) return
    if (section === 'quotes' && quotes != null) return
    setLoading((l) => ({ ...l, [section]: true }))
    setErrs((e) => ({ ...e, [section]: undefined }))
    const args = { accountId: acc.id, postUri }
    const p =
      section === 'likes'
        ? fetchLikes(args).then(setLikes)
        : section === 'reposts'
          ? fetchReposters(args).then(setReposters)
          : fetchQuotes(args).then(setQuotes)
    p.catch((e) =>
      setErrs((errs) => ({ ...errs, [section]: e instanceof Error ? e.message : String(e) })),
    ).finally(() => setLoading((l) => ({ ...l, [section]: false })))
  }

  // Auto-load likes on mount since the section opens by default.
  useEffect(() => {
    load('likes')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acc?.id, postUri])

  function toggle(section: SectionKey) {
    setOpen((o) => ({ ...o, [section]: !o[section] }))
    if (!open[section]) load(section)
  }

  function openProfile(handle: string) {
    navigate(`/profile/${encodeURIComponent(handle)}`)
  }

  function openQuote(q: QuotePost) {
    try {
      const at = new AtUri(q.uri)
      navigate(`/post/${encodeURIComponent(q.author.handle)}/${at.rkey}`)
    } catch {
      /* noop */
    }
  }

  if (!acc) return null

  return (
    <div className="mt-3 space-y-2">
      <Section
        label="liked by"
        glyph="♡"
        accent="rose"
        open={open.likes}
        loading={loading.likes}
        err={errs.likes}
        count={likes?.length}
        onToggle={() => toggle('likes')}
      >
        {likes && likes.length > 0 ? (
          <ActorGrid
            actors={likes.map((l) => l.actor)}
            onClick={openProfile}
            whenByDid={new Map(likes.map((l) => [l.actor.did, l.createdAt]))}
          />
        ) : (
          <Empty kind="likes" loading={loading.likes} />
        )}
      </Section>

      <Section
        label="reposted by"
        glyph="↻"
        accent="emerald"
        open={open.reposts}
        loading={loading.reposts}
        err={errs.reposts}
        count={reposters?.length}
        onToggle={() => toggle('reposts')}
      >
        {reposters && reposters.length > 0 ? (
          <ActorGrid actors={reposters} onClick={openProfile} />
        ) : (
          <Empty kind="reposts" loading={loading.reposts} />
        )}
      </Section>

      <Section
        label="quoted by"
        glyph="❝"
        accent="fuchsia"
        open={open.quotes}
        loading={loading.quotes}
        err={errs.quotes}
        count={quotes?.length}
        onToggle={() => toggle('quotes')}
      >
        {quotes && quotes.length > 0 ? (
          <div className="space-y-1.5">
            {quotes.map((q) => (
              <button
                key={q.uri}
                type="button"
                onClick={() => openQuote(q)}
                className="flex w-full items-start gap-2 rounded-md border border-white/10 bg-white/5 p-2 text-left hover:bg-white/10"
              >
                {q.author.avatar ? (
                  <img
                    src={q.author.avatar}
                    alt=""
                    className="h-6 w-6 shrink-0 rounded-md object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="h-6 w-6 shrink-0 rounded-md bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1 text-[11px]">
                    <span className="truncate font-semibold text-white">
                      {q.author.displayName ?? '@' + q.author.handle}
                    </span>
                    <span className="truncate text-ink-400">@{q.author.handle}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-[11px] text-ink-100">
                    {q.text}
                  </p>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <Empty kind="quotes" loading={loading.quotes} />
        )}
      </Section>
    </div>
  )
}

interface SectionProps {
  label: string
  glyph: string
  accent: 'rose' | 'emerald' | 'fuchsia'
  open: boolean
  loading: boolean
  err?: string
  count?: number
  onToggle: () => void
  children: React.ReactNode
}

const ACCENT_CLS: Record<SectionProps['accent'], string> = {
  rose: 'border-rose-400/30 bg-rose-500/10 text-rose-100',
  emerald: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100',
  fuchsia: 'border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-100',
}

function Section({
  label,
  glyph,
  accent,
  open,
  loading,
  err,
  count,
  onToggle,
  children,
}: SectionProps) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] hover:bg-white/5"
      >
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${ACCENT_CLS[accent]}`}>
          {glyph} {label}
        </span>
        <span className="text-ink-300">{count != null ? count : loading ? '…' : '?'}</span>
        <span className="ml-auto text-[10px] text-ink-500">{open ? '▾' : '▸'}</span>
      </button>
      {open ? (
        <div className="border-t border-white/10 p-2">
          {err ? (
            <div className="rounded-md border border-rose-400/30 bg-rose-500/10 p-2 text-[11px] text-rose-100">
              {err}
            </div>
          ) : (
            children
          )}
        </div>
      ) : null}
    </div>
  )
}

function agoShort(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

function ActorGrid({
  actors,
  onClick,
  whenByDid,
}: {
  actors: ActorLite[]
  onClick: (handle: string) => void
  /** Optional per-actor ISO timestamp — set for the "liked by" list
   *  where we know when each like happened. */
  whenByDid?: Map<string, string>
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1">
      {actors.map((a) => {
        const iso = whenByDid?.get(a.did)
        const t = iso ? Date.parse(iso) : NaN
        const ago = Number.isFinite(t) ? agoShort(t, Date.now()) : ''
        return (
        <button
          key={a.did}
          type="button"
          onClick={() => onClick(a.handle)}
          className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 p-1 text-left text-[11px] hover:bg-white/10"
          title={iso ? `@${a.handle} · ${new Date(iso).toLocaleString()}` : `@${a.handle}`}
        >
          {a.avatar ? (
            <img
              src={a.avatar}
              alt=""
              className="h-6 w-6 shrink-0 rounded-md object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="h-6 w-6 shrink-0 rounded-md bg-gradient-to-br from-sky-500/40 to-violet-500/40" />
          )}
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate font-semibold text-white">
              {a.displayName ?? '@' + a.handle}
            </div>
            <div className="flex items-baseline gap-1 text-[10px] text-ink-400">
              <span className="truncate">@{a.handle}</span>
              {ago ? <span className="ml-auto shrink-0 text-ink-500">{ago}</span> : null}
            </div>
          </div>
        </button>
        )
      })}
    </div>
  )
}

function Empty({
  kind,
  loading,
}: {
  kind: 'likes' | 'reposts' | 'quotes'
  loading: boolean
}) {
  if (loading) return <div className="text-[11px] text-ink-400">loading…</div>
  return (
    <div className="text-[11px] text-ink-400">
      no {kind} yet.
    </div>
  )
}
