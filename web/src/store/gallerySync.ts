import { useEffect } from 'react'
import { api, withFreshAccess } from '../api/client'
import { useAccounts } from './accounts'
import { useTabs } from './tabs'
import { useActivityState } from './activityState'

interface NotifAuthor {
  did: string
  handle: string
  displayName?: string | null
  avatar?: string | null
}
interface Notif {
  author: NotifAuthor
  indexedAt: string
}

const POLL_MS = 60_000

/**
 * The gallery registry is no longer hand-curated ("watching"). Instead we
 * seed it from live signals: the people in your recent notifications (anyone
 * engaging with the active account) and any actors already surfaced in the
 * activity snapshot. Dismissing a tile (✕) suppresses re-adding. This runs
 * once from the app shell.
 */
async function syncOnce(accountId: string): Promise<void> {
  const autoAdd = useTabs.getState().autoAdd
  // 1) notifications → engaging actors
  try {
    const r = await withFreshAccess(accountId, () =>
      api.xrpc<{ notifications?: Notif[] }>({
        accountId,
        method: 'GET',
        path: 'app.bsky.notification.listNotifications?limit=50',
      }),
    )
    for (const n of r.notifications ?? []) {
      if (!n.author?.handle) continue
      autoAdd({
        handle: n.author.handle,
        did: n.author.did,
        displayName: n.author.displayName ?? null,
        avatar: n.author.avatar ?? null,
      })
    }
  } catch {
    /* offline / expired session — leave the registry as-is */
  }
  // 2) actors already present in the activity snapshot (handles only)
  const items = useActivityState.getState().items
  const seen = new Set<string>()
  for (const it of items) {
    const h = (it as { fromHandle?: string }).fromHandle
    if (!h || seen.has(h)) continue
    seen.add(h)
    autoAdd({ handle: h })
  }
}

/** Hook: keep the gallery registry seeded from notifications + activity for
 *  the active account, on mount and on a 60s timer. */
export function useGallerySync(): void {
  const activeId = useAccounts((s) => s.activeId)
  useEffect(() => {
    if (!activeId) return
    let alive = true
    const tick = () => {
      if (alive) void syncOnce(activeId)
    }
    tick()
    const id = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [activeId])
}
