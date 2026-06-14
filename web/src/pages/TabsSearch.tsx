import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AtUri } from '@atproto/api'
import { listCached, type CachedRecordRow } from '../cache/db'
import { useTabs } from '../store/tabs'
import { useActivityState } from '../store/activityState'
import { buildCacheExport } from '../api/cacheExport'

interface Hit {
  uri: string
  rkey: string
  fromHandle: string
  collection: string
  text: string
  createdAt: string
  ageDays: number
}

const COLLECTIONS = [
  { key: 'app.bsky.feed.post', label: '✎ posts', short: 'posts' },
  { key: 'app.bsky.feed.repost', label: '↻ reposts', short: 'reposts' },
  { key: 'app.bsky.feed.like', label: '♡ likes', short: 'likes' },
]

/** Tokenize a query: respects "double-quoted phrases" + bare words.
 *  Returns a matcher that fires when every token appears as a
 *  substring in the haystack (case-insensitive). */
function matcher(q: string): (text: string) => boolean {
  const tokens: string[] = []
  const re = /"([^"]+)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(q))) {
    const t = (m[1] ?? m[2] ?? '').toLowerCase()
    if (t) tokens.push(t)
  }
  if (tokens.length === 0) return () => false
  return (text: string) => {
    const lc = text.toLowerCase()
    return tokens.every((t) => lc.includes(t))
  }
}

function textFromRecord(coll: string, value: Record<string, unknown>): string {
  // For posts/replies the text is on the record itself. For
  // reposts/likes the record only carries a subject ref — fall back
  // to subject uri so at least "search the URI" works for those.
  if (coll === 'app.bsky.feed.post') {
    return typeof value.text === 'string' ? value.text : ''
  }
  if (
    coll === 'app.bsky.feed.repost' ||
    coll === 'app.bsky.feed.like'
  ) {
    const subject = (value.subject ?? {}) as Record<string, unknown>
    return typeof subject.uri === 'string' ? subject.uri : ''
  }
  return ''
}

