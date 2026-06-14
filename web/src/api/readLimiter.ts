/**
 * Shared CONCURRENCY pool for READ calls (ERRATA E1).
 *
 * Bluesky enforces a per-IP HTTP limit, so the goal is BOUNDED
 * parallelism — a pool of at most N reads in flight at once — not a hard
 * requests-per-second cap. Bounding concurrency is what prevents a "pull
 * all" or a big gallery from 429-storming; throughput still tracks how
 * fast bsky responds (a completed read immediately frees its slot).
 *
 * One instance per "bucket": worker-routed private reads share the
 * worker's IP (smaller pool), browser-direct AppView reads use each
 * user's own IP (larger pool). Cloudflare daily-quota 429s are handled
 * globally by useApiHealth (isApiBlocked) — the limiter deliberately does
 * NOT park on errors, which previously throttled every read to a trickle.
 */
export interface ReadLimiter {
  run<T>(fn: () => Promise<T>): Promise<T>
  stats(): { queued: number; inFlight: number }
}

export function makeReadLimiter({
  concurrency = 8,
}: { concurrency?: number; /** accepted for back-compat, ignored */ rps?: number } = {}): ReadLimiter {
  let inFlight = 0
  const q: Array<() => void> = []

  function pump() {
    while (q.length > 0 && inFlight < concurrency) {
      inFlight += 1
      const release = q.shift()!
      release()
    }
  }

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    // Wait for a free slot.
    await new Promise<void>((resolve) => {
      q.push(resolve)
      pump()
    })
    try {
      return await fn()
    } finally {
      // Always free the slot — fetch() has a 15s abort timeout, so a slot
      // can never leak permanently.
      inFlight -= 1
      pump()
    }
  }

  return {
    run,
    stats: () => ({ queued: q.length, inFlight }),
  }
}

/**
 * Browser-direct AppView reads (public.api.bsky.app) — keyed off the
 * user's OWN IP, so this can run a wider pool.
 */
export const appViewLimiter = makeReadLimiter({ concurrency: 10 })

/**
 * Worker-routed reads (/api/xrpc GETs) — these share the Cloudflare
 * worker's egress IP across tenants, so keep the pool modest.
 */
export const workerReadLimiter = makeReadLimiter({ concurrency: 6 })
