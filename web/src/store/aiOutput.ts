import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AiOutputKind = 'summary' | 'calendar' | 'samePerson'

/** Per-hour bucket of activity for the last 24h. The chart renderer
 *  draws stacked bars: post + reply + repost + like. */
export interface ActivityHourBucket {
  /** ISO of the bucket start (top of the hour). */
  hourIso: string
  post: number
  reply: number
  repost: number
  like: number
}

export type ActivityKind = 'post' | 'reply' | 'repost' | 'like'

/** One handle's 24h activity as raw timestamped events for the
 *  swim-lane timeline chart. */
export interface HandleTimeline {
  handle: string
  events: { ts: string; kind: ActivityKind }[]
}

export interface PairSignal {
  a: string
  b: string
  /** 0–1, fast-alternation metric (A,B,A,B,A,B). High = ping-pong
   *  conversational rhythm; LOW for a phone-swap operator who does
   *  long bursts as one handle then switches. */
  interleaveScore: number
  /** 0–1, "phone-swap" metric: long runs from one handle, then a
   *  clean handover to the other while the first goes silent.
   *  High = the kind of pattern you get when one operator is
   *  toggling profiles on a single device. */
  burstSwitchScore: number
  /** 0–1, Jaccard similarity over hashtag sets. */
  tagJaccard: number
  /** 0–1, fraction of A's liked post-author-handles equal to B
   *  (i.e. A likes B's stuff a lot). */
  likeMirrorScore: number
  /** Total events across A and B in the visible window. */
  events: number
}

export interface AiOutput {
  kind: AiOutputKind
  /** Short human label so the receiver can show context — e.g.
   *  "activity · combo · 17 items" or "summarize tabs · 3 tabs". */
  contextLabel: string
  /** Agent name + provider so the user knows who answered. */
  agentLabel: string
  markdown: string
  /** Optional 24h bucketed series for chart rendering. */
  series?: ActivityHourBucket[]
  /** Optional per-handle totals — used by AiHome to draw a small
   *  "who's active" bar chart alongside the prose. */
  perHandle?: { handle: string; total: number }[]
  /** Optional per-handle precise event timeline for the swim-lane
   *  chart. */
  timelines?: HandleTimeline[]
  /** Optional precomputed pair-overlap signals. */
  pairs?: PairSignal[]
  /** Optional view-mode label so the AI tab can echo what was being
   *  analyzed. */
  viewMode?: string
  /** ISO when the output was produced. */
  when: string
}

interface State {
  /** Latest output from any AI run. */
  latest: AiOutput | null
  /** True while a call is in flight (any caller). */
  busy: boolean
  err: string | null
  setLatest: (o: AiOutput) => void
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
  clear: () => void
}

export const useAiOutput = create<State>()(
  persist(
    (set) => ({
      latest: null,
      busy: false,
      err: null,
      setLatest: (o) => set({ latest: o, err: null }),
      setBusy: (b) => set({ busy: b }),
      setErr: (e) => set({ err: e }),
      clear: () => set({ latest: null, err: null }),
    }),
    { name: 'bluehelm:aiOutput', version: 1, partialize: (s) => ({ latest: s.latest }) },
  ),
)
