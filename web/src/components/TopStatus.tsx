import { useEffect, useState } from 'react'
import { useAccounts } from '../store/accounts'
import { useScheduler } from '../store/scheduler'
import { listManifests, listScheduledActions } from '../cache/db'

const TICK_MS = 30_000

/**
 * Compact scheduler + cache health for the top command bar — replaces the
 * old always-on bottom status strip. The acting-as account and the failures
 * chip already live in the bar, so this only carries the unique bits:
 * scheduler heartbeat / next-tick / queued, and cache completeness. Hidden
 * on narrow screens so it never crowds the tabs.
 */
export function TopStatus() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const lastTick = useScheduler((s) => s.lastTickAt)
  const [now, setNow] = useState(() => Date.now())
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
        const pend = acc
          ? await listScheduledActions(acc.did, 'pending')
          : []
        if (!alive) return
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
        /* best-effort */
      }
    }
    void tick()
    const id = setInterval(tick, 5000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [acc?.id, acc?.handle, acc?.did])

  const nextTick = lastTick
    ? Math.max(0, Math.ceil((lastTick + TICK_MS - now) / 1000))
    : null
  const schedulerAlive = lastTick > 0 && now - lastTick < TICK_MS * 3

  return (
    <div className="hidden shrink-0 items-center gap-2 px-2 text-[10px] text-ink-400 lg:flex">
      <span
        title={
          schedulerAlive ? 'scheduler running' : 'scheduler has not ticked'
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
        {nextTick != null ? `~${nextTick}s` : 'idle'}
      </span>
      {cache && cache.total > 0 ? (
        <span title="collections with a completed full-cache walk">
          cache{' '}
          <strong
            className={
              cache.complete === cache.total
                ? 'text-status-ok'
                : 'text-status-warn'
            }
          >
            {cache.complete}/{cache.total}
          </strong>
        </span>
      ) : null}
    </div>
  )
}