export function TabsSearch() {
  const [sp, setSp] = useSearchParams()
  const initialQ = sp.get('q') ?? ''
  const tabs = useTabs((s) => s.tabs)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const selectedTabs = tabs.filter(
    (t) => !excludedTabs.includes(t.handle.toLowerCase()),
  )
  const navigate = useNavigate()

  const [q, setQ] = useState(initialQ)
  const [days, setDays] = useState(30)
  const [enabledCols, setEnabledCols] = useState<Record<string, boolean>>({
    'app.bsky.feed.post': true,
    'app.bsky.feed.repost': true,
    'app.bsky.feed.like': true,
  })
  const [hits, setHits] = useState<Hit[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportSummary, setExportSummary] = useState<string | null>(null)

  const cutoffMs = useMemo(() => Date.now() - days * 24 * 60 * 60 * 1000, [days])

  async function runSearch() {
    if (!q.trim()) {
      setHits([])
      return
    }
    setSp({ q })
    setBusy(true)
    setErr(null)
    const match = matcher(q)
    try {
      const all: Hit[] = []
      // Honour the operator's "deselect tab from activity view" choice
      // here too — same source of truth as the JSON export.
      for (const t of selectedTabs) {
        for (const coll of COLLECTIONS) {
          if (!enabledCols[coll.key]) continue
          let rows: CachedRecordRow[] = []
          try {
            rows = await listCached(t.handle.toLowerCase(), coll.key, 0, 5000)
          } catch {
            continue
          }
          for (const r of rows) {
            const createdAt =
              (r.value.createdAt as string | undefined) ??
              new Date(r.fetched_at).toISOString()
            const ts = Date.parse(createdAt)
            if (Number.isNaN(ts) || ts < cutoffMs) continue
            const text = textFromRecord(coll.key, r.value)
            if (!match(text)) continue
            all.push({
              uri: r.uri,
              rkey: r.rkey,
              fromHandle: t.handle,
              collection: coll.key,
              text,
              createdAt,
              ageDays: (Date.now() - ts) / (24 * 60 * 60 * 1000),
            })
          }
        }
      }
      all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      setHits(all)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Auto-search when the URL ?q= changes (e.g. top-bar global search
  // navigates here).
  useEffect(() => {
    if (initialQ) {
      setQ(initialQ)
      void runSearch()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQ])

  const byHandle = useMemo(() => {
    const m = new Map<string, Hit[]>()
    for (const h of hits) {
      const list = m.get(h.fromHandle) ?? []
      list.push(h)
      m.set(h.fromHandle, list)
    }
    return Array.from(m.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [hits])

  async function exportJson() {
    if (selectedTabs.length === 0) {
      setExportSummary(
        tabs.length === 0
          ? 'no tabs to export'
          : 'every tab is deselected from the activity view — re-select at least one to export.',
      )
      return
    }
    setExporting(true)
    setExportSummary(null)
    try {
      const data = await buildCacheExport(
        selectedTabs.map((t) => ({ handle: t.handle })),
        days,
      )
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const ts = new Date()
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, '')
      const a = document.createElement('a')
      a.href = url
      a.download = `bluehelm-cache-${days}d-${ts}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      const total =
        data.totals.post +
        data.totals.repost +
        data.totals.like +
        data.totals.follow +
        data.totals.block
      const mb = blob.size / (1024 * 1024)
      setExportSummary(
        `exported ${total.toLocaleString()} records across ${data.totals.tabs} tabs · ${mb.toFixed(2)} MB`,
      )
    } catch (e) {
      setExportSummary(`export failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setExporting(false)
    }
  }

  function openPost(h: Hit) {
    // posts/replies use the actor's own URI. For likes/reposts the
    // record's subject uri points elsewhere — extract the target
    // handle from that.
    if (h.collection === 'app.bsky.feed.post') {
      navigate(`/post/${encodeURIComponent(h.fromHandle)}/${h.rkey}`)
      return
    }
    try {
      const at = new AtUri(h.text)
      navigate(`/post/${encodeURIComponent(at.hostname)}/${at.rkey}`)
    } catch {
      /* noop */
    }
  }

  return (
    <main className="space-y-3 p-4">
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold">search tabs</h2>
        <span className="text-xs text-ink-400">
          full-text search across every open tab's cached posts / replies / reposts / likes —
          up to 30 days back. supports "quoted phrases".
        </span>
        <button
          type="button"
          className="glass-button ml-auto text-xs"
          onClick={() => void exportJson()}
          disabled={exporting || selectedTabs.length === 0}
          title={`download a JSON snapshot of the ${selectedTabs.length} selected tab${selectedTabs.length === 1 ? '' : 's'} (of ${tabs.length} open) inside the last ${days} days. deselected tabs from the activity view are skipped. no image bytes — alt-text + tags only.`}
        >
          {exporting
            ? 'packing…'
            : `📦 export JSON (${selectedTabs.length}/${tabs.length} · ${days}d)`}
        </button>
      </header>
      {exportSummary ? (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-100">
          {exportSummary}
        </div>
      ) : null}

      <div className="glass space-y-2 p-3">
        <div className="flex flex-wrap gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runSearch()
            }}
            placeholder='e.g. "beautiful nightmare", or sunset golden'
            className="glass-input flex-1 min-w-[200px]"
            autoFocus
          />
          <button
            type="button"
            className="glass-button"
            onClick={() => void runSearch()}
            disabled={busy || !q.trim() || tabs.length === 0}
            style={{ borderColor: '#41526e', color: 'var(--accent-strong)' }}
          >
            {busy ? 'searching…' : 'search'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <label className="flex items-center gap-1.5">
            <span className="text-ink-400">days back:</span>
            <input
              type="range"
              min={1}
              max={30}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="accent-[color:var(--accent-strong)]"
            />
            <span className="font-mono text-white">{days}</span>
          </label>
          <div className="flex flex-wrap gap-1">
            {COLLECTIONS.map((c) => (
              <label key={c.key} className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5">
                <input
                  type="checkbox"
                  checked={!!enabledCols[c.key]}
                  onChange={(e) =>
                    setEnabledCols((s) => ({ ...s, [c.key]: e.target.checked }))
                  }
                />
                <span>{c.label}</span>
              </label>
            ))}
          </div>
          <span className="ml-auto text-ink-500">
            {selectedTabs.length} of {tabs.length} tab
            {tabs.length === 1 ? '' : 's'} indexed (deselected ones are skipped)
          </span>
        </div>
      </div>

      {err ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          {err}
        </div>
      ) : null}

      {tabs.length === 0 ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
          no open tabs — open some profiles from /discovery or the search bar so the cache has
          something to search.
        </div>
      ) : null}

      {hits.length > 0 ? (
        <div className="text-xs text-ink-400">
          {hits.length} hit{hits.length === 1 ? '' : 's'} across {byHandle.length} handle
          {byHandle.length === 1 ? '' : 's'}
        </div>
      ) : null}

      {byHandle.map(([handle, list]) => (
        <section key={handle} className="glass p-2">
          <h3 className="mb-1 flex items-baseline gap-2 text-xs">
            <button
              type="button"
              onClick={() => navigate(`/profile/${encodeURIComponent(handle)}`)}
              className="font-bold text-white hover:underline"
            >
              @{handle}
            </button>
            <span className="text-ink-400">
              {list.length} hit{list.length === 1 ? '' : 's'}
            </span>
          </h3>
          <div className="space-y-1">
            {list.slice(0, 25).map((h) => (
              <button
                key={`${h.collection}:${h.uri}`}
                type="button"
                onClick={() => openPost(h)}
                className="block w-full rounded-md border border-white/10 bg-white/5 p-1.5 text-left hover:bg-white/10"
              >
                <div className="flex items-baseline gap-2 text-[10px] text-ink-400">
                  <span className="rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5">
                    {COLLECTIONS.find((c) => c.key === h.collection)?.short ?? h.collection}
                  </span>
                  <span>
                    {h.ageDays < 1
                      ? `${Math.round(h.ageDays * 24)}h ago`
                      : `${Math.round(h.ageDays)}d ago`}
                  </span>
                  <span className="ml-auto text-ink-500">
                    {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs text-ink-100">
                  {h.text || '(no text — empty record)'}
                </p>
              </button>
            ))}
            {list.length > 25 ? (
              <div className="text-[10px] text-ink-500">
                +{list.length - 25} more (refine the query to narrow)
              </div>
            ) : null}
          </div>
        </section>
      ))}
    </main>
  )
}
