import { useState } from 'react'
import { api, withFreshAccess } from '../api/client'
import { upsertScheduledAction, type ScheduledActionRow } from '../cache/db'
import { activeAccount, useAccounts } from '../store/accounts'

type ActionKind = 'like' | 'repost' | 'follow'

interface FeedItem {
  post: {
    uri: string
    cid: string
    author: { did: string; handle: string }
    record: { text?: string }
  }
}

function newId(): string {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Engage — schedule a spaced-out batch of engagement (like / repost / follow)
 * toward an account, on top of the scheduler we already have. You pick a
 * handle, an action, a count and a spacing range; we queue each action into
 * scheduled_actions with runAt staggered across the range so the batch lands
 * gradually instead of all at once (gentler on rate limits). Each runs on the
 * active account with the usual token-refresh + failure-log behaviour.
 */
export function Engage() {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))
  const [target, setTarget] = useState('')
  const [kind, setKind] = useState<ActionKind>('like')
  const [count, setCount] = useState(20)
  const [minSpacingS, setMinSpacingS] = useState(45)
  const [maxSpacingS, setMaxSpacingS] = useState(180)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [report, setReport] = useState<string | null>(null)

  if (!acc) {
    return (
      <main className="mx-auto max-w-3xl p-4 text-sm text-ink-200">
        <div className="glass-tinted p-4">
          <h2 className="mb-1 text-base font-bold">engage · need an account</h2>
          <p className="text-ink-300">
            Sign in on the left rail first — Engage queues actions onto the
            active account.
          </p>
        </div>
      </main>
    )
  }

  async function previewAndQueue() {
    setBusy(true)
    setErr(null)
    setReport(null)
    const me = activeAccount()
    if (!me) {
      setBusy(false)
      setErr('no active account')
      return
    }
    if (minSpacingS < 0 || maxSpacingS < minSpacingS) {
      setBusy(false)
      setErr('invalid spacing range')
      return
    }
    try {
      const cleanTarget = target.replace(/^@/, '').trim()
      // Resolve handle → DID via getProfile.
      const profile = await withFreshAccess(me.id, () =>
        api.xrpc<{ did: string; handle: string }>({
          accountId: me.id,
          method: 'GET',
          path: `app.bsky.actor.getProfile?actor=${encodeURIComponent(cleanTarget)}`,
        }),
      )

      let queued = 0
      const baseTs = Date.now()
      let runAt = baseTs

      if (kind === 'follow') {
        const a: ScheduledActionRow = {
          id: newId(),
          accountDid: me.did,
          kind: 'follow',
          subject: profile.did,
          subjectCid: null,
          runAt,
          label: `engage · follow @${cleanTarget}`,
          status: 'pending',
          createdAt: baseTs,
          updatedAt: baseTs,
        }
        await upsertScheduledAction(a)
        queued = 1
      } else {
        // Pull recent posts from the target via the active account's session.
        const feed = await withFreshAccess(me.id, () =>
          api.xrpc<{ feed?: FeedItem[]; cursor?: string }>({
            accountId: me.id,
            method: 'GET',
            path: `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(profile.did)}&limit=${Math.min(100, Math.max(20, count))}`,
          }),
        )
        const posts = (feed.feed ?? []).filter(
          (it) => !it.post.record.text || true,
        )
        const target = posts.slice(0, count)
        for (const it of target) {
          const ts = Date.now()
          const a: ScheduledActionRow = {
            id: newId(),
            accountDid: me.did,
            kind,
            subject: it.post.uri,
            subjectCid: it.post.cid,
            runAt,
            label: `engage · ${kind} @${cleanTarget}`,
            status: 'pending',
            createdAt: ts,
            updatedAt: ts,
          }
          await upsertScheduledAction(a)
          queued += 1
          // Random spacing within the configured range, in ms.
          const gap = (minSpacingS + Math.random() * (maxSpacingS - minSpacingS)) * 1000
          runAt = Math.round(runAt + gap)
        }
      }
      setReport(
        `Queued ${queued} ${kind}${queued === 1 ? '' : 's'} on @${me.handle}, ` +
          `spaced ${minSpacingS}–${maxSpacingS}s. Watch /schedule for progress and /failure-log for any failures.`,
      )
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-3 p-4 text-sm">
      <div className="glass-tinted p-4">
        <h2 className="mb-1 text-base font-bold">engage</h2>
        <p className="text-ink-200">
          Queue a batch of likes / reposts (or a single follow) toward another
          account, spaced out over time so they land gradually instead of all
          at once — gentler on rate limits. Everything runs through the same
          scheduler — pause/cancel from{' '}
          <code className="font-mono">/schedule</code>, failures land in{' '}
          <code className="font-mono">/failure-log</code>.
        </p>
        <p className="mt-2 text-[11px] text-ink-400">
          Active account:{' '}
          <strong className="text-white">@{acc.handle}</strong> — switching
          accounts in the rail re-targets every future batch you queue.
        </p>
      </div>

      <div className="glass space-y-3 p-4">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
          target handle (or DID)
          <input
            className="glass-input"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="alice.bsky.social"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
            action
            <select
              className="glass-input"
              value={kind}
              onChange={(e) => setKind(e.target.value as ActionKind)}
            >
              <option value="like">like</option>
              <option value="repost">repost</option>
              <option value="follow">follow (single)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
            count {kind === 'follow' ? '(ignored)' : ''}
            <input
              type="number"
              min={1}
              max={200}
              className="glass-input"
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              disabled={kind === 'follow'}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
            spacing (s)
            <div className="flex gap-1">
              <input
                type="number"
                min={0}
                className="glass-input"
                value={minSpacingS}
                onChange={(e) => setMinSpacingS(Number(e.target.value))}
                title="min seconds between actions"
              />
              <input
                type="number"
                min={0}
                className="glass-input"
                value={maxSpacingS}
                onChange={(e) => setMaxSpacingS(Number(e.target.value))}
                title="max seconds between actions"
              />
            </div>
          </label>
        </div>

        {err ? (
          <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
            {err}
          </div>
        ) : null}
        {report ? (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
            {report}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="glass-button"
            onClick={previewAndQueue}
            disabled={busy || target.trim().length === 0}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
            }}
          >
            {busy ? 'queueing…' : 'queue batch'}
          </button>
        </div>
      </div>

      <div className="glass p-4 text-xs text-ink-300">
        <strong className="text-white">notes</strong>
        <ul className="mt-1 list-disc pl-4">
          <li>Runs on the active account only.</li>
          <li>
            Spacing is random within [min, max] seconds per action — wider
            ranges spread the batch further apart.
          </li>
          <li>
            If a target post is deleted before its scheduled action fires, the
            failure is logged with the PDS error and the queue keeps going.
          </li>
        </ul>
      </div>
    </main>
  )
}
