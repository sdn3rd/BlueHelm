import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useUI } from '../store/ui'
import { AccountWizard } from './AccountWizard'

/**
 * Centered "add account" overlay — runs the app-password-only AccountWizard
 * for everyone (no sign-in required to add a Bluesky account). Stays open
 * after each add so the operator can add as many as they want; the wizard's
 * Done closes. The account-CREATION power tools live on /login for signed-in
 * operators only.
 */
export function AddAccountModal() {
  const open = useUI((s) => s.addAccountOpen)
  const setOpen = useUI((s) => s.setAddAccountOpen)

  // Close on Escape.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/75 p-4 sm:p-8"
      onClick={() => setOpen(false)}
    >
      <div
        className="overlay-panel relative my-4 w-full max-w-lg"
        style={{ background: '#0a1830' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sticky top-0 z-10 flex items-center justify-between px-4 py-2"
          style={{ background: '#102341' }}
        >
          <span className="text-[12px] font-bold uppercase tracking-wide text-white">
            add account
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-2 text-lg text-ink-300 hover:text-white"
            title="close"
          >
            ✕
          </button>
        </div>
        <div className="max-h-[82vh] overflow-y-auto">
          <AccountWizard onClose={() => setOpen(false)} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
