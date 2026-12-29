import { create } from 'zustand'
import { devicesApi, systemApi } from '../lib/api.js'
import { nextCommandSeq, isStaleResponse, mergeLiveState } from '../lib/commands.js'

const externalCommandListeners = new Set()

/**
 * Register a listener invoked whenever a manual (non-Studio) command targets
 * one or more device IDs. Used by studioStore to evict overridden devices
 * from the Studio sandbox without circular module imports.
 */
export function registerExternalCommandListener(fn) {
  externalCommandListeners.add(fn)
  return () => externalCommandListeners.delete(fn)
}

export function notifyExternalCommand(deviceIds) {
  if (!Array.isArray(deviceIds) || deviceIds.length === 0) return
  for (const fn of externalCommandListeners) {
    try { fn(deviceIds) } catch {}
  }
}

/**
 * Device store: source of truth for all registered WLED devices and their
 * live state. Handles optimistic updates with rollback on API failure.
 */
export const useDeviceStore = create((set, get) => ({
  // ─── State ───────────────────────────────────────────────────────────────────
  devices: [],
  loading: true,
  error: null,
  latestFirmwareVersion: null,
  latestReleaseInfo: null,
  isFetchingFirmware: false,
  deviceEffects: {},    // deviceId -> string[]
  fetchingEffects: {},  // deviceId -> boolean

  // ─── Actions ─────────────────────────────────────────────────────────────────

  fetchLatestFirmware: async (force = false) => {
    if (get().isFetchingFirmware) return
    set({ isFetchingFirmware: true })
    try {
      const data = await systemApi.getLatestWledRelease(force)
      if (data?.ok && data?.version) {
        set({
          latestFirmwareVersion: data.version,
          latestReleaseInfo: data.release || {
            name: `v${data.version}`,
            tagName: data.version,
            publishedAt: null,
            body: '',
            htmlUrl: null,
          },
          isFetchingFirmware: false,
        })
        return
      }
    } catch (err) {
      console.warn('Failed to fetch latest WLED firmware from server cache', err)
    }
    set({ isFetchingFirmware: false })
  },

  fetchDevices: async () => {
    try {
      const devices = await devicesApi.list()
      set({ devices, loading: false, error: null })
      get().fetchLatestFirmware() // Fetch firmware in background on initial load
    } catch (err) {
      set({ loading: false, error: err.message })
    }
  },

  fetchDeviceEffects: async (deviceId, force = false) => {
    if (!deviceId) return null
    const existing = get().deviceEffects[deviceId]
    if (!force && Array.isArray(existing) && existing.length > 0) return existing
    if (get().fetchingEffects[deviceId]) return existing ?? null

    set((s) => ({ fetchingEffects: { ...s.fetchingEffects, [deviceId]: true } }))
    try {
      const res = await devicesApi.effects(deviceId)
      const list = Array.isArray(res) ? res : (Array.isArray(res?.effects) ? res.effects : null)
      if (list) {
        set((s) => ({
          deviceEffects: { ...s.deviceEffects, [deviceId]: list },
          fetchingEffects: { ...s.fetchingEffects, [deviceId]: false },
        }))
        return list
      }
    } catch {
      // Offline or unreachable device — UI gracefully falls back to Studio catalog
    }
    set((s) => ({ fetchingEffects: { ...s.fetchingEffects, [deviceId]: false } }))
    return existing ?? null
  },

  addDevice: async (data) => {
    const device = await devicesApi.create(data)
    set(s => ({ devices: [...s.devices, device] }))
    return device
  },

  updateDevice: async (id, data) => {
    // Optimistic update (scoped rollback so concurrent WS updates survive)
    const prevDevice = get().devices.find(d => d.id === id)
    set(s => ({
      devices: s.devices.map(d => d.id === id ? { ...d, ...data } : d)
    }))
    try {
      const updated = await devicesApi.update(id, data)
      set(s => ({
        devices: s.devices.map(d => d.id === id ? { ...d, ...updated } : d)
      }))
    } catch {
      if (prevDevice) {
        set(s => ({
          devices: s.devices.map(d => d.id === id ? { ...d, ...prevDevice, liveState: d.liveState } : d)
        }))
      }
      throw new Error('Failed to update device')
    }
  },

  removeDevice: async (id) => {
    const prevIdx = get().devices.findIndex(d => d.id === id)
    const prevDevice = prevIdx >= 0 ? get().devices[prevIdx] : null
    set(s => ({ devices: s.devices.filter(d => d.id !== id) }))
    try {
      await devicesApi.delete(id)
    } catch {
      if (prevDevice) {
        set(s => {
          if (s.devices.some(d => d.id === id)) return s
          const next = [...s.devices]
          next.splice(Math.min(prevIdx, next.length), 0, prevDevice)
          return { devices: next }
        })
      }
      throw new Error('Failed to remove device')
    }
  },

  uploadFirmware: async (id, formData) => {
    return await devicesApi.uploadFirmware(id, formData)
  },

  refreshDevice: async (id) => {
    const data = await devicesApi.refresh(id)
    get().patchLiveState(id, data)
    return data
  },

  reorderDevices: async (orderedIds) => {
    const prev = get().devices
    const indexMap = Object.fromEntries(orderedIds.map((id, i) => [id, i]))
    set(s => ({
      devices: [...s.devices].sort((a, b) => (indexMap[a.id] ?? 0) - (indexMap[b.id] ?? 0))
    }))
    try {
      await devicesApi.reorder(orderedIds)
    } catch {
      set({ devices: prev })
    }
  },

  // Live state batch patch from WebSocket or polling response.
  // Preserves exact object references for unaffected devices so React.memo skips re-renders.
  patchLiveStatesBatch: (updates) => {
    const entries = updates instanceof Map ? updates : new Map(Object.entries(updates || {}))
    if (entries.size === 0) return
    set(s => {
      let changed = false
      const nextDevices = s.devices.map(d => {
        if (!entries.has(d.id)) return d
        const liveState = entries.get(d.id)
        changed = true
        const updated = { ...d, liveState }
        if (liveState?.info?.ver && liveState.info.ver !== d.firmware_ver) {
          updated.firmware_ver = String(liveState.info.ver)
        }
        if (liveState?.info?.leds?.count != null && liveState.info.leds.count !== d.led_count) {
          updated.led_count = liveState.info.leds.count
        }
        return updated
      })
      return changed ? { devices: nextDevices } : s
    })
  },

  // Live state patch from WebSocket or polling response
  patchLiveState: (deviceId, liveState) => {
    get().patchLiveStatesBatch(new Map([[deviceId, liveState]]))
  },

  // Optimistic command: update local state, fire API, rollback on failure.
  // Reports { ok, stale } so callers can toast honestly. Stale means a newer
  // command superseded this one and owns the user feedback.
  sendCommand: async (deviceOrId, payload, options = {}) => {
    const deviceId = typeof deviceOrId === 'object' && deviceOrId !== null ? deviceOrId.id : deviceOrId
    const device = get().devices.find(d => d.id === deviceId)
    if (!device) return { ok: false, stale: false }

    if (!options?.fromStudio) {
      notifyExternalCommand([deviceId])
    }

    const prevState = device.liveState
    const seq = nextCommandSeq(deviceId)

    // Optimistic: deep-merge payload into liveState
    set(s => ({
      devices: s.devices.map(d => d.id === deviceId
        ? { ...d, liveState: mergeLiveState(d.liveState, payload) }
        : d
      )
    }))

    try {
      const result = await devicesApi.command(deviceId, payload)
      // A newer command already moved on: never let a stale response win
      if (isStaleResponse(deviceId, seq)) return { ok: true, stale: true }
      // Merge actual response
      set(s => ({
        devices: s.devices.map(d => d.id === deviceId
          ? { ...d, liveState: mergeLiveState(d.liveState, result) }
          : d
        )
      }))
      return { ok: true, stale: false }
    } catch {
      // Stale failures must not roll back newer optimistic state
      if (isStaleResponse(deviceId, seq)) return { ok: true, stale: true }
      // Rollback with bouncy preset signal for UI (UI reads this flag)
      set(s => ({
        devices: s.devices.map(d => d.id === deviceId
          ? { ...d, liveState: prevState, _commandRejected: Date.now() }
          : d
        )
      }))
      return { ok: false, stale: false }
    }
  },
}))
