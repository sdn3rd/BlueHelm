import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { useTabs } from '../store/tabs'
import { useGalleryPrefs } from '../store/galleryPrefs'
import { useUI } from '../store/ui'
import { followActor } from '../api/follow'

/**
 * One account rendered as a gallery tile. The gallery model applied one
 * level up — collections of *people*, the same way the media gallery
 * shows collections of media (REORG_PLAN §5.2).
 */
export interface UserGalleryItem {
  did?: string
  handle: string
  displayName?: string
  avatar?: string
  /** AppView returned nothing — account gone / deactivated. */
  missing?: boolean
  /** Account-color chip (solid block). */
  colorHex?: string
  /** Adult/labeled flag → 18+ block. */
  isAdult?: boolean
  /** Small stat chips under the handle, e.g. ['total 12', 'posts 3']. */
  chips?: string[]
  /** A free subtitle line (overrides the default @handle line). */
  subtitle?: string
  /** Numeric for the "by count" sort — higher first. */
  sortValue?: number
  /** ISO for the "recent" sort + a relative label. */
  lastActiveIso?: string
}

export type UserSort = 'value' | 'recent' | 'alpha'

/** Stable account-color from a handle so watched-user tiles get a
 *  consistent chip without a per-user setting. */
export function colorForHandle(handle: string): string {
  const palette = [
    '#2f6df0',
    '#e0533d',
    '#22a06b',
    '#b455e0',
    '#e0a13d',
    '#38bdf8',
    '#f472b6',
    '#34d399',
  ]
  let h = 0
  for (let i = 0; i < handle.length; i++) h = (h * 31 + handle.charCodeAt(i)) >>> 0
  return palette[h % palette.length]
}

