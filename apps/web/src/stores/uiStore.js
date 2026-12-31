import { create } from 'zustand'
import {
  DEFAULT_QUICK_PALETTE,
  sanitizeQuickPalette,
  updatePaletteSlotValue,
  recordRecentCustomColor,
  normalizeHex,
} from '../lib/colorPalette.js'

function readBoolPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return raw === 'true'
  } catch {
    return fallback
  }
}

function readJsonPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {}
}

/**
 * UI store: manages sidebar state, active view, toast queue, and modals.
 * No async operations — pure UI state only.
 */
export const useUIStore = create((set, get) => ({
  // ── Sidebar ─────────────────────────────────────────────────────────────────
  sidebarCollapsed: false,
  toggleSidebar: () => set(s => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),

  // ── Active view ─────────────────────────────────────────────────────────────
  activeView: 'dashboard',
  setActiveView: (v) => set({ activeView: v }),

  // ── Toast queue ─────────────────────────────────────────────────────────────
  toasts: [],

  addToast: ({ message, type = 'info', duration }) => {
    // Error notifications remain persistent until explicitly dismissed by the user (duration = 0)
    const effectiveDuration = duration !== undefined ? duration : (type === 'error' ? 0 : 4000)
    const id = `toast-${Date.now()}-${Math.random()}`
    set(s => ({ toasts: [...s.toasts, { id, message, type }] }))
    if (effectiveDuration > 0) {
      setTimeout(() => get().removeToast(id), effectiveDuration)
    }
    return id
  },

  removeToast: (id) => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),

  // ── Modal stack ─────────────────────────────────────────────────────────────
  modals: [],

  openModal: (id, props = {}) => {
    set(s => ({
      modals: s.modals.some(m => m.id === id)
        ? s.modals
        : [...s.modals, { id, props }]
    }))
  },

  closeModal: (id) => set(s => ({ modals: s.modals.filter(m => m.id !== id) })),
  closeAllModals: () => set({ modals: [] }),
  isModalOpen: (id) => get().modals.some(m => m.id === id),

  // ── Global accent color (blended from live WLED output) ─────────────────────
  headerAccentColor: null,
  setHeaderAccentColor: (color) => set({ headerAccentColor: color }),

  // ── Demo Mode ───────────────────────────────────────────────────────────────
  demoMode: false,
  setDemoMode: (val) => set({ demoMode: !!val }),

  // ── Sidebar clock display ───────────────────────────────────────────────────
  // Shared so Settings changes reflect in the chip instantly without remount.
  clockSettings: { enabled: true, style: 'compact', timeZone: 'local' },
  setClockSettings: (patch) => set(s => ({ clockSettings: { ...s.clockSettings, ...patch } })),

  // ── Media Sync State (Multi-Platform + Spotify Backward Compatible) ────────
  spotifyState: { is_playing: false },
  mediaState: { is_playing: false },
  setSpotifyState: (state) => set({ spotifyState: state, mediaState: state }),
  setMediaState: (state) => set({ spotifyState: state, mediaState: state }),

  // ── Weather State ───────────────────────────────────────────────────────────
  weatherState: null,
  setWeatherState: (state) => set({ weatherState: state }),

  // ── Favorites ───────────────────────────────────────────────────────────────
  favorites: (() => { try { return JSON.parse(localStorage.getItem('wled_favorites') || '[]') } catch { return [] } })(),
  toggleFavorite: (id) => set(s => {
    const next = s.favorites.includes(id) ? s.favorites.filter(x => x !== id) : [...s.favorites, id]
    writePref('wled_favorites', next)
    return { favorites: next }
  }),

  // ── Dashboard View Preferences ──────────────────────────────────────────────
  dashboardSortMode: (() => { try { return localStorage.getItem('wled_dashboard_sort') || 'manual' } catch { return 'manual' } })(),
  setDashboardSortMode: (mode) => {
    try { localStorage.setItem('wled_dashboard_sort', mode) } catch {}
    set({ dashboardSortMode: mode })
  },

  dashboardViewMode: (() => { try { return localStorage.getItem('wled_dashboard_view_mode') || 'devices' } catch { return 'devices' } })(),
  setDashboardViewMode: (mode) => {
    try { localStorage.setItem('wled_dashboard_view_mode', mode) } catch {}
    set({ dashboardViewMode: mode })
  },

  dashboardFilter: (() => { try { return localStorage.getItem('wled_dashboard_filter') || 'all' } catch { return 'all' } })(),
  setDashboardFilter: (filter) => {
    try { localStorage.setItem('wled_dashboard_filter', filter) } catch {}
    set({ dashboardFilter: filter })
  },

  deviceManagerSortMode: (() => { try { return localStorage.getItem('wled_device_manager_sort') || 'az' } catch { return 'az' } })(),
  setDeviceManagerSortMode: (mode) => {
    try { localStorage.setItem('wled_device_manager_sort', mode) } catch {}
    set({ deviceManagerSortMode: mode })
  },

  background: (() => {
    const defaults = {
      pattern: 'none',
      mode: 'custom',
      color: '#8b5cf6',
      targetId: null,
      wallpaperUrl: null,
      wallpaperFit: 'cover',
      wallpaperPosition: 'center',
      wallpaperOpacity: 0.35,
      wallpaperBlur: 0,
    }
    try {
      const raw = localStorage.getItem('wled_background')
      if (raw) return { ...defaults, ...JSON.parse(raw) }
    } catch {}
    return defaults
  })(),
  setBackground: (patch) => set(s => {
    const next = { ...s.background, ...patch }
    try { localStorage.setItem('wled_background', JSON.stringify(next)) } catch {}
    return { background: next }
  }),

  // ── Advanced Mode ───────────────────────────────────────────────────────────
  advancedMode: (() => {
    try {
      return localStorage.getItem('wled_advanced_mode') === 'true'
    } catch {
      return false
    }
  })(),
  setAdvancedMode: (val) => {
    try {
      localStorage.setItem('wled_advanced_mode', String(val))
    } catch {}
    set({ advancedMode: !!val })
  },

  // ── Device IP Click Behavior Preference ─────────────────────────────────────
  // Options: 'menu' (show action menu), 'open' (open in new tab), 'copy' (copy to clipboard)
  deviceIpClickAction: (() => { try { return localStorage.getItem('wled_ip_click_action') || 'menu' } catch { return 'menu' } })(),
  setDeviceIpClickAction: (action) => {
    try { localStorage.setItem('wled_ip_click_action', action) } catch {}
    set({ deviceIpClickAction: action })
  },

  // ── Corporate Appearance, Bento Stage & Command Palette Preferences ─────────
  cardColorAccents: readBoolPref('wled_card_color_accents', false),
  setCardColorAccents: (val) => {
    const next = Boolean(val)
    writePref('wled_card_color_accents', String(next))
    set({ cardColorAccents: next })
  },
  toggleCardColorAccents: () => {
    const next = !get().cardColorAccents
    writePref('wled_card_color_accents', String(next))
    set({ cardColorAccents: next })
  },

  showLiveCanvases: readBoolPref('wled_show_live_canvases', true),
  setShowLiveCanvases: (val) => {
    const next = Boolean(val)
    writePref('wled_show_live_canvases', String(next))
    set({ showLiveCanvases: next })
  },
  toggleLiveCanvases: () => {
    const next = !get().showLiveCanvases
    writePref('wled_show_live_canvases', String(next))
    set({ showLiveCanvases: next })
  },

  commandPaletteIncludeKb: readBoolPref('wled_cmd_include_kb', true),
  setCommandPaletteIncludeKb: (val) => {
    const next = Boolean(val)
    writePref('wled_cmd_include_kb', String(next))
    set({ commandPaletteIncludeKb: next })
  },
  toggleCommandPaletteIncludeKb: () => {
    const next = !get().commandPaletteIncludeKb
    writePref('wled_cmd_include_kb', String(next))
    set({ commandPaletteIncludeKb: next })
  },

  commandPaletteOpen: false,
  commandPalettePrefill: '',
  openCommandPalette: (prefill = '') => set({
    commandPaletteOpen: true,
    commandPalettePrefill: typeof prefill === 'string' ? prefill : '',
  }),
  closeCommandPalette: () => set({ commandPaletteOpen: false, commandPalettePrefill: '' }),

  heroDeviceIds: (() => {
    const saved = readJsonPref('wled_hero_devices', [])
    return Array.isArray(saved) ? saved : []
  })(),
  toggleHeroDevice: (id) => set((s) => {
    const next = s.heroDeviceIds.includes(id)
      ? s.heroDeviceIds.filter((x) => x !== id)
      : [...s.heroDeviceIds, id]
    writePref('wled_hero_devices', next)
    return { heroDeviceIds: next }
  }),

  quickColorPalette: sanitizeQuickPalette(readJsonPref('wled_quick_color_palette', DEFAULT_QUICK_PALETTE)),
  setQuickColorSlot: (slotIdx, hex) => set((s) => {
    const next = updatePaletteSlotValue(s.quickColorPalette, slotIdx, hex)
    writePref('wled_quick_color_palette', next)
    return { quickColorPalette: next }
  }),
  resetQuickColorPalette: () => {
    const next = [...DEFAULT_QUICK_PALETTE]
    writePref('wled_quick_color_palette', next)
    set({ quickColorPalette: next })
  },

  recentCustomColors: (() => {
    const saved = readJsonPref('wled_recent_custom_colors', [])
    return Array.isArray(saved) ? saved.map(normalizeHex).filter(Boolean).slice(0, 5) : []
  })(),
  addRecentCustomColor: (hex) => set((s) => {
    const next = recordRecentCustomColor(s.recentCustomColors, hex)
    writePref('wled_recent_custom_colors', next)
    return { recentCustomColors: next }
  }),
}))
