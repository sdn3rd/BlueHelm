import { useEffect, useState } from 'react'
import { api, withFreshAccess } from '../api/client'
import { useAccounts } from '../store/accounts'
import { useTabs } from '../store/tabs'
import { RelativeTime } from './RelativeTime'
import { PostOpenLink } from './PostOpenLink'
import { PostMedia, type PostEmbedView } from './PostMedia'

interface FeedItem {
  post: {
    uri: string
    cid: string
    author: { did: string; handle: string; displayName?: string; avatar?: string }
    record: { text?: string }
    embed?: PostEmbedView
    indexedAt: string
  }
}

/**
 * Right-side combo-feed panel. Pulls each open tab's getAuthorFeed and
 * merges them in indexedAt-desc order. Refreshes when the tab list
 * changes or you click ⟳. Lives next to the ExploreBar (toggleable via
 * the ⌘ combo button there).
 */
export function ComboFeed() {
  const tabs = useTabs((s) => s.tabs)
  const accountId = useAccounts((s) => s.activeId)
  const [items, setItems] = useState<FeedItem[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function load() {
    if (!accountId || tabs.length === 0) {
      setItems([])
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const merged: FeedItem[] = []
      await Promise.all(
        tabs.map(async (t) => {
          const actor = t.did ?? t.handle
          try {
            const r = await withFreshAccess(accountId, () =>
              api.xrpc<{ feed?: FeedItem[] }>({
                accountId,
                method: 'GET',
                path: `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=20`,
              }),
            )
            for (const it of r.feed ?? []) merged.push(it)
          } catch {
            // silent — partial result is fine
          }
        }),
      )
      merged.sort((a, b) => (a.post.indexedAt < b.post.indexedAt ? 1 : -1))
      // dedupe in case same post surfaces twice (unlikely from per-author feeds but cheap)
      const seen = new Set<string>()
      const dedup: FeedItem[] = []
      for (const it of merged) {
        if (seen.has(it.post.uri)) continue
        seen.add(it.post.uri)
        dedup.push(it)
      }
      setItems(dedup)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.length, accountId])

  return (
    <div className="flex h-full flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-ink-900/85 px-3 py-2 backdrop-blur-xl">
        <div className="text-[11px] uppercase tracking-widest text-ink-300">
          combo feed
          <span className="ml-2 text-ink-500">
            ({tabs.length} tab{tabs.length === 1 ? '' : 's'})
          </span>
        </div>
        <button
          type="button"
          onClick={load}
          className="glass-button text-xs"
          disabled={busy}
          title="refresh"
        >
          {busy ? '…' : '⟳'}
        </button>
      </header>

      {tabs.length === 0 ? (
        <div className="p-3 text-xs text-ink-300">
          no open tabs yet — search in the bar above and click a result to add a tab
          here.
        </div>
      ) : null}
      {err ? (
        <div className="m-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto p-2 text-xs">
        <ul className="mb-2 flex flex-wrap gap-1">
          {tabs.map((t) => (
            <li
              key={t.handle}
              className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-ink-200"
            >
              {t.avatar ? (
                <img src={t.avatar} alt="" className="h-3 w-3 rounded-full object-cover" />
              ) : null}
              @{t.handle}
              <button
                type="button"
                onClick={() => useTabs.getState().close(t.handle)}
                className="rounded text-ink-400 hover:text-rose-300"
                aria-label={`close @${t.handle}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>

        <div className="space-y-2">
          {items.map((it) => {
            const p = it.post
            return (
              <article key={p.uri} className="glass p-2">
                <header className="mb-1 flex items-center gap-2 text-[10px]">
                  {p.author.avatar ? (
                    <img
                      src={p.author.avatar}
                      alt=""
                      className="h-5 w-5 rounded-md object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : null}
                  <span className="font-semibold text-white">
                    {p.author.displayName ?? '@' + p.author.handle}
                  </span>
                  <span className="text-ink-400">@{p.author.handle}</span>
                  <RelativeTime
                    iso={p.indexedAt}
                    className="ml-auto text-ink-500"
                  />
                </header>
                <p className="whitespace-pre-wrap text-[12px] text-ink-100">
                  {p.record.text ?? ''}
                </p>
                <PostMedia embed={p.embed} />
                <div className="mt-1 text-right">
                  <PostOpenLink uri={p.uri} handle={p.author.handle} />
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}
