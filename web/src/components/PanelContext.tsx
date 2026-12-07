import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import {
  useGalleryPrefs,
  type GalleryKind,
  type GallerySource,
  type Sensitivity,
} from '../store/galleryPrefs'
import { useActivityState, type ActivitySubTab } from '../store/activityState'
import { useFeedSource, type PinnedSource } from '../store/feedSource'
import { useAccounts } from '../store/accounts'
import { api } from '../api/client'
import { SearchIcon, RefreshIcon } from './Icons'
import { useTabs } from '../store/tabs'
import { useUserFilters, userFilterFor, ADULT_CATS } from '../store/userFilters'
import type { AdultCategory } from '../lib/embedMedia'
import { useAiSettings, type AiProvider } from '../store/aiSettings'
import { useAiFeed, aiFeedAgentId } from '../store/aiFeed'

/* ── shared section wrapper ── */
function Section({
  title,
  right,
  children,
}: {
  title: string
  right?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div>
      <div className="flex items-center px-3 pb-1 pt-3">
        <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-ink-500">
          {title}
        </span>
        {right ? <span className="ml-auto">{right}</span> : null}
      </div>
      <div className="px-2 pb-2">{children}</div>
    </div>
  )
}

function PanelAvatar({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <span className="h-6 w-6 shrink-0 bg-gradient-to-br from-sky-500/35 to-violet-500/35" />
    )
  }
  return (
    <img
      src={src}
      alt=""
      className="h-6 w-6 shrink-0 object-cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

/* ── kind / sensitivity / cols / overlap filters (feed + gallery) ── */
const KIND_LABEL: Record<GalleryKind, string> = {
  txt: 'text',
  img: 'image',
  vid: 'video',
}
const CAT_LABEL: Record<AdultCategory, string> = {
  suggestive: 'suggestive',
  nudity: 'nudity',
  porn: 'porn',
  graphic: 'graphic',
}

export function FilterControls({
  showOverlap = true,
  scopeHandle,
}: {
  showOverlap?: boolean
  /** When set, txt/img/vid + sfw/nsfw edit THIS user's saved filters
   *  (per-user); otherwise they edit the global feed filters. */
  scopeHandle?: string
}) {
  const columns = useGalleryPrefs((s) => s.columns)
  const setColumns = useGalleryPrefs((s) => s.setColumns)
  const overlapWindowMs = useGalleryPrefs((s) => s.overlapWindowMs)
  const setOverlapWindow = useGalleryPrefs((s) => s.setOverlapWindow)
  // global filters (feed)
  const gKinds = useGalleryPrefs((s) => s.kinds)
  const gToggleKind = useGalleryPrefs((s) => s.toggleKind)
  const gSfw = useActivityState((s) => s.sfw)
  const gSetSfw = useActivityState((s) => s.setSfw)
  const gAdultCats = useActivityState((s) => s.adultCats)
  const gSetAdultCat = useActivityState((s) => s.setAdultCat)
  // per-user filters (activity gallery)
  const filters = useUserFilters((s) => s.filters)
  const uToggleKind = useUserFilters((s) => s.toggleKind)
  const uSetSfw = useUserFilters((s) => s.setSfw)
  const uSetAdultCat = useUserFilters((s) => s.setAdultCat)
  const clearAll = useUserFilters((s) => s.clearAll)
  const overrideCount = Object.keys(filters).length

  const uf = scopeHandle ? userFilterFor(filters, scopeHandle) : null
  const kinds = uf ? uf.kinds : gKinds
  const sfw = uf ? uf.sfw : gSfw
  const adultCats = uf ? uf.adultCats : gAdultCats
  const nothingShows = !sfw && !adultCats.suggestive && !adultCats.nudity && !adultCats.porn && !adultCats.graphic
  const toggleKind = (k: GalleryKind) =>
    scopeHandle ? uToggleKind(scopeHandle, k) : gToggleKind(k)
  const setSfw = (v: boolean) => (scopeHandle ? uSetSfw(scopeHandle, v) : gSetSfw(v))
  const setAdultCat = (cat: AdultCategory, v: boolean) =>
    scopeHandle ? uSetAdultCat(scopeHandle, cat, v) : gSetAdultCat(cat, v)

  const pill = (on: boolean) =>
    clsx('px-2 py-1 text-[11px]', on ? 'block-active' : 'surface-inset text-ink-300')
  return (
    <Section title={scopeHandle ? `filters · @${scopeHandle}` : 'filters · all accounts'}>
      {!scopeHandle ? (
        <div className="mb-1 text-[9px] text-ink-400">
          applies to every account — ✎ a user in the list below to override
          just that one.
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-1">
        {(['txt', 'img', 'vid'] as GalleryKind[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => toggleKind(k)}
            className={pill(kinds.includes(k))}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-2 gap-1">
        <button type="button" onClick={() => setSfw(!sfw)} className={pill(sfw)}>
          sfw
        </button>
        <button
          type="button"
          onClick={() => {
            // "18+" master toggle: off → all categories off; on → all on.
            const turnOn = !(adultCats.suggestive || adultCats.nudity || adultCats.porn || adultCats.graphic)
            for (const c of ADULT_CATS) setAdultCat(c, turnOn)
          }}
          className={pill(adultCats.suggestive || adultCats.nudity || adultCats.porn || adultCats.graphic)}
          title="18+ — toggles all adult categories"
        >
          18+
        </button>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-1">
        {ADULT_CATS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setAdultCat(c, !adultCats[c])}
            className={pill(adultCats[c])}
          >
            {CAT_LABEL[c]}
          </button>
        ))}
      </div>
      {nothingShows ? (
        <div className="mt-1 text-[10px] text-amber-300">all off — nothing shows</div>
      ) : null}
      {!scopeHandle && overrideCount > 0 ? (
        <button
          type="button"
          onClick={clearAll}
          className="mt-1 w-full surface-inset px-2 py-1 text-[10px] text-ink-300 hover:bg-white/10 hover:text-white"
          title="drop every per-account override so all accounts follow this filter"
        >
          ↺ reset {overrideCount} per-account override{overrideCount === 1 ? '' : 's'}
        </button>
      ) : null}
      {showOverlap ? (
        <div className="mt-1 flex items-center gap-2">
          <span className="w-12 text-[11px] text-ink-400">overlap</span>
          <input
            type="range"
            min={2000}
            max={60000}
            step={1000}
            value={overlapWindowMs}
            onChange={(e) => setOverlapWindow(parseInt(e.target.value, 10))}
            className="flex-1"
            style={{ accentColor: '#facc15' }}
            aria-label="overlap window"
          />
          <span className="w-8 text-right text-[11px] tabular-nums text-white">
            {Math.round(overlapWindowMs / 1000)}s
          </span>
        </div>
      ) : null}
    </Section>
  )
}

/* ── feed sources (Following / Discover / Likes / pins) + range ── */
/** Minimal feed-generator shape from app.bsky.unspecced.getPopularFeedGenerators. */
interface FeedGen {
  uri: string
  displayName?: string
  creator?: { handle?: string }
  likeCount?: number
}

export function FeedSourceList() {
  const source = useFeedSource((s) => s.source)
  const setSource = useFeedSource((s) => s.setSource)
  const days = useFeedSource((s) => s.days)
  const setDays = useFeedSource((s) => s.setDays)
  const refresh = useFeedSource((s) => s.refresh)
  const pinned = useFeedSource((s) => s.pinned)
  const pinBusy = useFeedSource((s) => s.pinBusy)
  const pinErr = useFeedSource((s) => s.pinErr)
  const added = useFeedSource((s) => s.added)
  const addSource = useFeedSource((s) => s.addSource)
  const removeAdded = useFeedSource((s) => s.removeAdded)
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === s.activeId))

  // Search bsky's feed generators to add new sources (debounced).
  const [q, setQ] = useState('')
  const [results, setResults] = useState<FeedGen[]>([])
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setResults([])
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const id = setTimeout(async () => {
      try {
        const r = await api.appView<{ feeds?: FeedGen[] }>({
          path: `app.bsky.unspecced.getPopularFeedGenerators?limit=20&query=${encodeURIComponent(term)}`,
          accountDid: acc?.did,
        })
        if (!cancelled) setResults(r.feeds ?? [])
      } catch {
        if (!cancelled) setResults([])
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(id)
    }
  }, [q, acc?.did])

  const isActiveFeed = (uri: string) =>
    (source.kind === 'feed' || source.kind === 'list') && source.uri === uri

  const Row = ({
    active,
    onClick,
    glyph,
    label,
  }: {
    active: boolean
    onClick: () => void
    glyph: string
    label: string
  }) => (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px]',
        active ? 'block-active' : 'text-ink-200 hover:bg-white/5',
      )}
    >
      <span className="w-4 shrink-0 text-center">{glyph}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )

  return (
    <>
      <Section title="sources">
        <Row
          active={source.kind === 'following'}
          onClick={() => setSource({ kind: 'following' })}
          glyph="⌂"
          label="Following"
        />
        <Row
          active={source.kind === 'discovery'}
          onClick={() => setSource({ kind: 'discovery' })}
          glyph="✦"
          label="Discover"
        />
        <Row
          active={source.kind === 'likes'}
          onClick={() => setSource({ kind: 'likes' })}
          glyph="♡"
          label="Likes"
        />
        {pinBusy ? (
          <div className="px-2 py-1 text-[10px] text-ink-500">loading pinned feeds…</div>
        ) : null}
        {pinErr ? (
          <div className="px-2 py-1 text-[10px] text-rose-300">pins failed: {pinErr}</div>
        ) : null}
        {!pinBusy && !pinErr && pinned.length === 0 ? (
          <div className="px-2 py-1 text-[10px] text-ink-500">
            no pinned feeds — pin some on bsky.app
          </div>
        ) : null}
        {pinned.map((p) => (
          <Row
            key={p.uri}
            active={isActiveFeed(p.uri)}
            onClick={() => setSource({ kind: p.kind, uri: p.uri, name: p.name })}
            glyph={p.kind === 'list' ? '≣' : '⌘'}
            label={p.name}
          />
        ))}
        {/* locally added feeds (searched in below) — each removable */}
        {added.map((p) => (
          <div key={p.uri} className="flex items-center">
            <button
              type="button"
              onClick={() => setSource({ kind: p.kind, uri: p.uri, name: p.name })}
              className={clsx(
                'flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[12px]',
                isActiveFeed(p.uri) ? 'block-active' : 'text-ink-200 hover:bg-white/5',
              )}
            >
              <span className="w-4 shrink-0 text-center">⌘</span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
            </button>
            <button
              type="button"
              onClick={() => removeAdded(p.uri)}
              title="remove this feed from sources"
              className="px-2 py-1.5 text-ink-500 hover:text-rose-300"
            >
              ✕
            </button>
          </div>
        ))}
        {/* search + add new feeds */}
        <div className="mx-2 mb-1 mt-2 flex items-center gap-1.5 bg-[#0a1426] px-2">
          <SearchIcon size={12} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="search feeds to add…"
            className="w-full bg-transparent py-1 text-[11px] text-white outline-none placeholder:text-ink-500"
          />
        </div>
        {searching ? (
          <div className="px-2 py-1 text-[10px] text-ink-500">searching…</div>
        ) : null}
        {results.map((f) => {
          const has =
            added.some((x) => x.uri === f.uri) ||
            pinned.some((x) => x.uri === f.uri)
          return (
            <div
              key={f.uri}
              className="flex items-center gap-1 px-2 py-1 text-[12px]"
            >
              <span className="w-4 shrink-0 text-center text-ink-500">⌘</span>
              <span
                className="min-w-0 flex-1 truncate text-ink-300"
                title={f.creator?.handle ? `@${f.creator.handle}` : undefined}
              >
                {f.displayName ?? 'feed'}
              </span>
              <button
                type="button"
                disabled={has}
                onClick={() =>
                  addSource({
                    uri: f.uri,
                    name: f.displayName ?? 'feed',
                    kind: 'feed',
                  } as PinnedSource)
                }
                title={has ? 'already in sources' : 'add to sources'}
                className="px-1 text-[13px] text-[color:var(--accent-strong)] disabled:text-ink-600"
              >
                {has ? '✓' : '＋'}
              </button>
            </div>
          )
        })}
      </Section>
      <Section
        title="range"
        right={
          <button
            type="button"
            onClick={refresh}
            className="grid place-items-center text-ink-300 hover:text-white"
            title="re-pull this source from scratch"
          >
            <RefreshIcon size={13} />
          </button>
        }
      >
        <div className="flex flex-wrap gap-1">
          {[1, 2, 3, 7, 14].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={clsx(
                'px-2 py-0.5 text-[11px]',
                days === d ? 'block-active' : 'surface-inset text-ink-300',
              )}
            >
              {d}d
            </button>
          ))}
        </div>
      </Section>
    </>
  )
}

