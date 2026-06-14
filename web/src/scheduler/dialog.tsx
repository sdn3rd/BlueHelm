import { useState } from 'react'
import { upsertScheduledAction, type ScheduledActionRow } from '../cache/db'
import { activeAccount } from '../store/accounts'
import { ComposeDialog } from './compose'

type Kind = ScheduledActionRow['kind']

interface Props {
  open: boolean
  kind: Kind
  subject: string
  subjectCid?: string
  /** Defaults to "do this on @<active>". */
  label?: string
  /** When kind === 'reply', the parent's URI/cid + thread root + author
   *  preview text; passed straight through to ComposeDialog. */
  replyParentUri?: string
  replyParentCid?: string
  replyRootUri?: string
  replyRootCid?: string
  replyParentText?: string
  replyParentAuthorHandle?: string
  onClose: () => void
  onScheduled?: (action: ScheduledActionRow) => void
}

function newId(): string {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Modal dialog for the like / repost / follow buttons. Either fires the
 * action immediately (runAt = now) or queues it for later.
 */
export function ScheduleDialog({
  open,
  kind,
  subject,
  subjectCid,
  label,
  replyParentUri,
  replyParentCid,
  replyRootUri,
  replyRootCid,
  replyParentText,
  replyParentAuthorHandle,
  onClose,
  onScheduled,
}: Props) {
  // Reply / post → delegate to the rich Compose dialog (text + media).
  if (open && (kind === 'reply' || kind === 'post')) {
    return (
      <ComposeDialog
        open
        replyParentUri={kind === 'reply' ? (replyParentUri ?? subject) : undefined}
        replyParentCid={kind === 'reply' ? (replyParentCid ?? subjectCid ?? undefined) : undefined}
        replyRootUri={kind === 'reply' ? replyRootUri : undefined}
        replyRootCid={kind === 'reply' ? replyRootCid : undefined}
        replyParentText={replyParentText}
        replyParentAuthorHandle={replyParentAuthorHandle}
        onClose={onClose}
        onScheduled={onScheduled}
      />
    )
  }
  const [whenIso, setWhenIso] = useState(() => {
    const d = new Date(Date.now() + 10 * 60_000)
    d.setSeconds(0, 0)
    return d.toISOString().slice(0, 16) // local-style yyyy-MM-ddThh:mm
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  async function enqueue(when: number) {
    const acc = activeAccount()
    if (!acc) {
      setError('no active account — sign in first')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const ts = Date.now()
      const row: ScheduledActionRow = {
        id: newId(),
        accountDid: acc.did,
        kind,
        subject,
        subjectCid: subjectCid ?? null,
        runAt: when,
        label,
        status: 'pending',
        createdAt: ts,
        updatedAt: ts,
      }
      await upsertScheduledAction(row)
      onScheduled?.(row)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="glass w-full max-w-sm p-4 text-sm">
        <h3 className="mb-2 text-base font-bold">
          {kind === 'like'
            ? 'Like — now or later?'
            : kind === 'repost'
              ? 'Repost — now or later?'
              : kind === 'follow'
                ? 'Follow — now or later?'
                : kind === 'unfollow'
                  ? 'Unfollow — now or later?'
                  : '— now or later?'}
        </h3>
        <p className="mb-3 break-all text-[11px] text-ink-400">{subject}</p>

        {error ? (
          <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
            {error}
          </div>
        ) : null}

        <label className="mb-3 flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
          schedule for
          <input
            type="datetime-local"
            className="glass-input"
            value={whenIso}
            onChange={(e) => setWhenIso(e.target.value)}
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="glass-button"
            onClick={() => enqueue(Date.now())}
            disabled={busy}
          >
            do it now
          </button>
          <button
            type="button"
            className="glass-button glass-button--accent"
            onClick={() => {
              const t = new Date(whenIso).getTime()
              if (Number.isNaN(t)) {
                setError('invalid date/time')
                return
              }
              enqueue(t)
            }}
            disabled={busy}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
            }}
          >
            schedule
          </button>
          <button type="button" className="glass-button" onClick={onClose} disabled={busy}>
            cancel
          </button>
        </div>
      </div>
    </div>
  )
}
