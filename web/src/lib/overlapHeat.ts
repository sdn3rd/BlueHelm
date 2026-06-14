// web/src/lib/overlapHeat.ts
//
// Time helpers for gallery tiles. The open build ships no temporal heat
// colouring: computeOverlapHeat returns cold for every item and the gallery's
// heat toggle stays off. (The heat module lives in the private build.)

export interface HeatResult {
  hot: boolean
  color: string | null
  gapMs: number
}

export interface HeatItem {
  ms: number
  account?: string | null
}

/** Open build: no heat — every tile is cold. */
export function computeOverlapHeat(
  items: HeatItem[],
  _windowMs = 20_000,
): HeatResult[] {
  return items.map(() => ({ hot: false, color: null, gapMs: Infinity }))
}

/** Prefer the post record's createdAt for ms precision; fall back to indexedAt. */
export function postedMs(post: {
  record?: { createdAt?: string }
  indexedAt?: string
}): number {
  const iso = post.record?.createdAt ?? post.indexedAt
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

/** mm:ss.mmm for compact tile badges. */
export function clockMs(ms: number): string {
  const d = new Date(ms)
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const mmm = String(d.getMilliseconds()).padStart(3, '0')
  return mm + ':' + ss + '.' + mmm
}

/** Full HH:MM:SS.mmm for hover/title text. */
export function fullClockMs(ms: number): string {
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  return hh + ':' + clockMs(ms)
}

/** Human gap label, e.g. "122ms", "1.13s", "8.4s". */
export function formatGap(gapMs: number): string {
  if (!Number.isFinite(gapMs)) return ''
  return gapMs < 1000
    ? gapMs + 'ms'
    : (gapMs / 1000).toFixed(gapMs < 10_000 ? 2 : 1) + 's'
}
