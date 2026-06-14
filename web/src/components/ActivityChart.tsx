import type {
  ActivityHourBucket,
  HandleTimeline,
  PairSignal,
} from '../store/aiOutput'

const COLORS = {
  post: '#38bdf8', // sky
  reply: '#e879f9', // fuchsia
  repost: '#34d399', // emerald
  like: '#fb7185', // rose
}

interface Props {
  series: ActivityHourBucket[]
  /** "compact" trims labels for the right-panel thumbnail; "full" shows
   *  hour ticks and a legend. */
  variant?: 'compact' | 'full'
}

/**
 * 24-bar SVG histogram of activity-per-hour, stacked by kind. Lays out
 * 24 columns (one per hour bucket) and stretches the tallest bar to
 * fill the chart height. Pure SVG so it scales with the container.
 */
export function ActivityChart({ series, variant = 'full' }: Props) {
  if (!series || series.length === 0) return null
  const max = Math.max(
    1,
    ...series.map((b) => b.post + b.reply + b.repost + b.like),
  )
  const W = 600
  const H = variant === 'full' ? 140 : 60
  const PAD_LEFT = variant === 'full' ? 22 : 4
  const PAD_RIGHT = 6
  const PAD_TOP = 6
  const PAD_BOTTOM = variant === 'full' ? 18 : 4
  const innerW = W - PAD_LEFT - PAD_RIGHT
  const innerH = H - PAD_TOP - PAD_BOTTOM
  const barGap = 2
  const barW = (innerW - barGap * (series.length - 1)) / series.length

  const total = series.reduce(
    (sum, b) => sum + b.post + b.reply + b.repost + b.like,
    0,
  )

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block w-full"
        style={{ height: variant === 'full' ? 140 : 60 }}
      >
        {/* y-axis tick (top) */}
        {variant === 'full' ? (
          <>
            <text
              x={4}
              y={PAD_TOP + 8}
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
            >
              {max}
            </text>
            <text
              x={4}
              y={PAD_TOP + innerH}
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
            >
              0
            </text>
          </>
        ) : null}

        {series.map((b, i) => {
          const x = PAD_LEFT + i * (barW + barGap)
          const segs: { color: string; n: number }[] = [
            { color: COLORS.post, n: b.post },
            { color: COLORS.reply, n: b.reply },
            { color: COLORS.repost, n: b.repost },
            { color: COLORS.like, n: b.like },
          ]
          let yCursor = PAD_TOP + innerH
          const tot = b.post + b.reply + b.repost + b.like
          const tooltip = `${new Date(b.hourIso).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
          })} — ${tot} item${tot === 1 ? '' : 's'}`
          return (
            <g key={b.hourIso}>
              <title>{tooltip}</title>
              {segs.map((s, idx) => {
                if (s.n === 0) return null
                const h = (s.n / max) * innerH
                yCursor -= h
                return (
                  <rect
                    key={idx}
                    x={x}
                    y={yCursor}
                    width={Math.max(1, barW)}
                    height={h}
                    fill={s.color}
                    opacity={0.85}
                  />
                )
              })}
              {/* hour tick — every 4th in full mode */}
              {variant === 'full' && i % 4 === 0 ? (
                <text
                  x={x + barW / 2}
                  y={H - 4}
                  fontSize="8"
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                >
                  {new Date(b.hourIso).getHours()}h
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>

      {variant === 'full' ? (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-ink-300">
          <Legend color={COLORS.post} label="posts" />
          <Legend color={COLORS.reply} label="replies" />
          <Legend color={COLORS.repost} label="reposts" />
          <Legend color={COLORS.like} label="likes" />
          <span className="ml-auto text-ink-400">
            {total} items · last 24h · peak hr {max}
          </span>
        </div>
      ) : null}
    </div>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span
        className="inline-block h-2.5 w-2.5 rounded-sm"
        style={{ background: color }}
      />
      {label}
    </span>
  )
}

interface SwimLaneProps {
  timelines: HandleTimeline[]
  /** Window end (defaults to now). The chart shows the 24h
   *  preceding it. */
  endIso?: string
}

const KIND_COLOR = {
  post: '#38bdf8',
  reply: '#e879f9',
  repost: '#34d399',
  like: '#fb7185',
}

/**
 * Per-handle swim-lane chart: one row per handle, x-axis is the last
 * 24h, dots placed at each event's exact timestamp colored by kind.
 * Lets the user eyeball where two handles' events alternate vs collide.
 */
export function HandleSwimLanes({ timelines, endIso }: SwimLaneProps) {
  if (!timelines || timelines.length === 0) return null
  const end = endIso ? Date.parse(endIso) : Date.now()
  const start = end - 24 * 60 * 60 * 1000
  const W = 600
  const ROW = 18
  const PAD_LEFT = 90
  const PAD_RIGHT = 6
  const PAD_TOP = 4
  const PAD_BOTTOM = 16
  const innerW = W - PAD_LEFT - PAD_RIGHT
  const H = PAD_TOP + ROW * timelines.length + PAD_BOTTOM
  function x(ts: number) {
    return PAD_LEFT + ((ts - start) / (end - start)) * innerW
  }
  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full"
        style={{ height: H }}
        preserveAspectRatio="none"
      >
        {timelines.map((t, rowIdx) => {
          const cy = PAD_TOP + rowIdx * ROW + ROW / 2
          return (
            <g key={t.handle}>
              <text
                x={PAD_LEFT - 6}
                y={cy + 3}
                fontSize="9"
                textAnchor="end"
                fill="#cbd5e1"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                @{t.handle}
              </text>
              <line
                x1={PAD_LEFT}
                x2={W - PAD_RIGHT}
                y1={cy}
                y2={cy}
                stroke="#ffffff10"
              />
              {t.events.map((e, i) => {
                const ms = Date.parse(e.ts)
                if (Number.isNaN(ms) || ms < start || ms > end) return null
                return (
                  <circle
                    key={i}
                    cx={x(ms)}
                    cy={cy}
                    r={2.4}
                    fill={KIND_COLOR[e.kind]}
                  >
                    <title>
                      {`@${t.handle} · ${e.kind} · ${new Date(ms).toLocaleTimeString()}`}
                    </title>
                  </circle>
                )
              })}
            </g>
          )
        })}
        {/* x-axis hour ticks every 4h */}
        {[0, 4, 8, 12, 16, 20, 24].map((h) => {
          const ms = start + h * 60 * 60 * 1000
          const xt = x(ms)
          return (
            <g key={h}>
              <line
                x1={xt}
                x2={xt}
                y1={PAD_TOP}
                y2={H - PAD_BOTTOM}
                stroke="#ffffff08"
              />
              <text
                x={xt}
                y={H - 4}
                fontSize="8"
                textAnchor="middle"
                fill="#94a3b8"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                {h === 24 ? 'now' : `${h}h ago`.replace('0h ago', 'now')}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

interface PairTableProps {
  pairs: PairSignal[]
  limit?: number
}

/**
 * Compact ranking of handle-pair signals: burst-switch (phone-swap),
 * fast interleave (conversation-style ping-pong), tag Jaccard, and
 * like→post mirror. Sorted upstream by burst + tags + mirror.
 */
export function PairOverlapTable({ pairs, limit = 8 }: PairTableProps) {
  const rows = (pairs ?? []).filter((p) => p.events > 0).slice(0, limit)
  if (rows.length === 0) return null
  return (
    <table className="w-full text-[11px]">
      <thead>
        <tr className="text-ink-400">
          <th className="px-1 py-1 text-left">pair</th>
          <th
            className="px-1 py-1 text-right"
            title="0–1: phone-swap pattern — long bursts from one handle, then a clean handover to the other while the first goes silent"
          >
            burst-swap
          </th>
          <th
            className="px-1 py-1 text-right"
            title="0–1: fast A,B,A,B alternation (conversation rhythm — NOT phone-swap)"
          >
            interleave
          </th>
          <th className="px-1 py-1 text-right" title="0–1: Jaccard of hashtag sets">
            tags
          </th>
          <th className="px-1 py-1 text-right" title="0–1: share of A's likes whose author is B">
            ♡→post
          </th>
          <th className="px-1 py-1 text-right" title="combined events seen">
            n
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => {
          const score = p.burstSwitchScore + p.tagJaccard + p.likeMirrorScore
          return (
            <tr key={`${p.a}|${p.b}`} className="border-t border-white/5">
              <td className="px-1 py-1 text-ink-100">
                @{p.a} <span className="text-ink-500">↔</span> @{p.b}
              </td>
              <td className={cellShade('right', p.burstSwitchScore)}>
                {p.burstSwitchScore.toFixed(2)}
              </td>
              <td className={cellShade('right', p.interleaveScore)}>
                {p.interleaveScore.toFixed(2)}
              </td>
              <td className={cellShade('right', p.tagJaccard)}>
                {p.tagJaccard.toFixed(2)}
              </td>
              <td className={cellShade('right', p.likeMirrorScore)}>
                {p.likeMirrorScore.toFixed(2)}
              </td>
              <td className="px-1 py-1 text-right text-ink-400">
                {p.events}
                <span
                  className="ml-1 text-[9px] text-ink-500"
                  title="combined score (burst-swap + tags + ♡→post)"
                >
                  · {score.toFixed(2)}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function cellShade(_align: 'right', v: number): string {
  // Heat: <0.2 muted, 0.2–0.5 amber, ≥0.5 rose.
  const base = 'px-1 py-1 text-right tabular-nums'
  if (v >= 0.5) return `${base} text-rose-200`
  if (v >= 0.2) return `${base} text-amber-200`
  return `${base} text-ink-300`
}

interface PerHandleProps {
  perHandle: { handle: string; total: number }[]
  max?: number
}

/**
 * Horizontal bar chart of per-handle item totals — small, fits inside
 * the AiHome digest below the prose so the operator can see at a
 * glance which tabs were busiest.
 */
export function PerHandleBars({ perHandle, max }: PerHandleProps) {
  if (!perHandle || perHandle.length === 0) return null
  const cap = max ?? Math.max(1, ...perHandle.map((p) => p.total))
  return (
    <ul className="space-y-1 text-[11px]">
      {perHandle.map((p) => {
        const pct = (p.total / cap) * 100
        return (
          <li key={p.handle} className="flex items-center gap-2">
            <span className="w-32 shrink-0 truncate text-ink-200">
              @{p.handle}
            </span>
            <span className="relative h-2 flex-1 rounded-full bg-white/5">
              <span
                className="absolute inset-y-0 left-0 rounded-full bg-sky-400/70"
                style={{ width: `${pct}%` }}
              />
            </span>
            <span className="w-10 shrink-0 text-right text-ink-300">
              {p.total}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
