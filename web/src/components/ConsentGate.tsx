import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../store/auth'

/** Shown after sign-in when the user hasn't agreed to the current ToS +
 *  confirmed 18+. Blocks (can only agree or sign out). Records consent in
 *  D1 via the worker. Not shown while the backend is down. */
export function ConsentGate() {
  const user = useAuth((s) => s.user)
  const consentOk = useAuth((s) => s.consentOk)
  const backendDown = useAuth((s) => s.backendDown)
  const tosVersion = useAuth((s) => s.tosVersion)
  const agreeConsent = useAuth((s) => s.agreeConsent)
  const signOut = useAuth((s) => s.signOut)
  const navigate = useNavigate()
  const [over18, setOver18] = useState(false)
  const [agreeTos, setAgreeTos] = useState(false)
  const [agreePrivacy, setAgreePrivacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // Only gate a signed-in user who hasn't consented, and only when the
  // backend is actually enforcing.
  if (backendDown || !user || consentOk) return null

  const allChecked = over18 && agreeTos && agreePrivacy

  async function submit() {
    if (!over18 || !agreeTos || !agreePrivacy) return
    setBusy(true)
    setErr(null)
    const ok = await agreeConsent(true)
    setBusy(false)
    if (!ok) setErr('could not record consent — try again')
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4">
      <div
        className="glass w-full max-w-md p-5 text-sm"
        style={{
          background:
            'radial-gradient(620px 300px at 80% -25%, rgba(56,189,248,0.14), transparent 60%), linear-gradient(180deg,#0a1426,#0a1830)',
        }}
      >
        <h3 className="mb-1 text-base font-bold text-white">
          Before you continue
        </h3>
        <p className="mb-4 text-[12px] text-ink-300">
          BlueHelm includes adult-oriented and automation features. Confirm the
          following to continue.
        </p>

        <label className="mb-2 flex items-start gap-2 text-[12px] text-ink-100">
          <input
            type="checkbox"
            checked={over18}
            onChange={(e) => setOver18(e.target.checked)}
            className="mt-0.5"
          />
          <span>I am 18 years of age or older.</span>
        </label>
        <label className="mb-2 flex items-start gap-2 text-[12px] text-ink-100">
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
              className="text-[color:var(--accent-strong)] underline"
            >
              Terms of Service
            </button>{' '}
            {tosVersion ? (
              <span className="text-ink-500">(v{tosVersion})</span>
            ) : null}
            .
          </span>
        </label>
        <label className="mb-4 flex items-start gap-2 text-[12px] text-ink-100">
          <input
            type="checkbox"
            checked={agreePrivacy}
            onChange={(e) => setAgreePrivacy(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I have read the{' '}
            <button
              type="button"
              onClick={() => navigate('/privacy')}
              className="text-[color:var(--accent-strong)] underline"
            >
              Privacy Policy
            </button>
            .
          </span>
        </label>

        {err ? (
          <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-100">
            {err}
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!allChecked || busy}
            onClick={() => void submit()}
            className="flex-1 border border-[#41526e] bg-[#41526e] px-3 py-2 text-[13px] font-bold text-white hover:brightness-125 disabled:opacity-40"
          >
            {busy ? 'saving…' : 'Agree & continue'}
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="px-3 py-2 text-[11px] text-ink-400 hover:text-white"
          >
            sign out
          </button>
        </div>
      </div>
    </div>
  )
}
