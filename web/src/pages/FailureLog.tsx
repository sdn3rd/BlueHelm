import { useEffect, useMemo, useState } from 'react'
import {
  clearFailures,
  listFailures,
  type FailureLogRow,
} from '../cache/db'
import { useAccounts } from '../store/accounts'
import { useTabs, type OpenedTab } from '../store/tabs'
import { WarningIcon } from '../components/Icons'

function fmt(ts: number): string {
  return new Date(ts).toLocaleString()
}

function ago(ts: number, now: number): string {
  const diff = Math.max(0, now - ts)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

/** Pull the actor / repo identifier out of a target string like
 *  "app.bsky.feed.getAuthorFeed [actor=did:plc:abc]". Returns the
 *  raw value or null if no identifying param is present. */
function extractTargetId(target: string | undefined): string | null {
  if (!target) return null
  const m = target.match(/\[(?:actor|repo)=([^\]]+)\]/)
  return m ? m[1] : null
}

/** Match an extracted id (did or @handle) against an open tab. */
function tabFor(id: string | null, tabs: OpenedTab[]): OpenedTab | null {
  if (!id) return null
  if (id.startsWith('did:')) {
    return tabs.find((t) => t.did === id) ?? null
  }
  const lc = id.replace(/^@/, '').toLowerCase()
  return tabs.find((t) => t.handle.toLowerCase() === lc) ?? null
}

export function FailureLog() {
  const accounts = useAccounts((s) => s.accounts)
  const tabs = useTabs((s) => s.tabs)
  const closeTab = useTabs((s) => s.close)
  const [rows, setRows] = useState<FailureLogRow[]>([])
  const [filter, setFilter] = useState<string>('all')
  const [now, setNow] = useState(() => Date.now())

  async function refresh() {
    setRows(await listFailures())
  }
  useEffect(() => {
    void refresh()
    const id = setInterval(() => {
      void refresh()
      setNow(Date.now())
    }, 5000)
    return () => clearInterval(id)
  }, [])

  function whose(did: string): string {
    if (!did) return '—'
    const a = accounts.find((x) => x.did === did)
    return a ? `@${a.handle}` : did.slice(0, 18) + '…'
  }

  function opLabel(r: FailureLogRow): string {
    return r.op ?? (r.actionId ? 'scheduler' : 'unknown')
  }

  const ops = useMemo(() => {
    const s = new Set<string>()
    for (const r of rows) s.add(opLabel(r))
    return Array.from(s).sort()
  }, [rows])

  const visible = useMemo(
    () => (filter === 'all' ? rows : rows.filter((r) => opLabel(r) === filter)),
    [rows, filter],
  )

  async function nuke() {
    if (!confirm(`Clear all ${rows.length} failure log entries?`)) return
    await clearFailures()
    await refresh()
  }

  async function closeBadTab(handle: string) {
    if (!confirm(`Close tab @${handle}? It's been failing.`)) return
    closeTab(handle)
    // Refresh so any pending rows pointing at it stop showing as "live".
    await refresh()
  }

  const recent5m = rows.filter((r) => now - r.occurredAt < 5 * 60_000).length

  return (
    <main className="mx-auto max-w-4xl p-4">
      <header className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold">failure log</h2>
        <span className="text-xs text-ink-300">
          every xrpc / scheduler / pull failure lands here so you can see why
          something didn't load.
        </span>
        <button
          type="button"
          onClick={nuke}
          disabled={rows.length === 0}
          className="ml-auto rounded-full border border-rose-400/40 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-100 hover:bg-rose-500/20 disabled:opacity-40"
        >
          🧹 clear all ({rows.length})
        </button>
      </header>

      <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px]">
        <span className="text-ink-400">filter:</span>
        {(['all', ...ops] as const).map((op) => (
          <button
            key={op}
            type="button"
            onClick={() => setFilter(op)}
            className={`rounded-full border px-2 py-0.5 ${
              filter === op
                ? 'border-[#41526e] bg-white/10 text-white'
                : 'border-white/10 bg-white/5 text-ink-300 hover:bg-white/10'
            }`}
          >
            {op}
          </button>
        ))}
        {recent5m > 0 ? (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/10 px-2 py-0.5 font-bold text-rose-100">
            <WarningIcon size={12} /> {recent5m} in last 5 min
          </span>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
          {rows.length === 0
            ? 'nothing here yet — the runner + every xrpc call writes failures to this log.'
            : 'no failures match this filter.'}
        </div>
      ) : (
        <div className="space-y-2">
          {visible.map((r) => {
            const targetId = extractTargetId(r.target)
            const matchedTab = tabFor(targetId, tabs)
            const displayTarget =
              r.target && matchedTab && targetId?.startsWith('did:')
                ? r.target.replace(
                    `[actor=${targetId}]`,
                    `[actor=@${matchedTab.handle} (${targetId.slice(0, 18)}…)]`,
                  ).replace(
                    `[repo=${targetId}]`,
                    `[repo=@${matchedTab.handle} (${targetId.slice(0, 18)}…)]`,
                  )
                : r.target
            return (
              <div key={r.id} className="glass p-3 text-xs">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 font-bold uppercase text-rose-100">
                    {opLabel(r)}
                  </span>
                  {r.kind ? (
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 uppercase text-ink-200">
                      {r.kind}
                    </span>
                  ) : null}
                  {r.accountDid ? (
                    <span className="text-ink-300">{whose(r.accountDid)}</span>
                  ) : null}
                  {r.httpStatus ? (
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono">
                      {r.httpStatus}
                    </span>
                  ) : null}
                  {r.count && r.count > 1 ? (
                    <span
                      className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-100"
                      title={`first seen ${fmt(r.occurredAt)} · last ${fmt(r.lastSeenAt ?? r.occurredAt)}`}
                    >
                      × {r.count}
                    </span>
                  ) : null}
                  {matchedTab ? (
                    <button
                      type="button"
                      onClick={() => void closeBadTab(matchedTab.handle)}
                      className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 font-bold text-rose-100 hover:bg-rose-500/25"
                      title="this target is an open tab that's failing — close it"
                    >
                      ✕ close tab @{matchedTab.handle}
                    </button>
                  ) : null}
                  <span className="ml-auto text-[10px] text-ink-500">
                    {ago(r.lastSeenAt ?? r.occurredAt, now)}
                  </span>
                  <span className="text-[10px] text-ink-400" title={fmt(r.occurredAt)}>
                    {fmt(r.occurredAt)}
                  </span>
                </div>
                {displayTarget || r.subject ? (
                  <div className="mt-1 break-all font-mono text-[10px] text-ink-200">
                    {displayTarget ?? r.subject}
                  </div>
                ) : null}
                <div className="mt-1 text-[11px] text-rose-200">{r.reason}</div>
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