function UserAvatar({ src, missing }: { src?: string; missing?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div
        className={clsx(
          'h-full w-full bg-gradient-to-br',
          missing ? 'from-rose-500/30 to-ink-800' : 'from-sky-500/35 to-violet-500/35',
        )}
        aria-hidden
      />
    )
  }
  return (
    <img
      src={src}
      alt=""
      className="h-full w-full object-cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

function relAgo(iso?: string): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const diff = Math.max(0, Date.now() - t)
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d`
  return `${Math.floor(diff / (30 * 86_400_000))}mo`
}

function UserTile({
  item,
  showActorActions,
}: {
  item: UserGalleryItem
  /** Gallery of live people: each tile gets ✕ (dismiss) + follow. */
  showActorActions?: boolean
}) {
  const navigate = useNavigate()
  const dismiss = useTabs((s) => s.dismiss)
  const ago = relAgo(item.lastActiveIso)
  const [follow, setFollow] = useState<'idle' | 'busy' | 'done' | 'err'>('idle')
  const open = () => {
    if (item.missing || !item.handle) return
    navigate(`/profile/${encodeURIComponent(item.handle)}`)
  }
  async function doFollow(e: React.MouseEvent) {
    e.stopPropagation()
    if (follow === 'busy' || follow === 'done' || !item.did) return
    setFollow('busy')
    try {
      await followActor(item.did)
      setFollow('done')
    } catch {
      setFollow('err')
    }
  }
  function doDismiss(e: React.MouseEvent) {
    e.stopPropagation()
    if (item.handle) dismiss(item.handle)
  }
  return (
    <div
      className={clsx(
        'group surface-tool relative flex flex-col text-left transition hover:brightness-125',
        item.missing && 'opacity-60',
      )}
    >
      <button
        type="button"
        onClick={open}
        disabled={item.missing}
        title={item.missing ? 'profile no longer exists' : `open @${item.handle}`}
        className="flex flex-col text-left"
      >
        <div className="relative aspect-square w-full overflow-hidden">
          <UserAvatar src={item.avatar} missing={item.missing} />
          {item.colorHex ? (
            <span
              className="absolute left-1 top-1 h-3 w-3"
              style={{ background: item.colorHex }}
              aria-hidden
            />
          ) : null}
          {item.isAdult ? (
            <span className="absolute right-1 top-1 bg-rose-500/80 px-1.5 py-0.5 text-[9px] font-bold text-white">
              18+
            </span>
          ) : null}
          {ago ? (
            <span className="absolute bottom-1 right-1 bg-black/60 px-1.5 py-0.5 text-[9px] text-ink-100">
              {ago}
            </span>
          ) : null}
        </div>
        <div className="min-w-0 px-2 py-1.5">
          <div className="truncate text-xs font-semibold text-white">
            {item.missing
              ? 'Profile gone'
              : item.displayName ?? '@' + item.handle}
          </div>
          <div className="truncate text-[10px] text-ink-400">
            {item.subtitle ?? (item.handle ? '@' + item.handle : item.did ?? '')}
          </div>
          {item.chips && item.chips.length > 0 ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {item.chips.map((c) => (
                <span
                  key={c}
                  className="surface-inset px-1.5 py-0.5 text-[9px] text-ink-200"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </button>

      {showActorActions && !item.missing ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-between p-1 opacity-90 transition group-hover:opacity-100">
          <button
            type="button"
            onClick={doFollow}
            disabled={!item.did || follow === 'busy' || follow === 'done'}
            title={
              !item.did
                ? 'no DID resolved yet'
                : follow === 'done'
                  ? 'followed'
                  : `follow @${item.handle} from the active account`
            }
            className={clsx(
              'pointer-events-auto px-1.5 py-0.5 text-[10px] font-bold',
              follow === 'done'
                ? 'bg-emerald-500/80 text-white'
                : follow === 'err'
                  ? 'bg-rose-500/80 text-white'
                  : 'bg-black/70 text-[color:var(--accent-strong)] hover:brightness-125 disabled:opacity-40',
            )}
          >
            {follow === 'busy' ? '…' : follow === 'done' ? '✓' : '＋ follow'}
          </button>
          <button
            type="button"
            onClick={doDismiss}
            title={`dismiss @${item.handle} from the gallery`}
            className="pointer-events-auto bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-ink-200 hover:text-rose-300"
          >
            ✕
          </button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * A gallery whose tiles are accounts. Shared toolbar primitives (column
 * slider, sort, filter) — the same model as the media gallery. Used for
 * follows / blocks / likers and the Users destination.
 */
export function UserGallery({
  items,
  sorts = ['value', 'recent', 'alpha'],
  defaultSort = 'value',
  emptyHint,
  toolbarExtra,
  showActorActions,
}: {
  items: UserGalleryItem[]
  /** Which sort modes to expose. */
  sorts?: UserSort[]
  defaultSort?: UserSort
  emptyHint?: React.ReactNode
  /** Extra controls rendered inline in the toolbar (pull buttons etc). */
  toolbarExtra?: React.ReactNode
  /** Render per-tile ✕ (dismiss) + follow controls — for the live
   *  people gallery (notifications/activity-sourced). */
  showActorActions?: boolean
}) {
  const columns = useGalleryPrefs((s) => s.columns)
  const setColumns = useGalleryPrefs((s) => s.setColumns)
  const ribbonCollapsed = useUI((s) => s.contentCollapsed)
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<UserSort>(defaultSort)

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase()
    let out = items
    if (f) {
      out = items.filter(
        (u) =>
          u.handle.toLowerCase().includes(f) ||
          u.displayName?.toLowerCase().includes(f),
      )
    }
    const arr = [...out]
    arr.sort((a, b) => {
      if (sort === 'alpha') return a.handle.localeCompare(b.handle)
      if (sort === 'recent') {
        const at = a.lastActiveIso ? Date.parse(a.lastActiveIso) : 0
        const bt = b.lastActiveIso ? Date.parse(b.lastActiveIso) : 0
        return bt - at
      }
      return (b.sortValue ?? 0) - (a.sortValue ?? 0)
    })
    return arr
  }, [items, filter, sort])

  const sortLabel: Record<UserSort, string> = {
    value: 'most',
    recent: 'recent',
    alpha: 'A–Z',
  }

  return (
    <div>
      <div
        className={clsx(
          'mb-3 flex flex-wrap items-center gap-2 text-xs',
          ribbonCollapsed && 'hidden',
        )}
      >
        <input
          className="glass-input max-w-[240px] text-xs"
          placeholder="filter by handle / name…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="text-[10px] uppercase tracking-widest text-ink-400">sort</span>
        {sorts.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSort(s)}
            className={clsx('glass-button text-xs', sort === s && 'block-active')}
          >
            {sortLabel[s]}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/10" />
        <span className="text-ink-400">cols</span>
        <input
          type="range"
          min={2}
          max={12}
          step={1}
          value={columns}
          onChange={(e) => setColumns(parseInt(e.target.value, 10))}
          className="w-20 accent-[color:var(--accent-strong)]"
          aria-label="gallery columns"
        />
        <span className="w-5 text-right tabular-nums text-white">{columns}</span>
        <span className="tabular-nums text-ink-400">
          {shown.length.toLocaleString()} account{shown.length === 1 ? '' : 's'}
        </span>
        {toolbarExtra}
      </div>

      {shown.length === 0 ? (
        <div className="surface-tool p-3 text-xs text-ink-300">
          {emptyHint ?? 'no accounts to show.'}
        </div>
      ) : (
        <div
          className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {shown.map((u) => (
            <UserTile
              key={u.did ?? u.handle}
              item={u}
              showActorActions={showActorActions}
            />
          ))}
        </div>
      )}
    </div>
  )
}
