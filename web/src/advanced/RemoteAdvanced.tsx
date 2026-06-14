import * as HostReact from 'react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as HostReactDOMClient from 'react-dom/client'
import * as HostJsxRuntime from 'react/jsx-runtime'
import { useNavigate } from 'react-router-dom'
import Dexie from 'dexie'
import pkg from '../../package.json'
import { buildRuntime, type AdvancedRuntime } from './runtime'

/** Where the advanced module is served from (its own Cloudflare deployment).
 *  Empty = advanced features simply absent (the open-source build). A `?v=`
 *  cache-buster pinned to the app version guarantees a fresh module fetch
 *  after a deploy instead of a stale dynamic-import cache. */
const RAW_ADVANCED_URL = (import.meta.env.VITE_ADVANCED_URL as string | undefined) ?? ''
const ADVANCED_URL = RAW_ADVANCED_URL
  ? RAW_ADVANCED_URL + (RAW_ADVANCED_URL.includes('?') ? '&' : '?') + 'v=' + pkg.version
  : ''

/** Expose the host's singleton libraries on globalThis so the remote module
 *  (which aliases react/react-dom/dexie to shims that read these) shares ONE
 *  copy of each — two React instances throw "invalid hook call", two Dexie
 *  versions throw "Two different versions of Dexie loaded". MUST run before
 *  the module is imported. */
function exposeHostDeps(): void {
  const g = globalThis as Record<string, unknown>
  g.__BH_REACT = HostReact
  g.__BH_RDC = HostReactDOMClient
  g.__BH_JSX = HostJsxRuntime
  g.__BH_DEXIE = Dexie
}

/** Surfaces the advanced module can render — mirrors AdvancedView there. */
export type AdvancedView =
  | 'panel'
  | 'ai-campaigns'
  | 'auto-follow'
  | 'affinity'
  | 'ai'
  | 'admin'

interface RemoteModule {
  mount: (el: HTMLElement, rt: AdvancedRuntime, view?: AdvancedView) => void
  unmount: (el: HTMLElement) => void
  init?: (rt: AdvancedRuntime) => void
}

let modPromise: Promise<RemoteModule> | null = null
function loadModule(): Promise<RemoteModule> {
  if (!ADVANCED_URL) return Promise.reject(new Error('advanced module not configured'))
  if (!modPromise) {
    exposeHostDeps()
    modPromise = import(/* @vite-ignore */ ADVANCED_URL) as Promise<RemoteModule>
  }
  return modPromise
}

let inited = false
/**
 * Called once on host boot. Loads the advanced module (if configured) and lets
 * it register its scheduler tick (auto-follow + AI campaigns) with the core
 * runner — so none of that automation logic lives in the public core.
 */
export function ensureAdvancedInit(navigate: (to: string) => void): void {
  if (inited || !ADVANCED_URL) return
  inited = true
  loadModule()
    .then((m) => m.init?.(buildRuntime(navigate)))
    .catch(() => {
      /* advanced not available — core runs without automation */
    })
}

/**
 * Mounts the remotely-loaded advanced module into a host container, injecting
 * the core runtime. Renders `fallback` (or nothing) when the module isn't
 * configured / fails to load — so the open-source build degrades gracefully.
 */
export function RemoteAdvanced({
  view = 'panel',
  fallback,
  className = 'flex min-h-0 flex-1 flex-col',
}: {
  view?: AdvancedView
  fallback?: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const [failed, setFailed] = useState(!ADVANCED_URL)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!ADVANCED_URL) return
    const el = ref.current
    let mod: RemoteModule | null = null
    let alive = true
    loadModule()
      .then((m) => {
        if (!alive || !el) return
        mod = m
        m.mount(el, buildRuntime(navigate), view)
      })
      .catch((e) => {
        if (!alive) return
        console.error('[advanced] load/mount failed', e)
        setErrMsg(e instanceof Error ? e.message : String(e))
        setFailed(true)
      })
    return () => {
      alive = false
      try {
        if (el) mod?.unmount(el)
      } catch {
        /* ignore */
      }
    }
  }, [navigate, view])

  if (failed) {
    return (
      <>
        {fallback ?? (
          <div className="p-4 text-center text-[11px] text-ink-500">
            advanced features aren’t available.
            {errMsg ? (
              <span className="mt-1 block break-words text-[10px] text-rose-300">
                {errMsg}
              </span>
            ) : null}
          </div>
        )}
      </>
    )
  }
  return <div ref={ref} className={className} />
}

/** Full-page advanced view (for the /ai-campaigns + /auto-follow routes). */
export function RemoteAdvancedPage({ view }: { view: AdvancedView }) {
  return (
    <div className="min-h-screen bg-[#070d1c]">
      <RemoteAdvanced view={view} className="min-h-screen" />
    </div>
  )
}
