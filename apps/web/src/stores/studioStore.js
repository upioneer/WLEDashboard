import { create } from 'zustand'
import { studioApi } from '../lib/api.js'
import { snapshotToCommand } from '../lib/commands.js'
import { useDeviceStore, registerExternalCommandListener } from './deviceStore.js'

export const useStudioStore = create((set, get) => ({
  // ── State ───────────────────────────────────────────────────────────────────
  effects: [],
  paletteCatalog: [],
  animations: [],
  customPalettes: [],
  objectShapes: [],
  objectStrategies: {},
  objectChips: {},
  powerDisclaimer: '',
  studioObjects: [],
  activeTab: 'presets', // 'presets' | 'timeline' | 'palette' | 'audio' | 'matrix' | 'objects' | 'strips'
  loading: true,
  error: null,

  // Active Live Preview State
  selectedEffectId: 0,
  selectedEffectName: 'Solid',
  selectedPaletteId: 0,
  speed: 128,
  intensity: 128,
  previewColor: '#8b5cf6',

  // Animation Timeline Player (local preview + live hardware runs)
  currentAnimation: null,
  isPlaying: false,
  playheadMs: 0,
  timelineStatus: { playing: false, runs: [] },

  // Studio sandbox: deviceId -> { name, snapshot } captured lazily before
  // the first Studio-originated command, restored on Studio exit unless kept
  sandbox: {},

  // ── Actions ─────────────────────────────────────────────────────────────────

  setActiveTab: (tab) => set({ activeTab: tab }),

  fetchStudioData: async () => {
    try {
      const [
        effects,
        paletteCatalog,
        animations,
        customPalettes,
        shapes,
        studioObjects,
        timelineStatus,
      ] = await Promise.all([
        studioApi.getEffects().catch(() => []),
        studioApi.getPaletteCatalog().catch(() => []),
        studioApi.listAnimations().catch(() => []),
        studioApi.listPalettes().catch(() => []),
        studioApi.getShapes().catch(() => ({})),
        studioApi.listObjects().catch(() => []),
        studioApi.animationStatus().catch(() => ({ playing: false, runs: [] })),
      ])

      set({
        effects,
        paletteCatalog,
        animations,
        customPalettes,
        objectShapes: shapes.shapes ?? [],
        objectStrategies: shapes.strategies ?? {},
        objectChips: shapes.chips ?? {},
        powerDisclaimer: shapes.powerDisclaimer ?? '',
        studioObjects,
        timelineStatus: timelineStatus ?? { playing: false, runs: [] },
        loading: false,
        error: null,
      })
    } catch (err) {
      set({ loading: false, error: err.message })
    }
  },

  setEffect: (id, name = null) => set({
    selectedEffectId: id,
    ...(typeof name === 'string' ? { selectedEffectName: name } : {}),
  }),
  setPalette: (id) => set({ selectedPaletteId: id }),
  setSpeed: (speed) => set({ speed }),
  setIntensity: (intensity) => set({ intensity }),
  setPreviewColor: (previewColor) => set({ previewColor }),

  // Animations CRUD
  saveAnimation: async (animationData) => {
    if (animationData.id) {
      const updated = await studioApi.updateAnimation(animationData.id, animationData)
      set(s => ({
        animations: s.animations.map(a => a.id === updated.id ? updated : a)
      }))
      return updated
    } else {
      const created = await studioApi.createAnimation(animationData)
      set(s => ({ animations: [created, ...s.animations] }))
      return created
    }
  },

  deleteAnimation: async (id) => {
    await studioApi.deleteAnimation(id)
    set(s => ({ animations: s.animations.filter(a => a.id !== id) }))
  },

  // Live Hardware Timeline Playback
  setTimelineStatus: (status) => set({
    timelineStatus: status && typeof status === 'object' ? status : { playing: false, runs: [] },
  }),

  fetchTimelineStatus: async () => {
    const status = await studioApi.animationStatus()
    set({ timelineStatus: status ?? { playing: false, runs: [] } })
    return status
  },

  playTimeline: async (animationId, opts) => {
    const status = await studioApi.playAnimation(animationId, opts)
    set({ timelineStatus: status ?? { playing: false, runs: [] } })
    return status
  },

  stopTimeline: async (filter = null) => {
    const status = await studioApi.stopAnimation(filter)
    set({ timelineStatus: status ?? { playing: false, runs: [] } })
    return status
  },

  // Custom Palettes CRUD
  savePalette: async (paletteData) => {
    const created = await studioApi.createPalette(paletteData)
    set(s => ({ customPalettes: [created, ...s.customPalettes] }))
    return created
  },

  deletePalette: async (id) => {
    await studioApi.deletePalette(id)
    set(s => ({ customPalettes: s.customPalettes.filter(p => p.id !== id) }))
  },

  // Studio 3D Objects CRUD
  saveStudioObject: async (objectData) => {
    if (objectData.id) {
      const updated = await studioApi.updateObject(objectData.id, objectData)
      set(s => ({
        studioObjects: s.studioObjects.map(o => o.id === updated.id ? updated : o)
      }))
      return updated
    } else {
      const created = await studioApi.createObject(objectData)
      set(s => ({ studioObjects: [created, ...s.studioObjects] }))
      return created
    }
  },

  deleteStudioObject: async (id) => {
    await studioApi.deleteObject(id)
    set(s => ({ studioObjects: s.studioObjects.filter(o => o.id !== id) }))
  },

  // Playhead Player Controls
  setPlaying: (isPlaying) => set({ isPlaying }),
  setPlayheadMs: (playheadMs) => set({ playheadMs }),

  // Studio sandbox: first touch wins, snapshots never overwrite each other
  captureSandboxDevice: (device) => {
    if (!device?.id || !device.liveState) return
    set(s => {
      if (s.sandbox[device.id]) return s
      let snapshot = null
      try {
        snapshot = JSON.parse(JSON.stringify(device.liveState))
      } catch {
        return s
      }
      return { sandbox: { ...s.sandbox, [device.id]: { name: device.name, snapshot } } }
    })
  },
  evictSandboxDevices: (deviceIds) => {
    if (!Array.isArray(deviceIds) || deviceIds.length === 0) return
    set(s => {
      const keys = Object.keys(s.sandbox)
      if (keys.length === 0) return s
      const toRemove = new Set(deviceIds)
      if (!keys.some((k) => toRemove.has(k))) return s
      const next = {}
      for (const k of keys) {
        if (!toRemove.has(k)) next[k] = s.sandbox[k]
      }
      return { sandbox: next }
    })
  },
  clearSandbox: () => set({ sandbox: {} }),
  // Send every snapshot back through the normal command path, then clear.
  // Returns the number of devices restored.
  restoreSandbox: async () => {
    const entries = Object.entries(get().sandbox)
    if (entries.length === 0) return 0
    const { sendCommand } = useDeviceStore.getState()
    await Promise.allSettled(entries.map(([id, { snapshot }]) => {
      const cmd = snapshotToCommand(snapshot)
      return cmd ? sendCommand(id, cmd, { fromStudio: true }) : Promise.resolve()
    }))
    set({ sandbox: {} })
    return entries.length
  },
}))

// Whenever any manual command outside Studio touches a device, evict it from the
// Studio sandbox so leaving Studio never overwrites the user's explicit selection.
registerExternalCommandListener((deviceIds) => {
  useStudioStore.getState().evictSandboxDevices(deviceIds)
})
