import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  deleteScheduledAction,
  listScheduledActions,
  upsertScheduledAction,
  type ScheduledActionRow,
} from '../cache/db'
import { useAccounts } from '../store/accounts'
import { ComposeDialog } from '../scheduler/compose'

const STATUS_TABS: ScheduledActionRow['status'][] = [
  'pending',
  'running',
  'done',
  'failed',
  'cancelled',
]

function fmt(ts: number): string {
  return new Date(ts).toLocaleString()
}

export function Schedule() {
  const accounts = useAccounts((s) => s.accounts)
  const activeId = useAccounts((s) => s.activeId)
  const [status, setStatus] = useState<ScheduledActionRow['status']>('pending')
  const [rows, setRows] = useState<ScheduledActionRow[]>([])
  const [tick, setTick] = useState(0)
  const [composeAt, setComposeAt] = useState<number | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editWhenIso, setEditWhenIso] = useState<string>('')
  const [bulkHours, setBulkHours] = useState<number>(24)

  useEffect(() => {
    void listScheduledActions(undefined, status).then(setRows)
    const id = setInterval(() => setTick((t) => t + 1), 5_000)
    return () => clearInterval(id)
  }, [status, tick])

  function whose(did: string): string {
    const a = accounts.find((x) => x.did === did)
    return a ? `@${a.handle}` : did.slice(0, 18) + '…'
  }

  async function cancel(r: ScheduledActionRow) {
    await upsertScheduledAction({ ...r, status: 'cancelled', updatedAt: Date.now() })
    setTick((t) => t + 1)
  }
  async function remove(r: ScheduledActionRow) {
    await deleteScheduledAction(r.id)
    setTick((t) => t + 1)
  }
  async function shift(r: ScheduledActionRow, deltaMs: number) {
    await upsertScheduledAction({
      ...r,
      runAt: r.runAt + deltaMs,
      updatedAt: Date.now(),
    })
    setTick((t) => t + 1)
  }
  function startEdit(r: ScheduledActionRow) {
    const d = new Date(r.runAt)
    d.setSeconds(0, 0)
    // datetime-local needs a value in LOCAL tz, not UTC. Build the
    // string manually so we don't accidentally shift the displayed
    // time.
    const pad = (n: number) => String(n).padStart(2, '0')
    setEditWhenIso(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
    )
    setEditingId(r.id)
  }
  async function saveEdit(r: ScheduledActionRow) {
    const t = new Date(editWhenIso).getTime()
    if (Number.isNaN(t)) return
    await upsertScheduledAction({ ...r, runAt: t, updatedAt: Date.now() })
    setEditingId(null)
    setTick((t2) => t2 + 1)
  }
  async function bulkShiftAll() {
    const pending = rows.filter((r) => r.status === 'pending')
    if (pending.length === 0) return
    const deltaMs = Math.round(bulkHours * 3600_000)
    if (
      pending.length > 5 &&
      !confirm(
        `Shift ${pending.length} pending action${pending.length === 1 ? '' : 's'} by ${bulkHours}h?`,
      )
    ) {
      return
    }
    const updatedAt = Date.now()
    for (const r of pending) {
      await upsertScheduledAction({ ...r, runAt: r.runAt + deltaMs, updatedAt })
    }
    setTick((t) => t + 1)
  }

  return (
    <main className="w-full p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold">scheduled actions</h2>
        <span className="text-xs text-ink-400">
          {activeId
            ? `viewing all accounts · active is @${accounts.find((a) => a.id === activeId)?.handle}`
            : 'no active account'}
        </span>
        <Link
          to="/ai-campaigns"
          className="ml-auto rounded-full border border-fuchsia-400/30 bg-fuchsia-500/10 px-2 py-0.5 text-[11px] text-fuchsia-100 hover:bg-fuchsia-500/20"
          title="recurring AI rules: every X minutes, search Bsky for a query, score images, and like/repost the best ones"
        >
          ✦ recurring AI campaigns
        </Link>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => setComposeAt(Date.now() + 10 * 60_000)}
          style={{
            borderColor: '#41526e',
            color: 'var(--accent-strong)',
          }}
          title="open the same compose dialog the calendar uses to add a scheduled post"
        >
          + new post
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {STATUS_TABS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`glass-button text-xs ${
              s === status ? 'border-[#41526e] text-white' : ''
            }`}
          >
            {s}
          </button>
        ))}
        {status === 'pending' && rows.length > 0 ? (
          <div className="ml-auto flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-200">
            <span className="text-ink-400">↻ shift ALL pending by</span>
            <input
              type="number"
              step={1}
              value={bulkHours}
              onChange={(e) => setBulkHours(Number(e.target.value) || 0)}
              className="w-14 rounded border border-white/10 bg-ink-900/40 px-1 py-0.5 text-right text-[11px] text-white"
            />
            <span className="text-ink-400">h</span>
            <button
              type="button"
              onClick={() => void bulkShiftAll()}
              className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-100 hover:bg-amber-500/25"
              title={`add ${bulkHours} hours to every pending action's runAt`}
            >
              apply
            </button>
          </div>
        ) : null}
      </div>
      <div className="space-y-2">
        {rows.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            nothing here.
          </div>
        ) : null}
        {rows.map((r) => (
          <div key={r.id} className="glass p-3 text-xs">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-bold uppercase">{r.kind}</span>
              <span className="text-ink-300">{whose(r.accountDid)}</span>
              <span className="ml-auto text-ink-400">
                runAt {fmt(r.runAt)} · created {fmt(r.createdAt)}
              </span>
            </div>
            <div className="mt-1 break-all font-mono text-[10px] text-ink-200">
              {r.subject}
            </div>
            {r.failureReason ? (
              <div className="mt-1 text-[11px] text-rose-200">
                ✕ {r.failureReason}
              </div>
            ) : null}
            {r.resultUri ? (
              <div className="mt-1 break-all text-[11px] text-emerald-200">
                ✓ {r.resultUri}
              </div>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {r.status === 'pending' ? (
                <>
                  {editingId === r.id ? (
                    <>
                      <input
                        type="datetime-local"
                        value={editWhenIso}
                        onChange={(e) => setEditWhenIso(e.target.value)}
                        className="rounded border border-white/10 bg-ink-900/40 px-1 py-0.5 text-[11px] text-white"
                      />
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => void saveEdit(r)}
                        style={{
                          borderColor: '#41526e',
                          color: 'var(--accent-strong)',
                        }}
                      >
                        save
                      </button>
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => setEditingId(null)}
                      >
                        cancel edit
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => startEdit(r)}
                        title="set a new exact run time for this action"
                      >
                        ✎ edit time
                      </button>
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => void shift(r, -3600_000)}
                        title="pull this action 1 hour earlier"
                      >
                        ⏪ -1h
                      </button>
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => void shift(r, 3600_000)}
                        title="push this action 1 hour later"
                      >
                        +1h
                      </button>
                      <button
                        type="button"
                        className="glass-button text-xs"
                        onClick={() => void shift(r, 24 * 3600_000)}
                        title="push this action 24 hours later"
                      >
                        +1d
                      </button>
                    </>
                  )}
                  <span className="mx-1 h-3 border-l border-white/10" />
                  <button type="button" className="glass-button text-xs" onClick={() => cancel(r)}>
                    cancel
                  </button>
                </>
              ) : null}
              <button type="button" className="glass-button text-xs" onClick={() => remove(r)}>
                delete
              </button>
            </div>
          </div>
        ))}
      </div>
      {composeAt != null ? (
        <ComposeDialog
          open
          defaultRunAt={composeAt}
          onClose={() => setComposeAt(null)}
          onScheduled={() => {
            setComposeAt(null)
            setTick((t) => t + 1)
          }}
        />
      ) : null}
    </main>
  )
}