/* ── users list (vertical, scrollable) — single-select filters the gallery ── */
export function UsersList() {
  const tabs = useTabs((s) => s.tabs)
  const dismiss = useTabs((s) => s.dismiss)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const selectAllTabs = useActivityState((s) => s.selectAllTabs)
  const toggleTab = useActivityState((s) => s.toggleTab)
  const filterFocus = useActivityState((s) => s.filterFocus)
  const setFilterFocus = useActivityState((s) => s.setFilterFocus)
  const navigate = useNavigate()
  const allIncluded = excludedTabs.length === 0

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 pb-1 pt-3">
        <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-ink-500">
          users · {tabs.length}
        </span>
      </div>
      <button
        type="button"
        onClick={selectAllTabs}
        className={clsx(
          'mx-2 mb-1 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide',
          allIncluded
            ? 'block-active'
            : 'surface-inset text-ink-200 hover:bg-white/10 hover:text-white',
        )}
        title="show everyone in the gallery"
      >
        {allIncluded ? '◉ ' : '◯ '}all users
      </button>
      {tabs.length === 0 ? (
        <div className="px-3 py-2 text-[11px] text-ink-500">
          no watched accounts — search a handle in the top bar to add one.
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          {tabs.map((t) => {
            const included = !excludedTabs.includes(t.handle.toLowerCase())
            const focused = filterFocus?.toLowerCase() === t.handle.toLowerCase()
            return (
              <div
                key={t.handle}
                className={clsx(
                  'flex items-center gap-1 px-1 py-1.5',
                  !included && 'opacity-45',
                )}
                // Focused (whose filters you're editing) = a distinct
                // lighter blue; included-not-focused = grey; hidden = none.
                style={{
                  background: focused ? '#6a7aa0' : included ? '#41526e' : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => toggleTab(t.handle)}
                  className="shrink-0 px-1 text-[14px] leading-none text-white"
                  title={
                    included
                      ? 'showing in gallery — click to hide'
                      : 'hidden — click to show in gallery'
                  }
                >
                  {included ? '◉' : '◯'}
                </button>
                <button
                  type="button"
                  onClick={() => setFilterFocus(focused ? null : t.handle)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  title="click to edit this user's txt/img/video · sfw/nsfw filters"
                >
                  <PanelAvatar src={t.avatar} />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-white">
                    {t.displayName ?? '@' + t.handle}
                  </span>
                  {focused ? (
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-200">
                      ✎ editing
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/profile/${encodeURIComponent(t.handle)}`)}
                  className="shrink-0 px-1 text-[12px] text-ink-300 hover:text-ink-200"
                  title={`open @${t.handle}`}
                >
                  ↗
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(t.handle)}
                  className="shrink-0 px-1 text-[12px] text-ink-400 hover:text-rose-300"
                  title={`remove @${t.handle} from gallery + activity — search to add back (cache kept)`}
                >
                  ✕
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ── activity gallery: slice (sub-tab) + retention window + poll ── */
const SLICES: { key: ActivitySubTab; label: string }[] = [
  { key: 'combo', label: 'combo' },
  { key: 'posts', label: 'posts' },
  { key: 'reposts', label: 'reposts' },
  { key: 'replies', label: 'replies' },
  { key: 'likes', label: 'likes' },
  { key: 'overlap', label: 'overlap' },
]

function fmtWindow(h: number): string {
  if (h < 24) return `${h}h`
  if (h % 24 === 0) return `${h / 24}d`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

export function ActivityContext() {
  const subTab = useActivityState((s) => s.subTab)
  const setSubTab = useActivityState((s) => s.setSubTab)
  const windowHours = useActivityState((s) => s.windowHours)
  const setWindowHours = useActivityState((s) => s.setWindowHours)
  const pollIntervalSec = useActivityState((s) => s.pollIntervalSec)
  const setPollIntervalSec = useActivityState((s) => s.setPollIntervalSec)
  return (
    <>
      <Section title="slice">
        <div className="grid grid-cols-3 gap-1">
          {SLICES.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setSubTab(s.key)}
              className={clsx(
                'px-2 py-1 text-[11px]',
                subTab === s.key ? 'block-active' : 'surface-inset text-ink-300',
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </Section>
      <Section title="window">
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={1}
            max={720}
            step={1}
            value={windowHours}
            onChange={(e) => setWindowHours(parseInt(e.target.value, 10))}
            className="flex-1 accent-[color:var(--accent-strong)]"
            aria-label="retention window"
          />
          <span className="w-12 text-right text-[11px] tabular-nums text-white">
            {fmtWindow(windowHours)}
          </span>
        </div>
      </Section>
      <Section title="poll">
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={15}
            max={600}
            step={5}
            value={pollIntervalSec}
            onChange={(e) => setPollIntervalSec(parseInt(e.target.value, 10))}
            className="flex-1 accent-[color:var(--accent-strong)]"
            aria-label="poll interval"
          />
          <span className="w-10 text-right text-[11px] tabular-nums text-white">
            {pollIntervalSec}s
          </span>
        </div>
      </Section>
    </>
  )
}

/* ── AI feed: provider keys (4) + build ── */
const AI_PROVIDERS: { k: AiProvider; label: string }[] = [
  { k: 'openai', label: 'OpenAI' },
  { k: 'anthropic', label: 'Claude' },
  { k: 'xai', label: 'Grok' },
  { k: 'gemini', label: 'Gemini' },
]

export function AiFeedContext() {
  const agents = useAiSettings((s) => s.agents)
  const upsert = useAiSettings((s) => s.upsert)
  const selectedProvider = useAiFeed((s) => s.selectedProvider)
  const setProvider = useAiFeed((s) => s.setProvider)
  const triggerBuild = useAiFeed((s) => s.triggerBuild)
  const prompt = useAiFeed((s) => s.prompt)
  const setPrompt = useAiFeed((s) => s.setPrompt)
  const busy = useAiFeed((s) => s.busy)
  const agent = agents.find((a) => a.id === aiFeedAgentId(selectedProvider)) ?? null
  const hasKey = !!agent?.apiKey?.trim()
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')

  // Reset the inputs when the selected provider changes.
  useEffect(() => {
    setApiKey('')
    setModel(agent?.model ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProvider])

  function save() {
    const key = apiKey.trim()
    if (!key) return
    upsert({
      id: aiFeedAgentId(selectedProvider),
      name: `AI feed (${selectedProvider})`,
      provider: selectedProvider,
      apiKey: key,
      model: model.trim(),
      systemPrompt: '',
      cadenceMin: 0,
      enabled: true,
      createdAt: agent?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    })
    setApiKey('')
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <Section title="ai provider">
        <div className="grid grid-cols-2 gap-1">
          {AI_PROVIDERS.map((p) => {
            const keyed = agents.some(
              (a) => a.id === aiFeedAgentId(p.k) && a.apiKey.trim(),
            )
            return (
              <button
                key={p.k}
                type="button"
                onClick={() => setProvider(p.k)}
                className={clsx(
                  'flex items-center justify-center gap-1 px-2 py-1.5 text-[11px]',
                  selectedProvider === p.k
                    ? 'block-active'
                    : 'surface-inset text-ink-300',
                )}
              >
                {p.label}
                {keyed ? <span className="text-emerald-300">✓</span> : null}
              </button>
            )
          })}
        </div>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={hasKey ? 'key saved · replace…' : `${selectedProvider} API key`}
          className="glass-input mt-2 text-xs"
        />
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="model (optional)"
          className="glass-input mt-1 text-xs"
        />
        <button
          type="button"
          onClick={save}
          disabled={!apiKey.trim()}
          className="mt-2 w-full bg-[#41526e] px-2 py-1.5 text-[11px] font-bold text-white hover:brightness-125 disabled:opacity-50"
        >
          save key
        </button>
        <p className="mt-1 text-[10px] text-ink-500">
          Keys stay in this browser. ✓ = key saved.
        </p>
      </Section>
      <Section title="build">
        <label className="mb-1 block text-[10px] uppercase tracking-widest text-ink-400">
          what are you looking for? (optional)
        </label>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="e.g. cyberpunk art & synthwave · trans memes · indie game devs · birds of the PNW"
          className="glass-input min-h-[64px] resize-y text-xs"
        />
        {prompt.trim() ? (
          <button
            type="button"
            onClick={() => setPrompt('')}
            className="mt-1 text-[10px] text-ink-500 underline hover:text-ink-300"
          >
            clear — use my likes/likers/tags instead
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => triggerBuild()}
          disabled={!hasKey || busy}
          className="mt-2 w-full bg-[#41526e] px-2 py-2 text-[11px] font-bold text-white hover:brightness-125 disabled:opacity-50"
        >
          {busy
            ? 'building…'
            : hasKey
              ? prompt.trim()
                ? '✦ build feed around this'
                : '✦ build / rebuild feed'
              : 'add a key above first'}
        </button>
        <p className="mt-1 text-[10px] text-ink-500">
          {prompt.trim()
            ? 'The AI finds matching accounts + hashtags and builds a feed around your description. Auto-refreshes after.'
            : 'Curates a gallery from your likes · likers · tags. Or describe a topic above.'}
        </p>
      </Section>
      {/* txt/img/video · sfw/nsfw filter the AI gallery (shared store). */}
      <FilterControls showOverlap={false} />
    </div>
  )
}

/* ── profile record-type + sensitivity (drives the profile gallery) ── */
const RECORD_PILLS: { key: GallerySource; label: string; glyph: string }[] = [
  { key: 'posts', label: 'posts', glyph: '▦' },
  { key: 'replies', label: 'replies', glyph: '↩' },
  { key: 'reposts', label: 'reposts', glyph: '↻' },
  { key: 'likes', label: 'likes', glyph: '♡' },
]

export function ProfileRecordList() {
  const enabled = useGalleryPrefs((s) => s.enabledSources)
  const toggleSource = useGalleryPrefs((s) => s.toggleSource)
  const sensitivity = useGalleryPrefs((s) => s.sensitivity)
  const setSensitivity = useGalleryPrefs((s) => s.setSensitivity)
  return (
    <>
      <Section title="record type">
        <div className="flex flex-col gap-1">
          {RECORD_PILLS.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => toggleSource(r.key)}
              className={clsx(
                'flex items-center gap-2 px-2 py-1.5 text-left text-[12px]',
                enabled.includes(r.key)
                  ? 'block-active'
                  : 'text-ink-200 hover:bg-white/5',
              )}
            >
              <span className="w-4 text-center">{r.glyph}</span>
              <span className="flex-1">{r.label}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="sensitivity">
        <div className="grid grid-cols-3 gap-1">
          {(['all', 'safe', 'adult'] as Sensitivity[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSensitivity(s)}
              className={clsx(
                'px-2 py-1 text-[11px]',
                sensitivity === s ? 'block-active' : 'surface-inset text-ink-300',
              )}
            >
              {s === 'adult' ? '18+' : s}
            </button>
          ))}
        </div>
      </Section>
    </>
  )
}
