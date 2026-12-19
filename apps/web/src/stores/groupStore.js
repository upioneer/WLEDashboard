import { create } from 'zustand'
import { groupsApi } from '../lib/api.js'
import { mergeLiveState, nextCommandSeq } from '../lib/commands.js'
import { useDeviceStore, notifyExternalCommand } from './deviceStore.js'

function collectGroupDeviceIds(groups, groupId, visited = new Set(), out = new Set()) {
  if (visited.has(groupId)) return out
  visited.add(groupId)
  const group = groups.find(g => g.id === groupId)
  if (!group) return out
  for (const id of group.device_ids ?? []) out.add(id)
  for (const childId of group.child_group_ids ?? []) {
    collectGroupDeviceIds(groups, childId, visited, out)
  }
  return out
}

export const useGroupStore = create((set, get) => ({
  // ── State ───────────────────────────────────────────────────────────────────
  groups: [],
  loading: true,
  error: null,

  // ── Actions ─────────────────────────────────────────────────────────────────
  fetchGroups: async () => {
    try {
      const groups = await groupsApi.list()
      set({ groups, loading: false, error: null })
    } catch (err) {
      set({ loading: false, error: err.message })
    }
  },

  addGroup: async (data) => {
    const group = await groupsApi.create(data)
    set(s => ({ groups: [...s.groups, group] }))
    return group
  },

  updateGroup: async (id, data) => {
    const prevGroup = get().groups.find(g => g.id === id)
    set(s => ({
      groups: s.groups.map(g => g.id === id ? { ...g, ...data } : g)
    }))

    try {
      const updated = await groupsApi.update(id, data)
      set(s => ({
        groups: s.groups.map(g => g.id === id ? { ...g, ...updated } : g)
      }))
    } catch {
      if (prevGroup) {
        set(s => ({
          groups: s.groups.map(g => g.id === id ? prevGroup : g)
        }))
      }
      throw new Error('Failed to update group')
    }
  },

  removeGroup: async (id) => {
    const prevIdx = get().groups.findIndex(g => g.id === id)
    const prevGroup = prevIdx >= 0 ? get().groups[prevIdx] : null
    set(s => ({ groups: s.groups.filter(g => g.id !== id) }))
    try {
      await groupsApi.delete(id)
    } catch {
      if (prevGroup) {
        set(s => {
          if (s.groups.some(g => g.id === id)) return s
          const next = [...s.groups]
          next.splice(Math.min(prevIdx, next.length), 0, prevGroup)
          return { groups: next }
        })
      }
      throw new Error('Failed to remove group')
    }
  },

  reorderGroups: async (orderedIds) => {
    const prev = get().groups
    const indexMap = Object.fromEntries(orderedIds.map((id, i) => [id, i]))
    set(s => ({
      groups: [...s.groups].sort((a, b) => (indexMap[a.id] ?? 0) - (indexMap[b.id] ?? 0))
    }))
    try {
      await groupsApi.reorder(orderedIds)
    } catch {
      set({ groups: prev })
    }
  },

  // Sends command to all devices in the group via API, plus deep-merged optimistic patch in deviceStore
  sendGroupCommand: async (groupId, payload, options = {}) => {
    const groups = get().groups
    const group = groups.find(g => g.id === groupId)
    if (!group) return

    const affectedIds = [...collectGroupDeviceIds(groups, groupId)]
    if (!options?.fromStudio) {
      notifyExternalCommand(affectedIds)
    }

    // Optimistically deep-merge device states in deviceStore for online member devices
    const deviceStore = useDeviceStore.getState()
    affectedIds.forEach(devId => {
      const dev = deviceStore.devices.find(d => d.id === devId)
      if (dev && dev.is_online) {
        nextCommandSeq(devId)
        deviceStore.patchLiveState(devId, mergeLiveState(dev.liveState, payload))
      }
    })

    try {
      const res = await groupsApi.command(groupId, payload)
      // The route always answers 200 with a receipt: member failures and
      // empty (all offline) fan-outs surface as ok:false / count:0.
      if (!res?.ok || res?.count === 0) {
        throw new Error(`Group command not acknowledged (ok=${res?.ok}, count=${res?.count})`)
      }
    } catch (err) {
      // Re-fetch devices to restore actual state
      deviceStore.fetchDevices()
      throw err
    }
  },
}))
