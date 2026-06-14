import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAccounts } from '../store/accounts'
import { useScheduler } from '../store/scheduler'
import { WarningIcon } from './Icons'
import {
  countRecentFailures,
  listManifests,
  listScheduledActions,
} from '../cache/db'

const TICK_MS = 30_000

/**
 * Always-on bottom status strip (§10.3) — permanent, one-line health:
 * write-context (acting-as) account · cache completeness · queued actions ·
 * scheduler heartbeat / next-tick · ⚠ failures. Summoned surfaces float
 * over the workspace; this strip is the only other permanent chrome.
 */
export function StatusStrip() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const lastTick = useScheduler((s) => s.lastTickAt)
  const [now, setNow] = useState(() => Date.now())
  const [failures, setFailures] = useState(0)
  const [queued, setQueued] = useState(0)
  const [cache, setCache] = useState<{ complete: number; total: number } | null>(
    null,
  )

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const [fail, pend] = await Promise.all([
          countRecentFailures(Date.now() - 5 * 60_000),
          acc ? listScheduledActions(acc.did, 'pending') : Promise.resolve([]),
        ])
        if (!alive) return
        setFailures(fail)
        setQueued(pend.length)
        if (acc) {
          const ms = await listManifests(acc.handle.toLowerCase())
          if (!alive) return
          setCache({
            complete: ms.filter((m) => m.completed).length,
            total: ms.length,
          })
        } else {
          setCache(null)
        }
      } catch {
        /* best-effort strip */
      }
    }
    void tick()
    const id = setInterval(tick, 5000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [acc?.id, acc?.handle, acc?.did])

  const tickAgo = lastTick ? Math.max(0, Math.floor((now - lastTick) / 1000)) : null
  const nextTick = lastTick
    ? Math.max(0, Math.ceil((lastTick + TICK_MS - now) / 1000))
    : null
  const schedulerAlive = lastTick > 0 && now - lastTick < TICK_MS * 3

  return (
    <div className="surface-bar flex shrink-0 items-center gap-3 px-3 py-1 text-[11px] text-ink-300">
      {/* write-context account */}
      <span className="flex items-center gap-1.5">
        <span
          className={`h-2 w-2 ${acc ? 'bg-signal' : 'bg-ink-500'}`}
          aria-hidden
        />
        {acc ? (
          <>
            acting as <strong className="text-white">@{acc.handle}</strong>
            {acc.deactivated ? (
              <span className="text-amber-300"> · deactivated</span>
            ) : null}
          </>
        ) : (
          <span className="text-ink-400">no active account</span>
        )}
      </span>

      <span className="h-3 w-px bg-white/10" />

      {/* cache completeness */}
      <span title="collections with a completed full-cache walk">
        cache{' '}
        {cache && cache.total > 0 ? (
          <strong
            className={
              cache.complete === cache.total ? 'text-status-ok' : 'text-status-warn'
            }
          >
            {cache.complete}/{cache.total}
          </strong>
        ) : (
          <span className="text-ink-500">—</span>
        )}
      </span>

      <span className="h-3 w-px bg-white/10" />

      {/* scheduler heartbeat + next tick */}
      <span
        title={
          tickAgo == null
            ? 'scheduler has not ticked yet'
            : `last tick ${tickAgo}s ago`
        }
      >
        <span className={schedulerAlive ? 'text-status-ok' : 'text-ink-500'}>
          ◷
        </span>{' '}
        {queued > 0 ? (
          <>
            <strong className="text-white">{queued}</strong> queued ·{' '}
          </>
        ) : null}
        {nextTick != null ? `next ~${nextTick}s` : 'idle'}
      </span>

      <span className="ml-auto" />

      {/* failures */}
      {failures > 0 ? (
        <Link
          to="/failure-log"
          className="inline-flex items-center gap-1 bg-rose-500/20 px-2 py-0.5 font-bold text-rose-100 hover:bg-rose-500/30"
          title="failures in the last 5 minutes"
        >
          <WarningIcon size={12} /> {failures} failure{failures === 1 ? '' : 's'}
        </Link>
      ) : (
        <span className="text-status-ok" title="no failures in the last 5 minutes">
          ✓ healthy
        </span>
      )}
    </div>
  )
}
