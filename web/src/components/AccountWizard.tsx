import { useState } from 'react'
import { api } from '../api/client'
import { hydrateAccount } from '../api/hydrateAccounts'
import { useAccounts } from '../store/accounts'
import { useAuth } from '../store/auth'
import { HelmMark } from './Brand'

/** Bluesky app passwords look like xxxx-xxxx-xxxx-xxxx (4×4 lowercase
 *  alphanumerics). We require this shape so a main password can't be
 *  entered by mistake. */
const APP_PW_RE = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i
const APP_PW_URL = 'https://bsky.app/settings/app-passwords'

type Step = 'intro' | 'create' | 'enter' | 'done'

/**
 * Focused, app-password-only add-account wizard. Used by AddAccountModal.
 * The app password is exchanged once for a session token and then dropped —
 * it is never stored or sent to our servers, and everything BlueHelm keeps
 * lives in your browser. Lets you add as many accounts as you like.
 */
export function AccountWizard({ onClose }: { onClose: () => void }) {
  const add = useAccounts((s) => s.add)
  const accounts = useAccounts((s) => s.accounts)
  // App-passwords only — except the signed-in admin, who may use any password.
  const isAdmin = useAuth((s) => s.isAdmin)

  const [step, setStep] = useState<Step>('intro')
  const [service, setService] = useState('https://bsky.social')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [authFactor, setAuthFactor] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [lastAdded, setLastAdded] = useState<string | null>(null)

  const pwOk = isAdmin
    ? password.trim().length >= 1
    : APP_PW_RE.test(password.trim())

  async function submit() {
    const pw = password.trim()
    if (!identifier.trim()) {
      setErr('enter your handle')
      return
    }
    if (!pw) {
      setErr('enter your app password')
      return
    }
    if (!isAdmin && !APP_PW_RE.test(pw)) {
      setErr(
        'that doesn’t look like an app password (xxxx-xxxx-xxxx-xxxx). Create one on Bluesky — never use your main password.',
      )
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const sess = await api.login({
        service,
        identifier: identifier.trim(),
        password: pw,
        authFactorToken: authFactor.trim() || undefined,
      })
      add({
        id: sess.did,
        did: sess.did,
        handle: sess.handle,
        service,
        accessJwt: sess.accessJwt,
        refreshJwt: sess.refreshJwt,
        displayName: null,
        avatar: null,
        addedAt: Date.now(),
      })
      void hydrateAccount(sess.did)
      // Drop the app password from memory the moment we have a session.
      setLastAdded(sess.handle)
      setPassword('')
      setIdentifier('')
      setAuthFactor('')
      setStep('done')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const LocalNote = (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] text-ink-300">
      🔒 <strong className="text-white">Everything stays on your device.</strong>{' '}
      Your accounts, cached posts, and settings live in your browser only — none
      of it is uploaded to our servers.
    </div>
  )

  return (
    <div className="relative overflow-hidden">
      {/* branded hero — cyan helm + glow on deep navy */}
      <div
        className="relative px-6 pb-4 pt-7 text-center"
        style={{
          background:
            'radial-gradient(680px 300px at 78% -36%, rgba(56,189,248,0.18), transparent 60%), linear-gradient(180deg,#0a1426,#0a1830)',
        }}
      >
        <div
          className="mx-auto mb-2 grid place-items-center"
          style={{
            filter: 'drop-shadow(0 0 18px rgba(56,189,248,0.35))',
          }}
        >
          <HelmMark size={step === 'intro' ? 64 : 36} />
        </div>
        <div
          className={
            step === 'intro'
              ? 'text-3xl font-extrabold tracking-tight'
              : 'text-base font-extrabold tracking-tight'
          }
        >
          <span className="text-ink-100">Blue</span>
          <span className="text-signal">Helm</span>
        </div>
        {step === 'intro' ? (
          <p className="mt-1 text-[13px] text-ink-400">
            The multi-account Bluesky control deck.
          </p>
        ) : null}
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(56,189,248,0.5), transparent)',
          }}
        />
      </div>

      <div className="space-y-4 p-5 text-sm">
      {step === 'intro' ? (
        <>
          <h2 className="text-center text-base font-bold text-white">
            Welcome aboard — add your Bluesky account
          </h2>
          {LocalNote}
          <p className="text-[13px] text-ink-300">
            BlueHelm signs in with an{' '}
            <strong className="text-white">app password</strong> — a revocable,
            limited credential. We never accept your main Bluesky password.
          </p>
          <p className="text-[13px] text-ink-300">
            Your app password is used <em>once</em> to fetch a session token,
            then discarded. It is never stored or sent to our servers.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setStep('create')}
              className="border border-[#41526e] bg-[#41526e] px-4 py-2 text-[13px] font-bold text-white hover:brightness-125"
            >
              Next →
            </button>
          </div>
        </>
      ) : null}

      {step === 'create' ? (
        <>
          <h2 className="text-lg font-bold text-white">Create an app password</h2>
          <ol className="ml-4 list-decimal space-y-1.5 text-[13px] text-ink-300">
            <li>
              Open{' '}
              <a
                href={APP_PW_URL}
                target="_blank"
                rel="noreferrer"
                className="text-[color:var(--accent-strong)] underline"
              >
                Bluesky → Settings → App Passwords
              </a>
              .
            </li>
            <li>
              Tap <strong className="text-white">Add App Password</strong>, name
              it <code className="rounded bg-white/10 px-1">BlueHelm</code>.
            </li>
            <li>
              Copy the generated password — it looks like{' '}
              <code className="rounded bg-white/10 px-1">xxxx-xxxx-xxxx-xxxx</code>
              .
            </li>
          </ol>
          <p className="text-[12px] text-amber-200">
            ⚠ Don't use your main password — only the app password works here.
          </p>
          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep('intro')}
              className="px-3 py-2 text-[12px] text-ink-400 hover:text-white"
            >
              ← back
            </button>
            <button
              type="button"
              onClick={() => setStep('enter')}
              className="border border-[#41526e] bg-[#41526e] px-4 py-2 text-[13px] font-bold text-white hover:brightness-125"
            >
              I have my app password →
            </button>
          </div>
        </>
      ) : null}

      {step === 'enter' ? (
        <>
          <h2 className="text-lg font-bold text-white">Sign in</h2>
          <label className="flex flex-col gap-1 text-[11px] uppercase tracking-widest text-ink-300">
            handle
            <input
              className="glass-input"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="alice.bsky.social"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] uppercase tracking-widest text-ink-300">
            app password
            <input
              type="password"
              className="glass-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="xxxx-xxxx-xxxx-xxxx"
              autoComplete="off"
            />
            <span className="text-[10px] normal-case tracking-normal text-ink-500">
              {password.trim().length === 0 ? (
                <>
                  need one?{' '}
                  <button
                    type="button"
                    onClick={() => setStep('create')}
                    className="text-[color:var(--accent-strong)] underline"
                  >
                    create an app password
                  </button>
                </>
              ) : isAdmin ? (
                <span className="text-emerald-300">✓ admin — any password accepted</span>
              ) : pwOk ? (
                <span className="text-emerald-300">✓ looks like an app password</span>
              ) : (
                <span className="text-amber-200">
                  must be an app password (xxxx-xxxx-xxxx-xxxx), not your main
                  password
                </span>
              )}
            </span>
          </label>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-[11px] text-ink-400 hover:text-white"
          >
            {showAdvanced ? '▾' : '▸'} advanced (service · 2FA)
          </button>
          {showAdvanced ? (
            <div className="space-y-2">
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-widest text-ink-300">
                service (PDS)
                <input
                  className="glass-input"
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-widest text-ink-300">
                2FA code (if enabled)
                <input
                  className="glass-input"
                  value={authFactor}
                  onChange={(e) => setAuthFactor(e.target.value)}
                />
              </label>
            </div>
          ) : null}

          <p className="text-[11px] text-ink-500">
            🔒 The app password is exchanged once for a session token, then
            dropped — never stored or uploaded.
          </p>

          {err ? (
            <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
              {err}
            </div>
          ) : null}

          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep('create')}
              className="px-3 py-2 text-[12px] text-ink-400 hover:text-white"
            >
              ← back
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !pwOk || !identifier.trim()}
              className="border border-[#41526e] bg-[#41526e] px-4 py-2 text-[13px] font-bold text-white hover:brightness-125 disabled:opacity-40"
            >
              {busy ? 'signing in…' : 'Add account'}
            </button>
          </div>
        </>
      ) : null}

      {step === 'done' ? (
        <>
          <h2 className="text-lg font-bold text-white">
            ✓ Added{lastAdded ? <> @{lastAdded}</> : null}
          </h2>
          <p className="text-[13px] text-ink-300">
            You're connected. {accounts.length} account
            {accounts.length === 1 ? '' : 's'} signed in. Add more if you like —
            each needs its own app password.
          </p>
          {LocalNote}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setErr(null)
                setStep('enter')
              }}
              className="border border-white/15 bg-white/5 px-4 py-2 text-[13px] font-semibold text-white hover:bg-white/10"
            >
              + add another
            </button>
            <button
              type="button"
              onClick={onClose}
              className="border border-[#41526e] bg-[#41526e] px-4 py-2 text-[13px] font-bold text-white hover:brightness-125"
            >
              Done
            </button>
          </div>
        </>
      ) : null}
      </div>
    </div>
  )
}
