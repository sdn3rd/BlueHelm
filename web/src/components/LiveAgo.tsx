import { useNowTick } from '../store/nowTick'

/**
 * Live "time since" formatter — seconds under a minute, m+s under an
 * hour, h+m under a day, then days / months. Counts UP every second.
 */
export function formatAgoLive(whenMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - whenMs)
  if (diff < 1000) return 'just now'
  const s = Math.floor(diff / 1000)
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  const sr = s - m * 60
  if (m < 60) return sr === 0 ? `${m}m ago` : `${m}m ${sr}s ago`
  const h = Math.floor(m / 60)
  const mr = m - h * 60
  if (h < 24) return mr === 0 ? `${h}h ago` : `${h}h ${mr}m ago`
  const d = Math.floor(h / 24)
  const hr = h - d * 24
  if (d < 30) return hr === 0 ? `${d}d ago` : `${d}d ${hr}h ago`
  const mo = Math.floor(d / 30)
  return `${mo}mo ago`
}

/**
 * A self-updating "Xm Ys ago" label. Inherits color/weight from its
 * parent (so heat coloring is preserved) — pass styling on a wrapping
 * element. Subscribes to the shared 1s tick.
 */
export function LiveAgo({
  whenMs,
  className,
  title,
}: {
  whenMs: number
  className?: string
  title?: string
}) {
  const now = useNowTick((s) => s.now)
  return (
    <span className={className} title={title}>
      {formatAgoLive(whenMs, now)}
    </span>
  )
}
