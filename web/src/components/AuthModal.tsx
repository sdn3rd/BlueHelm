import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../store/auth'
import { HelmMark } from './Brand'

/** Centered sign-in overlay. Opened via useAuth.authOpen. Four providers —
 *  Bluesky verifies the active account's session inline; Google/Yandex/Apple
 *  bounce through the worker's OAuth redirect. */
export function AuthModal() {
  const open = useAuth((s) => s.authOpen)
  const setOpen = useAuth((s) => s.setAuthOpen)
  const dismiss = useAuth((s) => s.dismissPrompt)
  const signInOAuth = useAuth((s) => s.signInOAuth)
  const signInBluesky = useAuth((s) => s.signInBluesky)
  const agreeConsent = useAuth((s) => s.agreeConsent)
  const backendDown = useAuth((s) => s.backendDown)
  const configured = useAuth((s) => s.providers)
  const tosVersion = useAuth((s) => s.tosVersion)
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // Consent collected up front, before any OAuth redirect — same 3 boxes the
  // ConsentGate uses.
  const [over18, setOver18] = useState(false)
  const [agreeTos, setAgreeTos] = useState(false)
  const [agreePrivacy, setAgreePrivacy] = useState(false)
  const allChecked = over18 && agreeTos && agreePrivacy

  if (!open) return null

  // Only offer providers the worker actually has configured (Bluesky is
  // always available). Keeps Apple/Google/Yandex hidden until their creds
  // are set, so there are no dead buttons.
  const providers = (
    [
      { key: 'bluesky', label: 'Continue with Bluesky' },
      { key: 'google', label: 'Continue with Google' },
      { key: 'yandex', label: 'Continue with Yandex' },
      { key: 'apple', label: 'Continue with Apple' },
    ] as { key: 'bluesky' | 'google' | 'yandex' | 'apple'; label: string }[]
  ).filter((p) => configured[p.key])

  async function pick(key: 'bluesky' | 'google' | 'yandex' | 'apple') {
    setErr(null)
    if (!allChecked) {
      setErr('Confirm you are 18+ and agree to the Terms and Privacy Policy first.')
      return
    }
    if (key === 'bluesky') {
      setBusy(key)
      const e = await signInBluesky()
      if (e) {
        setBusy(null)
        setErr(e)
        return
      }
      // session created → record the consent the user just gave
      await agreeConsent(true)
      setBusy(null)
      setOpen(false)
      return
    }
    // OAuth leaves the page — remember the agreement so it's recorded on
    // return (see auth.init), no second prompt.
    localStorage.setItem('bluehelm:pending-consent', '1')
    signInOAuth(key)
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
      onClick={() => dismiss()}
    >
      <div
        className="glass w-full max-w-lg max-h-[92vh] overflow-y-auto p-6 text-sm sm:max-w-xl lg:max-w-2xl"
        style={{
          background:
            'radial-gradient(700px 340px at 80% -25%, rgba(56,189,248,0.16), transparent 60%), linear-gradient(180deg,#0a1426,#0a1830)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center gap-2.5">
          <span
            className="grid place-items-center"
            style={{ filter: 'drop-shadow(0 0 14px rgba(56,189,248,0.4))' }}
          >
            <HelmMark size={34} />
          </span>
          <h3 className="text-xl font-bold sm:text-2xl">
            <span className="text-ink-100">Sign in to Blue</span>
            <span className="text-signal">Helm</span>
          </h3>
        </div>
        <p className="mb-4 text-[13px] text-ink-400 sm:text-sm">
          Unlocks automation and new features. Confirm the three below, then
          choose how to sign in.
        </p>

        {/* consent — required before any provider (incl. Google OAuth) */}
        <div className="mb-4 flex flex-col gap-2 rounded-xl border border-white/10 bg-black/20 p-3">
          <label className="flex items-start gap-2 text-[12px] text-ink-100">
            <input
              type="checkbox"
              checked={over18}
              onChange={(e) => setOver18(e.target.checked)}
              className="mt-0.5"
            />
            <span>I am 18 years or older.</span>
          </label>
          <label className="flex items-start gap-2 text-[12px] text-ink-100">
            <input
              type="checkbox"
              checked={agreeTos}
              onChange={(e) => setAgreeTos(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I agree to the{' '}
              <button
                type="button"
                onClick={() => navigate('/tos')}
                className="underline hover:text-white"
              >
                Terms
              </button>
              {tosVersion ? (
                <span className="text-ink-500"> (v{tosVersion})</span>
              ) : null}
              .
            </span>
          </label>
          <label className="flex items-start gap-2 text-[12px] text-ink-100">
            <input
              type="checkbox"
              checked={agreePrivacy}
              onChange={(e) => setAgreePrivacy(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I agree to the{' '}
              <button
                type="button"
                onClick={() => navigate('/privacy')}
                className="underline hover:text-white"
              >
                Privacy Policy
              </button>
              .
            </span>
          </label>
        </div>

        {backendDown ? (
          <div className="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
            The accounts backend isn't switched on yet — sign-in will work once
            it's provisioned.
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          {providers.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => void pick(p.key)}
              disabled={!!busy || !allChecked}
              title={allChecked ? p.label : 'Confirm the three boxes above first'}
              className="flex items-center justify-center gap-2 border border-white/15 bg-white/5 px-3 py-2 text-[13px] font-semibold text-white hover:bg-white/10 disabled:opacity-50"
            >
              {busy === p.key ? 'signing in…' : p.label}
            </button>
          ))}
        </div>

        {err ? (
          <div className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-100">
            {err}
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => dismiss()}
          className="mt-4 w-full text-center text-[11px] text-ink-400 hover:text-white"
        >
          continue without signing in
        </button>

        <div className="mt-2 text-center text-[11px] text-ink-500">
          <button
            type="button"
            onClick={() => navigate('/tos')}
            className="underline hover:text-ink-300"
          >
            Terms
          </button>
          {' · '}
          <button
            type="button"
            onClick={() => navigate('/privacy')}
            className="underline hover:text-ink-300"
          >
            Privacy
          </button>
        </div>

        <div className="mt-5 border-t border-white/10 pt-4 text-center">
          <button
            type="button"
            onClick={() => navigate('/faq')}
            className="text-sm font-semibold text-[color:var(--accent-strong)] hover:brightness-125 sm:text-base"
          >
            What is BlueHelm? Read the FAQ →
          </button>
          <p className="mt-1 text-[12px] text-ink-500">
            Auto-updating gallery of Bluesky · your data stays on your device.
          </p>
        </div>
      </div>
    </div>
  )
}
