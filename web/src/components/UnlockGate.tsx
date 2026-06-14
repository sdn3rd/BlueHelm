import type { ReactNode } from 'react'
import { useAuth, useUnlocked } from '../store/auth'

/** Wraps a gated feature (affinity / automation / add-account). Renders its
 *  children when the visitor is unlocked (signed in + 18+/ToS, OR the auth
 *  backend isn't provisioned yet). Otherwise shows a compact sign-in prompt
 *  that opens the auth modal. */
export function UnlockGate({
  feature,
  children,
}: {
  feature: string
  children: ReactNode
}) {
  const unlocked = useUnlocked()
  const user = useAuth((s) => s.user)
  const setAuthOpen = useAuth((s) => s.setAuthOpen)

  if (unlocked) return <>{children}</>

  return (
    <div className="m-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-center text-sm">
      <div className="mb-1 text-[12px] font-bold text-white">
        🔒 {feature} is locked
      </div>
      <p className="mx-auto mb-3 max-w-xs text-[11px] text-ink-400">
        Sign in and confirm you're 18+ to unlock {feature}.
      </p>
      <button
        type="button"
        onClick={() => setAuthOpen(true)}
        className="border border-[#41526e] bg-[#41526e] px-3 py-1.5 text-[12px] font-bold text-white hover:brightness-125"
      >
        {user ? 'finish setup' : 'sign in'}
      </button>
    </div>
  )
}
