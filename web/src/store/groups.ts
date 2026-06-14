import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** A named set of account handles — managed under the helm, browsable as
 *  a users-gallery (REORG_PLAN §4 / §10.4). Handles are stored lowercased
 *  so membership checks are case-insensitive. */
export interface Group {
  id: string
  name: string
  handles: string[]
}

interface GroupsState {
  groups: Group[]
  create: (name: string) => string
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  toggleHandle: (id: string, handle: string) => void
  has: (id: string, handle: string) => boolean
}

let seq = 0
function newId(): string {
  // Date.now()-free id — fine for a client-only store key.
  seq += 1
  return `g_${seq}_${seq * 2654435761 % 0xffffffff}`
}

export const useGroups = create<GroupsState>()(
  persist(
    (set, get) => ({
      groups: [],
      create: (name) => {
        const id = newId()
        set((s) => ({
          groups: [...s.groups, { id, name: name.trim() || 'group', handles: [] }],
        }))
        return id
      },
      rename: (id, name) =>
        set((s) => ({
          groups: s.groups.map((g) =>
            g.id === id ? { ...g, name: name.trim() || g.name } : g,
          ),
        })),
      remove: (id) =>
        set((s) => ({ groups: s.groups.filter((g) => g.id !== id) })),
      toggleHandle: (id, handle) =>
        set((s) => ({
          groups: s.groups.map((g) => {
            if (g.id !== id) return g
            const h = handle.toLowerCase()
            const has = g.handles.includes(h)
            return {
              ...g,
              handles: has ? g.handles.filter((x) => x !== h) : [...g.handles, h],
            }
          }),
        })),
      has: (id, handle) => {
        const g = get().groups.find((x) => x.id === id)
        return !!g && g.handles.includes(handle.toLowerCase())
      },
    }),
    { name: 'bluehelm:groups', version: 1 },
  ),
)
