/**
 * Pluggable scheduler tasks. The core runner ticks core work (due scheduled
 * actions) and then runs every registered task. The advanced module registers
 * its own tick (auto-follow campaigns + AI campaigns) via the runtime, so the
 * core repo carries none of that logic — just this registry.
 */
export type SchedulerTask = (now: number) => Promise<void>

const tasks = new Set<SchedulerTask>()

export function registerSchedulerTask(fn: SchedulerTask): () => void {
  tasks.add(fn)
  return () => {
    tasks.delete(fn)
  }
}

export async function runRegisteredTasks(now: number): Promise<void> {
  for (const fn of tasks) {
    try {
      await fn(now)
    } catch (e) {
      console.error('[scheduler] registered task failed', e)
    }
  }
}
