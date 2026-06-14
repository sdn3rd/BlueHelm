import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  deleteScheduledAction,
  listScheduledActions,
  upsertScheduledAction,
  type ScheduledActionRow,
} from '../cache/db'
import { useAccounts } from '../store/accounts'
import { ComposeDialog } from '../scheduler/compose'

const ROWS = 6
const COLS = 7

function startOfMonth(d: Date): Date {
  const r = new Date(d)
  r.setDate(1)
  r.setHours(0, 0, 0, 0)
  return r
}

function gridStart(d: Date): Date {
  const m = startOfMonth(d)
  // Sunday start. (Could be locale-aware later.)
  const dow = m.getDay()
  m.setDate(m.getDate() - dow)
  return m
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function fmtDayCell(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const KIND_GLYPH: Record<ScheduledActionRow['kind'], string> = {
  like: '♡',
  repost: '↻',
  follow: '+',
  unfollow: '−',
  post: '✎',
  reply: '💬',
}

const KIND_COLOR: Record<ScheduledActionRow['kind'], string> = {
  like: 'border-rose-400/40 bg-rose-500/10 text-rose-100',
  repost: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100',
  follow: 'border-sky-400/40 bg-sky-500/10 text-sky-100',
  unfollow: 'border-amber-400/40 bg-amber-500/10 text-amber-100',
  post: 'border-violet-400/40 bg-violet-500/10 text-violet-100',
  reply: 'border-fuchsia-400/40 bg-fuchsia-500/10 text-fuchsia-100',
}

export function Calendar() {
  const accounts = useAccounts((s) => s.accounts)
  const activeId = useAccounts((s) => s.activeId)
  const [cursor, setCursor] = useState(() => new Date())
  const [actions, setActions] = useState<ScheduledActionRow[]>([])
  const [scope, setScope] = useState<'active' | 'all'>('active')
  const [composeAt, setComposeAt] = useState<number | null>(null)
  const [tick, setTick] = useState(0)
  const [searchParams, setSearchParams] = useSearchParams()

  useEffect(() => {
    void listScheduledActions().then(setActions)
  }, [tick])

  // Arriving from the top-bar "scheduler" button (/calendar?compose=1) pops
  // the compose window straight over the grid; cancelling leaves the
  // operator on the calendar to pick a different day. Clear the flag so a
  // refresh or back-nav doesn't re-summon it.
  useEffect(() => {
    if (searchParams.get('compose') === '1') {
      setComposeAt(Date.now() + 10 * 60_000)
      searchParams.delete('compose')
      setSearchParams(searchParams, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const days = useMemo(() => {
    const start = gridStart(cursor)
    const out: Date[] = []
    for (let i = 0; i < ROWS * COLS; i++) {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      out.push(d)
    }
    return out
  }, [cursor])

  const filtered = useMemo(() => {
    if (scope === 'all') return actions
    if (!activeId) return []
    const acc = accounts.find((a) => a.id === activeId)
    if (!acc) return []
    return actions.filter((a) => a.accountDid === acc.did)
  }, [actions, scope, activeId, accounts])

  const byDay = useMemo(() => {
    const m = new Map<string, ScheduledActionRow[]>()
    for (const a of filtered) {
      const d = new Date(a.runAt)
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      const arr = m.get(key) ?? []
      arr.push(a)
      m.set(key, arr)
    }
    for (const v of m.values()) v.sort((a, b) => a.runAt - b.runAt)
    return m
  }, [filtered])

  function whose(did: string): string {
    const a = accounts.find((x) => x.did === did)
    return a ? `@${a.handle}` : did.slice(0, 14) + '…'
  }

  async function cancel(r: ScheduledActionRow) {
    await upsertScheduledAction({ ...r, status: 'cancelled', updatedAt: Date.now() })
    setTick((t) => t + 1)
  }
  async function remove(r: ScheduledActionRow) {
    await deleteScheduledAction(r.id)
    setTick((t) => t + 1)
  }

  return (
    <main className="p-4">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">
          {cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h2>
        <div className="flex gap-1">
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
          >
            ◀
          </button>
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => setCursor(new Date())}
          >
            today
          </button>
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
          >
            ▶
          </button>
        </div>
        <div className="ml-auto flex gap-1 text-xs">
          <button
            type="button"
            onClick={() => setScope('active')}
            className={`glass-button ${scope === 'active' ? 'border-[#41526e] text-white' : ''}`}
            title="show only the active account's actions"
          >
            active
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`glass-button ${scope === 'all' ? 'border-[#41526e] text-white' : ''}`}
            title="show every account's actions"
          >
            all accounts
          </button>
          <button
            type="button"
            className="glass-button"
            onClick={() => setComposeAt(Date.now() + 10 * 60_000)}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
            }}
          >
            + new post
          </button>
        </div>
      </header>

      <div className="grid grid-cols-7 gap-1 text-[11px]">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
          <div
            key={d}
            className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-center uppercase tracking-widest text-ink-300"
          >
            {d}
          </div>
        ))}
        {days.map((d) => {
          const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
          const items = byDay.get(key) ?? []
          const inMonth = d.getMonth() === cursor.getMonth()
          const today = sameDay(d, new Date())
          return (
            <div
              key={key}
              className={`min-h-[110px] rounded-md border p-1.5 ${
                inMonth
                  ? 'border-white/10 bg-white/5'
                  : 'border-white/5 bg-white/2 text-ink-500'
              } ${today ? 'ring-1 ring-[#41526e]' : ''}`}
            >
              <div className="mb-1 flex items-center justify-between text-[10px] text-ink-400">
                <span>{fmtDayCell(d)}</span>
                <button
                  type="button"
                  onClick={() => {
                    const t = new Date(d)
                    t.setHours(9, 0, 0, 0)
                    setComposeAt(t.getTime())
                  }}
                  className="rounded border border-white/10 bg-white/5 px-1 text-[10px] hover:bg-white/10"
                  title="compose a new post for this day"
                >
                  +
                </button>
              </div>
              <div className="space-y-0.5">
                {items.slice(0, 4).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      const action = prompt(
                        `${a.kind.toUpperCase()} for ${whose(a.accountDid)} at ${new Date(a.runAt).toLocaleString()}\n\n` +
                          `${a.text ? a.text + '\n\n' : ''}` +
                          `Type "cancel", "delete", or leave empty to close.`,
                      )
                      if (action === 'cancel') void cancel(a)
                      else if (action === 'delete') void remove(a)
                    }}
                    className={`flex w-full items-center gap-1 truncate rounded border px-1 py-0.5 text-left text-[10px] ${KIND_COLOR[a.kind]}`}
                    title={`${new Date(a.runAt).toLocaleString()} · ${whose(a.accountDid)}\n${a.text ?? a.subject}`}
                  >
                    <span>{KIND_GLYPH[a.kind]}</span>
                    <span className="truncate">{a.text ?? a.subject ?? '(action)'}</span>
                  </button>
                ))}
                {items.length > 4 ? (
                  <div className="text-[9px] text-ink-400">+{items.length - 4} more</div>
                ) : null}
              </div>
            </div>
          )
        })}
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
