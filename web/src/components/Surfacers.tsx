import { useEffect, useMemo, useState } from 'react'
import { useActivityState } from '../store/activityState'

interface Props {
  /** The at-uri of the post. Matches against activityState.items[*].uri. */
  postUri: string
  /** Optional className for the wrapper. */
  className?: string
}

const GLYPH: Record<string, string> = {
  post: '✎',
  reply: '↩',
  repost: '↻',
  like: '♡',
}

const CLS: Record<string, string> = {
  post: 'border-sky-400/30 bg-sky-500/10 text-sky-100',
  reply: 'border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-100',
  repost: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100',
  like: 'border-rose-400/30 bg-rose-500/10 text-rose-100',
}

/** Compact "Xm ago" — designed to fit inline in small pills. */
function agoShort(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h`
  return `${Math.floor(diff / 86_400_000)}d`
}

/**
 * Lists every (kind, @handle, when) triple from the operator's
 * activity buffer that surfaced this exact post URI — so the thread
 * view shows "♡ @a · 5m + ↻ @b · 12m + ↩ @c · 1h" when multiple
 * watched tabs have touched the same post. Renders nothing when
 * there are no surfacers, so it's invisible on posts outside the
 * buffer window.
 */
export function Surfacers({ postUri, className }: Props) {
  const items = useActivityState((s) => s.items)
  // Live "Xm ago" ticker — re-renders every 30s so the relative
  // times don't go stale while the user is staring at the thread.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const surfacers = useMemo(() => {
    const seen = new Map<string, string>()
    for (const it of items) {
      if (it.uri !== postUri) continue
      const key = `${it.kind}:${it.fromHandle}`
      const existing = seen.get(key)
      // Keep the OLDEST timestamp per (kind, handle) — likes/reposts
      // are recorded once; if the cache shows multiple, prefer the
      // earliest as the actual action time.
      if (!existing || it.indexedAt < existing) seen.set(key, it.indexedAt)
    }
    const out: { kind: string; fromHandle: string; indexedAt: string }[] = []
    for (const [key, indexedAt] of seen) {
      const [kind, fromHandle] = key.split(':')
      out.push({ kind, fromHandle, indexedAt })
    }
    // Most recent first.
    out.sort((a, b) => (a.indexedAt < b.indexedAt ? 1 : -1))
    return out
  }, [items, postUri])

  if (surfacers.length === 0) return null

  return (
    <div className={`flex flex-wrap items-center gap-1 ${className ?? ''}`}>
      <span className="text-[9px] uppercase tracking-widest text-ink-500">
        in your tabs:
      </span>
      {surfacers.map((s) => {
        const t = Date.parse(s.indexedAt)
        const ago = Number.isFinite(t) ? agoShort(t, nowMs) : ''
        return (
          <span
            key={`${s.kind}:${s.fromHandle}`}
            className={`rounded-full border px-1.5 py-0.5 text-[10px] ${CLS[s.kind] ?? 'border-white/10 bg-white/5 text-ink-200'}`}
            title={`@${s.fromHandle} ${
              s.kind === 'like'
                ? 'liked'
                : s.kind === 'repost'
                  ? 'reposted'
                  : s.kind === 'reply'
                    ? 'replied'
                    : 'posted'
            } at ${new Date(s.indexedAt).toLocaleString()}`}
          >
            {GLYPH[s.kind] ?? '•'} @{s.fromHandle}
            {ago ? <span className="ml-1 text-ink-300/80">· {ago}</span> : null}
          </span>
        )
      })}
    </div>
  )
}
