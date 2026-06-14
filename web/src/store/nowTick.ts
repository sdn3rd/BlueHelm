import { create } from 'zustand'

/**
 * One shared 1-second clock. Components that show a live "Xm Ys ago"
 * counter subscribe to this instead of each owning a timer, so a gallery
 * of hundreds of tiles re-renders only the tiny timestamp spans (not the
 * whole grid) and runs ONE interval total.
 */
export const useNowTick = create<{ now: number }>(() => ({ now: Date.now() }))

// Single module-level ticker for the session.
setInterval(() => useNowTick.setState({ now: Date.now() }), 1000)
