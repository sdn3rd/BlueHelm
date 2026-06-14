import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, withFreshAccess } from '../api/client'
import { RefreshIcon } from '../components/Icons'
import { useAccounts } from '../store/accounts'
import { RelativeTime } from '../components/RelativeTime'

interface Notif {
  uri: string
  cid: string
  author: { did: string; handle: string; displayName?: string; avatar?: string }
  reason: string
  reasonSubject?: string
  record?: { text?: string }
  isRead: boolean
  indexedAt: string
}

const REASON_GLYPH: Record<string, string> = {
  like: '♡',
  repost: '↻',
  follow: '⊕',
  mention: '@',
  reply: '💬',
  quote: '❝',
  'starterpack-joined': '★',
}

const REASON_LABEL: Record<string, string> = {
  like: 'liked your post',
  repost: 'reposted your post',
  follow: 'followed you',
  mention: 'mentioned you',
  reply: 'replied to you',
  quote: 'quoted your post',
  'starterpack-joined': 'joined your starter pack',
}

function NAvatar({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="h-8 w-8 shrink-0 bg-gradient-to-br from-sky-500/35 to-violet-500/35" />
    )
  }
  return (
    <img
      src={src}
      alt=""
      className="h-8 w-8 shrink-0 object-cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

function rkeyOf(uri?: string): string | null {
  if (!uri) return null
  const m = uri.match(/^at:\/\/[^/]+\/[^/]+\/([^/]+)$/)
  return m ? m[1] : null
}

export function Notifications() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const navigate = useNavigate()
  const [items, setItems] = useState<Notif[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function load() {
    if (!acc) return
    setBusy(true)
    setErr(null)
    try {
      const r = await withFreshAccess(acc.id, () =>
        api.xrpc<{ notifications?: Notif[] }>({
          accountId: acc.id,
          method: 'GET',
          path: 'app.bsky.notification.listNotifications?limit=50',
        }),
      )
      setItems(r.notifications ?? [])
      // Best-effort mark-seen so the bell badge clears.
      await withFreshAccess(acc.id, () =>
        api.xrpc({
          accountId: acc.id,
          method: 'POST',
          path: 'app.bsky.notification.updateSeen',
          body: { seenAt: new Date().toISOString() },
        }),
      ).catch(() => undefined)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acc?.id])

  function openNotif(n: Notif) {
    // follow → author profile; everything else → the subject thread when
    // we can resolve it, else the author.
    const subject = n.reason === 'follow' ? undefined : n.reasonSubject ?? n.uri
    const rk = rkeyOf(subject)
    if (rk && n.reason !== 'follow') {
      navigate(`/post/${encodeURIComponent(n.author.handle)}/${rk}`)
      return
    }
    navigate(`/profile/${encodeURIComponent(n.author.handle)}`)
  }

  if (!acc) {
    return (
      <main className="w-full p-4 text-sm text-ink-200">
        sign in to see notifications.
      </main>
    )
  }

  return (
    <main className="w-full space-y-3 p-4">
      <header className="flex items-center gap-2">
        <h1 className="text-lg font-bold text-white">Notifications</h1>
        <span className="text-xs text-ink-400">for @{acc.handle}</span>
        <button
          type="button"
          className="glass-button ml-auto inline-flex items-center gap-1 text-xs"
          onClick={() => void load()}
          disabled={busy}
        >
          {busy ? (
            '⟳ loading…'
          ) : (
            <>
              <RefreshIcon size={12} /> refresh
            </>
          )}
        </button>
      </header>

      {err ? (
        <div className="surface-tool px-3 py-2 text-xs text-rose-100">{err}</div>
      ) : null}
      {!busy && items.length === 0 ? (
        <div className="surface-tool p-3 text-xs text-ink-300">
          no notifications.
        </div>
      ) : null}

      <div className="flex flex-col gap-px">
        {items.map((n) => (
          <button
            key={n.uri + n.reason}
            type="button"
            onClick={() => openNotif(n)}
            className={`surface-tool flex items-start gap-2 p-2 text-left text-xs hover:brightness-125 ${
              n.isRead ? 'opacity-70' : ''
            }`}
          >
            <span className="grid h-8 w-6 shrink-0 place-items-center text-sm text-signal">
              {REASON_GLYPH[n.reason] ?? '•'}
            </span>
            <NAvatar src={n.author.avatar} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-white">
                <strong>{n.author.displayName ?? '@' + n.author.handle}</strong>{' '}
                <span className="text-ink-300">
                  {REASON_LABEL[n.reason] ?? n.reason}
                </span>
              </div>
              <div className="truncate text-[10px] text-ink-400">
                @{n.author.handle}
              </div>
              {n.record?.text ? (
                <p className="mt-0.5 line-clamp-2 text-[11px] text-ink-200">
                  {n.record.text}
                </p>
              ) : null}
            </div>
            <RelativeTime
              iso={n.indexedAt}
              className="shrink-0 text-[10px] text-ink-500"
            />
            {!n.isRead ? (
              <span className="mt-1 h-2 w-2 shrink-0 bg-signal" aria-hidden />
            ) : null}
          </button>
        ))}
      </div>
    </main>
  )
}
