import { useNavigate } from 'react-router-dom'
import { AccountWizard } from '../components/AccountWizard'

/** Sign-in page — the focused app-password wizard. */
export function Login() {
  const nav = useNavigate()
  return (
    <main className="mx-auto max-w-md p-4">
      <AccountWizard onClose={() => nav('/')} />
    </main>
  )
}
