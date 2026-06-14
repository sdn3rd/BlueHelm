import { useAccounts } from '../store/accounts'
import { useUI } from '../store/ui'
import { useTabs } from '../store/tabs'
import { useActivityState } from '../store/activityState'
import { useGroups } from '../store/groups'
import { useAiSettings } from '../store/aiSettings'
import { useAiFeed } from '../store/aiFeed'
import { useAuth } from '../store/auth'
import { useScheduler } from '../store/scheduler'
import { useAiOutput } from '../store/aiOutput'
import { api, withFreshAccess } from '../api/client'
import { registerSchedulerTask } from '../scheduler/registry'
import { runAction } from '../scheduler/runner'

/**
 * The shared "platform" the core injects into the remotely-loaded advanced
 * module at mount. This is the ENTIRE advanced surface in the public repo —
 * a contract + a builder that hands the advanced module the core's live
 * stores / services. No advanced feature code lives here.
 *
 * Mirror of bluehelm-advanced/src/runtime.ts — keep the two in lockstep.
 */
export interface AdvancedRuntime {
  useAccounts: typeof useAccounts
  useUI: typeof useUI
  useTabs: typeof useTabs
  useActivityState: typeof useActivityState
  useGroups: typeof useGroups
  useAiSettings: typeof useAiSettings
  useAiFeed: typeof useAiFeed
  useAuth: typeof useAuth
  useScheduler: typeof useScheduler
  useAiOutput: typeof useAiOutput
  api: typeof api
  withFreshAccess: typeof withFreshAccess
  runAction: typeof runAction
  registerSchedulerTask: typeof registerSchedulerTask
  navigate: (to: string) => void
  /** Worker API base (VITE_API_BASE) for custom endpoints like /api/admin. */
  apiBase: string
}

const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(
  /\/$/,
  '',
)

export function buildRuntime(navigate: (to: string) => void): AdvancedRuntime {
  return {
    useAccounts,
    useUI,
    useTabs,
    useActivityState,
    useGroups,
    useAiSettings,
    useAiFeed,
    useAuth,
    useScheduler,
    useAiOutput,
    api,
    withFreshAccess,
    runAction,
    registerSchedulerTask,
    navigate,
    apiBase: API_BASE,
  }
}
