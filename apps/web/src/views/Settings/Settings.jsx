import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import {
  settingsApi,
  mqttApi,
  spotifyApi,
  mediaApi,
  telegramApi,
  agentsApi,
  weatherApi,
  configApi,
  systemApi,
  devicesApi,
} from '../../lib/api.js'
import { TIME_ZONES, TIME_CHIP_STYLES } from '../../components/ClockChip/ClockChip.jsx'
import { useUIStore } from '../../stores/uiStore.js'
import { LocationMapPicker } from '../../components/LocationMapPicker/LocationMapPicker.jsx'
import { Toggle } from '../../components/Toggle/Toggle.jsx'
import { useUpdateCheck } from '../../hooks/useUpdateCheck.js'
import { copyToClipboard } from '../../lib/clipboard.js'
import {
  BACKGROUND_TYPES,
  PATTERN_OPTIONS,
  BACKGROUND_MODES,
  WALLPAPER_FIT_MODES,
  WALLPAPER_POSITIONS,
  getBackgroundType,
  buildWallpaperStyle,
} from '../../lib/background.js'
import { SETTINGS_SECTIONS, filterSettingsSections } from '../../lib/settingsSearch.js'
import { isDefaultQuickPalette } from '../../lib/colorPalette.js'
import { checkGeolocationSupport, describeGeoError } from '../../lib/geolocation.js'
import { sortedByName } from '../../lib/sort.js'
import styles from './Settings.module.css'

import { useAutomationStore } from '../../stores/automationStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { MusicAssistantPanel, CrateAnalyzerPanel } from './MediaIntelPanels.jsx'
import { useSpatialStore } from '../../stores/spatialStore.js'
import { useStudioStore } from '../../stores/studioStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { usePWAInstall } from '../../hooks/usePWAInstall.js'

const DEFAULTS = {
  poll_interval_ms: '5000',
  mdns_scan_interval_ms: '30000',
  latitude: '37.7749',
  longitude: '-122.4194',
  openweathermap_api_key: '',
  unit_prompt_shown: 'false',
  mqtt_enabled: '0',
  mqtt_broker_url: 'mqtt://localhost:1883',
  spotify_client_id: '',
  spotify_client_secret: '',
  media_active_mode: 'auto',
  media_source_priority: 'webhook,musicassistant,homeassistant,spotify,lastfm,listenbrainz',
  media_stale_timeout_sec: '300',
  media_ma_enabled: '0',
  media_ma_url: '',
  media_ma_token: '',
  media_ma_players: '',
  media_ma_player_targets: '{}',
  media_local_library_dir: '',
  media_getsongbpm_api_key: '',
  media_lastfm_enabled: '0',
  media_lastfm_username: '',
  media_lastfm_api_key: '',
  media_listenbrainz_enabled: '0',
  media_listenbrainz_username: '',
  media_ha_enabled: '0',
  media_ha_url: '',
  media_ha_token: '',
  media_ha_entities: '',
  media_http_whitelist: '',
  telegram_enabled: '0',
  telegram_bot_token: '',
  telegram_allowed_chat_ids: '',
  telegram_ambiguous_mode: 'confirm',
  agent_api_require_auth: '0',
  spatial_intro_enabled: 'true',
  advanced_mode: 'false',
  demo_mode: '0',
  time_chip_enabled: '1',
  time_chip_style: 'compact',
  time_zone: 'local',
  spatial_swap_mouse: '0',
}


const CONTRIBUTORS = [
  { name: 'ccalbreath', platform: 'github' },
  { name: 'Far_Confusion4003', platform: 'reddit' },
  { name: 'johnsonflix', platform: 'reddit' },
  { name: 'Netmindz', platform: 'reddit' },
  { name: 'New-Lawyer-2913', platform: 'reddit' },
  { name: 'patricknusbaum01', platform: 'github' },
  { name: 'piiotre', platform: 'github' },
  { name: 'pubultrastar', platform: 'reddit' },
  { name: 'railstop', platform: 'github' },
  { name: 'railstop', platform: 'reddit' },
  { name: 'Rev-777', platform: 'reddit' },
  { name: 'shr00mie', platform: 'github' },
  { name: 'sitbon', platform: 'reddit' },
  { name: 'somejock', platform: 'reddit' },
  { name: 'Sos0king', platform: 'reddit' },
  { name: 'ssjucrono', platform: 'reddit' },
  { name: 'tablatronix', platform: 'github' },
  { name: 'tybyte', platform: 'reddit' },
  { name: 'Unlucky_Quote6394', platform: 'reddit' },
  { name: 'wivaca2', platform: 'reddit' },
  { name: 'zero-degrees28', platform: 'reddit' },
].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))

// Selective restore categories. Mirrors BACKUP_CATEGORIES in apps/api/src/services/configService.js.
const RESTORE_CATEGORIES = [
  { key: 'devices', label: 'Devices', hint: 'Controllers, IPs, and hardware details.', tables: ['devices'] },
  { key: 'groups', label: 'Groups', hint: 'Groups plus device and group memberships.', tables: ['groups', 'group_members', 'group_children'] },
  { key: 'strips', label: 'Virtual Strips', hint: 'Multi-controller virtual strip chains and playback defaults.', tables: ['virtual_strips'] },
  { key: 'presets', label: 'Presets', hint: 'Saved device and group states.', tables: ['presets'] },
  { key: 'settings', label: 'Settings', hint: 'App settings, merged key by key.', tables: ['settings'] },
  { key: 'automations', label: 'Routines and automations', hint: 'Schedules, routines, and routine steps.', tables: ['schedules', 'routines', 'routine_steps'] },
  { key: 'spatial', label: 'Spatial layouts', hint: 'Dwellings, floors, rooms, and anchors.', tables: ['dwellings', 'floors', 'rooms', 'anchors'] },
  { key: 'studio', label: 'Studio palettes and timelines', hint: 'Animations, palettes, matrices, drawings, and 3D objects.', tables: ['animations', 'palettes', 'matrices', 'matrix_drawings', 'studio_objects'] },
]

const ALL_RESTORE_CATEGORIES = RESTORE_CATEGORIES.map((c) => c.key)

export function Settings() {
  const addToast = useUIStore(s => s.addToast)
  const liveWeatherWs = useUIStore(s => s.weatherState)
  const deviceIpClickAction = useUIStore(s => s.deviceIpClickAction)
  const setDeviceIpClickAction = useUIStore(s => s.setDeviceIpClickAction)
  const advancedMode = useUIStore(s => s.advancedMode)
  const setAdvancedMode = useUIStore(s => s.setAdvancedMode)
  const demoMode = useUIStore(s => s.demoMode)
  const setDemoMode = useUIStore(s => s.setDemoMode)
  const setClockSettings = useUIStore(s => s.setClockSettings)
  const cardColorAccents = useUIStore(s => s.cardColorAccents)
  const setCardColorAccents = useUIStore(s => s.setCardColorAccents)
  const showLiveCanvases = useUIStore(s => s.showLiveCanvases)
  const setShowLiveCanvases = useUIStore(s => s.setShowLiveCanvases)
  const commandPaletteIncludeKb = useUIStore(s => s.commandPaletteIncludeKb)
  const setCommandPaletteIncludeKb = useUIStore(s => s.setCommandPaletteIncludeKb)
  const quickColorPalette = useUIStore(s => s.quickColorPalette)
  const setQuickColorSlot = useUIStore(s => s.setQuickColorSlot)
  const resetQuickColorPalette = useUIStore(s => s.resetQuickColorPalette)
  const background = useUIStore(s => s.background)
  const setBackground = useUIStore(s => s.setBackground)
  const devices = useDeviceStore(s => s.devices)
  const groups = useGroupStore(s => s.groups)
  const { showInstallButton, openModal: openInstallModal } = usePWAInstall()
  const [settings, setSettings] = useState(DEFAULTS)
  const [loading, setLoading]   = useState(true)
  const [saveStatus, setSaveStatus] = useState('idle') // 'idle' | 'saving' | 'saved' | 'error'
  const [showUnitPromptModal, setShowUnitPromptModal] = useState(false)
  const [showDemoModal, setShowDemoModal] = useState(false)
  const [spotifyConnected, setSpotifyConnected] = useState(false)
  const [copiedSpotifyUri, setCopiedSpotifyUri] = useState(false)
  const [settingsQuery, setSettingsQuery] = useState('')
  const [wallpaperUploading, setWallpaperUploading] = useState(false)
  const wallpaperInputRef = useRef(null)
  const lastPatternRef = useRef('aurora')
  const backgroundType = getBackgroundType(background)
  useEffect(() => {
    if (backgroundType === 'pattern' && background.pattern) {
      lastPatternRef.current = background.pattern
    }
  }, [backgroundType, background.pattern])
  const searchResult = useMemo(() => filterSettingsSections(settingsQuery), [settingsQuery])
  const showSection = useCallback((id) => searchResult.matchedIds.has(id), [searchResult])
  const isFilteringSettings = settingsQuery.trim().length > 0

  useEffect(() => {
    if (searchResult.suggestedMediaTab) {
      setMediaTab(searchResult.suggestedMediaTab)
    }
  }, [searchResult.suggestedMediaTab])

  const handleWallpaperUpload = async (file) => {
    if (!file) return
    setWallpaperUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await settingsApi.uploadWallpaper(form)
      setBackground({ pattern: 'wallpaper', wallpaperUrl: res.url })
      addToast({ message: 'Background wallpaper uploaded', type: 'success' })
    } catch (err) {
      addToast({ message: `Wallpaper upload failed: ${err.message}`, type: 'error' })
    } finally {
      setWallpaperUploading(false)
      if (wallpaperInputRef.current) wallpaperInputRef.current.value = ''
    }
  }

  const handleWallpaperRemove = async () => {
    try {
      await settingsApi.deleteWallpaper()
      setBackground({ wallpaperUrl: null, pattern: background.pattern === 'wallpaper' ? 'none' : background.pattern })
      addToast({ message: 'Background wallpaper removed', type: 'info' })
    } catch (err) {
      addToast({ message: `Failed to remove wallpaper: ${err.message}`, type: 'error' })
    }
  }

  const [mediaTab, setMediaTab] = useState('spotify') // 'spotify' | 'musicassistant' | 'homeassistant' | 'scrobble' | 'webhook' | 'analyzer'
  const [mediaStatus, setMediaStatus] = useState(null)
  const [mediaSyncing, setMediaSyncing] = useState(false)
  const [showHaToken, setShowHaToken] = useState(false)
  const [showLastfmKey, setShowLastfmKey] = useState(false)
  const [haEntities, setHaEntities] = useState([])
  const [haTesting, setHaTesting] = useState(false)
  const [haTestError, setHaTestError] = useState(null)
  const [copiedWebhookCurl, setCopiedWebhookCurl] = useState(false)
  const [telegramStatus, setTelegramStatus] = useState(null)
  const [showTelegramToken, setShowTelegramToken] = useState(false)
  const [telegramTesting, setTelegramTesting] = useState(false)
  const [telegramTestResult, setTelegramTestResult] = useState(null)
  const [pairingCode, setPairingCode] = useState(null)
  const [agentCatalog, setAgentCatalog] = useState({ mcpCount: 0, acpCount: 0 })
  const spotifyRedirectUri = typeof window !== 'undefined'
    ? (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? `${window.location.origin}/api/spotify/callback`
        : `http://localhost:${window.location.port || '8301'}/api/spotify/callback`)
    : ''
  const [copiedApiToken, setCopiedApiToken]     = useState(false)
  const [copiedUpdateCmd, setCopiedUpdateCmd]   = useState(false)
  const [updatePlatform, setUpdatePlatform]     = useState('docker')
  const [showApiToken, setShowApiToken]         = useState(false)
  const [weatherData, setWeatherData] = useState(null)
  const [weatherSyncing, setWeatherSyncing] = useState(false)
  const [testingCondition, setTestingCondition] = useState(null)
  const [showMappingEditor, setShowMappingEditor] = useState(false)
  const [customMappings, setCustomMappings] = useState(null)
  // ── Device name sync state (everything selected unless deselected) ───────────
  const [nameSyncDeselected, setNameSyncDeselected] = useState(() => new Set())
  const [nameSyncing, setNameSyncing] = useState(false)
  const [nameSyncResult, setNameSyncResult] = useState(null)
  const [ledSyncing, setLedSyncing] = useState(false)
  const [ledSyncResult, setLedSyncResult] = useState(null)
  const [geoSupport] = useState(() => checkGeolocationSupport(
    typeof window === 'undefined'
      ? {}
      : { isSecureContext: window.isSecureContext, geolocation: navigator.geolocation },
  ))
  const { updateAvailable } = useUpdateCheck(__APP_VERSION__)

  // ── Backup & Restore state ───────────────────────────────────────────────────
  const [backupExporting, setBackupExporting]   = useState(false)
  const [restoreState, setRestoreState]         = useState('idle') // 'idle' | 'previewing' | 'importing'
  const [restorePreview, setRestorePreview]     = useState(null)   // parsed backup envelope before commit
  const [restoreMode, setRestoreMode]           = useState('merge') // 'merge' | 'replace'
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false)
  const [selectedCategories, setSelectedCategories] = useState(ALL_RESTORE_CATEGORIES)
  const fileInputRef = useRef(null)

  // ── Server time reference ────────────────────────────────────────────────────
  const [serverTime, setServerTime] = useState(null)
  useEffect(() => {
    systemApi.getTime().then(setServerTime).catch(() => {})
  }, [])

  // Device Names needs the list even on direct navigation (other views fetch on mount).
  useEffect(() => {
    if (useDeviceStore.getState().devices.length === 0) {
      useDeviceStore.getState().fetchDevices()
    }
  }, [])

  const debounceTimers = useRef({})
  const saveStatusTimer = useRef(null)
  const pendingUpdates = useRef({})

  useEffect(() => {
    return () => {
      Object.values(debounceTimers.current).forEach(clearTimeout)
      if (saveStatusTimer.current) clearTimeout(saveStatusTimer.current)
    }
  }, [])

  useEffect(() => {
    Promise.all([
      settingsApi.get(),
      spotifyApi.getStatus().catch(() => ({ connected: false })),
      mediaApi.getStatus().catch(() => null),
      telegramApi.getStatus().catch(() => null),
      agentsApi.getMcpTools().catch(() => ({ tools: [] })),
      agentsApi.getAcpAgents().catch(() => ({ agents: [] })),
      weatherApi.getCurrent().catch(() => ({ state: null, mappings: null }))
    ]).then(([s, spot, mStat, tgStat, mcpRes, acpRes, weather]) => {
      setSettings({ ...DEFAULTS, ...s })
      if (s.ui_wallpaper_version) {
        setBackground({ wallpaperUrl: `/api/settings/wallpaper?v=${s.ui_wallpaper_version}` })
      } else if (background?.wallpaperUrl) {
        setBackground({ wallpaperUrl: null })
      }
      if (s.advanced_mode !== undefined) {
        setAdvancedMode(s.advanced_mode === 'true')
      }
      if (s.demo_mode === '1' || s.demo_mode === 'true') {
        setDemoMode(true)
      }
      setSpotifyConnected(spot.connected)
      if (mStat) setMediaStatus(mStat)
      if (tgStat) {
        setTelegramStatus(tgStat)
        if (tgStat.ambiguousMode && !s.telegram_ambiguous_mode) {
          setSettings(prev => ({ ...prev, telegram_ambiguous_mode: tgStat.ambiguousMode }))
        }
        if (tgStat.pairingCodeActive) setPairingCode(tgStat.pairingCodeActive)
      }
      setAgentCatalog({
        mcpCount: mcpRes?.count ?? mcpRes?.tools?.length ?? 0,
        acpCount: acpRes?.agents?.length ?? 0,
      })
      setWeatherData(weather.state)
      setCustomMappings(weather.mappings)
      setLoading(false)
    }).catch(() => {
      setLoading(false)
      addToast({ message: 'Failed to load settings', type: 'error' })
    })
  }, [])

  // Sync live weather from WebSocket if available
  useEffect(() => {
    if (liveWeatherWs) {
      setWeatherData(liveWeatherWs)
    }
  }, [liveWeatherWs])

  const performSave = useCallback(async (updates) => {
    setSaveStatus('saving')
    try {
      await settingsApi.update(updates)
      if (updates.latitude !== undefined || updates.longitude !== undefined) {
        useAutomationStore.getState().fetchSunTimes().catch(() => {})
      }
      setSaveStatus('saved')
      if (saveStatusTimer.current) clearTimeout(saveStatusTimer.current)
      saveStatusTimer.current = setTimeout(() => {
        setSaveStatus('idle')
      }, 2500)
    } catch {
      setSaveStatus('error')
      addToast({ message: 'Failed to auto-save settings', type: 'error' })
    }
  }, [addToast])

  const handleImmediateChange = useCallback((key, value) => {
    if (debounceTimers.current[key]) {
      clearTimeout(debounceTimers.current[key])
      delete debounceTimers.current[key]
    }
    delete pendingUpdates.current[key]
    setSettings(s => ({ ...s, [key]: value }))
    // Push clock display keys into shared state so the sidebar chip
    // reflects the change instantly without a remount.
    if (key === 'time_chip_enabled') setClockSettings({ enabled: value !== '0' })
    if (key === 'time_chip_style') setClockSettings({ style: value })
    if (key === 'time_zone') setClockSettings({ timeZone: value })
    performSave({ [key]: value })
  }, [performSave, setClockSettings])

  const handleDebouncedChange = useCallback((key, value) => {
    setSettings(s => ({ ...s, [key]: value }))
    pendingUpdates.current[key] = value

    if (debounceTimers.current[key]) {
      clearTimeout(debounceTimers.current[key])
    }

    debounceTimers.current[key] = setTimeout(() => {
      delete debounceTimers.current[key]
      const val = pendingUpdates.current[key]
      delete pendingUpdates.current[key]
      performSave({ [key]: val })
    }, 400)
  }, [performSave])

  const handleBlur = useCallback((key) => {
    if (debounceTimers.current[key]) {
      clearTimeout(debounceTimers.current[key])
      delete debounceTimers.current[key]
      if (key === 'location') {
        const updates = {}
        if ('latitude' in pendingUpdates.current) {
          updates.latitude = pendingUpdates.current.latitude
          delete pendingUpdates.current.latitude
        }
        if ('longitude' in pendingUpdates.current) {
          updates.longitude = pendingUpdates.current.longitude
          delete pendingUpdates.current.longitude
        }
        if (Object.keys(updates).length > 0) {
          performSave(updates)
        }
      } else if (key in pendingUpdates.current) {
        const val = pendingUpdates.current[key]
        delete pendingUpdates.current[key]
        performSave({ [key]: val })
      }
    }
  }, [performSave])

  const handleToggleAdvancedMode = useCallback((e) => {
    const val = e.target.checked
    setAdvancedMode(val)
    handleImmediateChange('advanced_mode', val ? 'true' : 'false')
  }, [handleImmediateChange, setAdvancedMode])

  const handleConfirmEnableDemo = useCallback(async () => {
    try {
      setShowDemoModal(false)
      await settingsApi.update({ demo_mode: '1' })
      setDemoMode(true)
      setSettings(s => ({ ...s, demo_mode: '1' }))
      await Promise.all([
        useDeviceStore.getState().fetchDevices(),
        useGroupStore.getState().fetchGroups(),
        useSpatialStore.getState().fetchHierarchy(),
      ])
      addToast({
        message: 'Demo Mode enabled. Virtual controllers and companion floorplan loaded.',
        type: 'success',
      })
    } catch (err) {
      addToast({
        message: `Failed to enable demo mode: ${err.message}`,
        type: 'error',
      })
    }
  }, [setDemoMode, addToast])

  const handleDisableDemo = useCallback(async () => {
    try {
      await settingsApi.update({ demo_mode: '0' })
      setDemoMode(false)
      setSettings(s => ({ ...s, demo_mode: '0' }))
      await Promise.all([
        useDeviceStore.getState().fetchDevices(),
        useGroupStore.getState().fetchGroups(),
        useSpatialStore.getState().fetchHierarchy(),
      ])
      addToast({
        message: 'Demo Mode disabled. Physical devices restored.',
        type: 'success',
      })
    } catch (err) {
      addToast({
        message: `Failed to exit demo mode: ${err.message}`,
        type: 'error',
      })
    }
  }, [setDemoMode, addToast])

  const handleLocationChange = useCallback((lat, lng, immediate = true) => {
    const latStr = String(lat)
    const lngStr = String(lng)
    setSettings(s => ({ ...s, latitude: latStr, longitude: lngStr }))
    if (settings.unit_prompt_shown !== 'true') {
      setShowUnitPromptModal(true)
    }

    if (immediate) {
      if (debounceTimers.current.location) clearTimeout(debounceTimers.current.location)
      delete pendingUpdates.current.latitude
      delete pendingUpdates.current.longitude
      performSave({ latitude: latStr, longitude: lngStr })
    } else {
      pendingUpdates.current.latitude = latStr
      pendingUpdates.current.longitude = lngStr
      if (debounceTimers.current.location) clearTimeout(debounceTimers.current.location)
      debounceTimers.current.location = setTimeout(() => {
        delete debounceTimers.current.location
        const updates = {
          latitude: pendingUpdates.current.latitude,
          longitude: pendingUpdates.current.longitude,
        }
        delete pendingUpdates.current.latitude
        delete pendingUpdates.current.longitude
        performSave(updates)
      }, 400)
    }
  }, [performSave, settings.unit_prompt_shown])

  const handleSelectUnitPreference = useCallback(async (choice) => {
    const updated = {
      unit_prompt_shown: 'true',
    }
    if (choice) updated.unit_system = choice

    setSettings(s => ({ ...s, ...updated }))
    setShowUnitPromptModal(false)
    performSave(updated)
    if (choice) {
      addToast({ message: `Unit system set to ${choice}`, type: 'success' })
    }
  }, [performSave, addToast])

  const handleCopyUpdateCmd = useCallback(async () => {
    const cmd = updatePlatform === 'proxmox'
      ? 'pct exec <CTID> -- update-wledashboard'
      : 'docker compose pull && docker compose up -d'
    const ok = await copyToClipboard(cmd)
    if (ok) {
      setCopiedUpdateCmd(true)
      setTimeout(() => setCopiedUpdateCmd(false), 2000)
      addToast({ message: 'Update command copied to clipboard', type: 'success' })
    } else {
      addToast({ message: 'Failed to copy update command', type: 'error' })
    }
  }, [updatePlatform, addToast])

  // ── Device Name Sync ─────────────────────────────────────────────────────────
  const handleNameSync = useCallback(async () => {
    const ids = sortedByName(devices).filter(d => !nameSyncDeselected.has(d.id)).map(d => d.id)
    if (ids.length === 0 || nameSyncing) return
    setNameSyncing(true)
    setNameSyncResult(null)
    try {
      const out = await devicesApi.syncNames(ids)
      await useDeviceStore.getState().fetchDevices()
      setNameSyncResult(out)
      if (out.failed === 0) {
        addToast({ message: `Device names synced: ${out.updated} updated, ${out.unchanged} unchanged`, type: 'success' })
      } else {
        addToast({ message: `Name sync finished with ${out.failed} failure${out.failed === 1 ? '' : 's'}`, type: 'error' })
      }
    } catch (err) {
      addToast({ message: `Name sync failed: ${err.message}`, type: 'error' })
    } finally {
      setNameSyncing(false)
    }
  }, [devices, nameSyncDeselected, nameSyncing, addToast])

  // ── Device LED Count Sync ────────────────────────────────────────────────────
  const handleLedSync = useCallback(async () => {
    const ids = sortedByName(devices).filter(d => !nameSyncDeselected.has(d.id)).map(d => d.id)
    if (ids.length === 0 || ledSyncing) return
    setLedSyncing(true)
    setLedSyncResult(null)
    try {
      const out = await devicesApi.syncLedCounts(ids)
      await useDeviceStore.getState().fetchDevices()
      setLedSyncResult(out)
      if (out.failed === 0) {
        addToast({ message: `LED counts synced: ${out.updated} updated, ${out.unchanged} unchanged`, type: 'success' })
      } else {
        addToast({ message: `LED sync finished with ${out.failed} failure${out.failed === 1 ? '' : 's'}`, type: 'error' })
      }
    } catch (err) {
      addToast({ message: `LED sync failed: ${err.message}`, type: 'error' })
    } finally {
      setLedSyncing(false)
    }
  }, [devices, nameSyncDeselected, ledSyncing, addToast])

  const toggleNameSyncDevice = useCallback((id) => {
    setNameSyncDeselected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // ── Backup Export ────────────────────────────────────────────────────────────
  const handleBackupExport = useCallback(async () => {
    setBackupExporting(true)
    try {
      const config = await configApi.export()
      const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const ts = new Date().toISOString().slice(0, 10)
      a.href = url
      a.download = `wledashboard-backup-v${__APP_VERSION__}-${ts}.json`
      a.click()
      URL.revokeObjectURL(url)
      addToast({ message: 'Backup downloaded successfully', type: 'success' })
    } catch (err) {
      addToast({ message: `Backup failed: ${err.message}`, type: 'error' })
    } finally {
      setBackupExporting(false)
    }
  }, [addToast])

  // ── Restore: File Selection & Preview ────────────────────────────────────────
  const handleRestoreFileSelect = useCallback((e) => {
    const file = e.target.files?.[0]
    if (!fileInputRef.current) return
    fileInputRef.current.value = ''
    if (!file) return

    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result)
        if (!parsed?.data || typeof parsed.data !== 'object') {
          addToast({ message: 'Invalid backup file: missing data envelope', type: 'error' })
          return
        }
        setRestorePreview(parsed)
        setRestoreState('previewing')
        setSelectedCategories(ALL_RESTORE_CATEGORIES)
        setRestoreMode('merge')
        setShowReplaceConfirm(false)
      } catch {
        addToast({ message: 'Invalid backup file: could not parse JSON', type: 'error' })
      }
    }
    reader.readAsText(file)
  }, [addToast])

  const handleRestoreDismiss = useCallback(() => {
    setRestorePreview(null)
    setRestoreState('idle')
    setShowReplaceConfirm(false)
    setSelectedCategories(ALL_RESTORE_CATEGORIES)
    setRestoreMode('merge')
  }, [])

  const toggleRestoreCategory = useCallback((key) => {
    setSelectedCategories((prev) => (
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    ))
    setShowReplaceConfirm(false)
  }, [])

  // ── Restore: Commit ──────────────────────────────────────────────────────────
  const handleRestoreCommit = useCallback(async () => {
    if (!restorePreview?.data || selectedCategories.length === 0) return
    setRestoreState('importing')
    try {
      const scoped = selectedCategories.length < ALL_RESTORE_CATEGORIES.length
      const result = await configApi.import(
        restorePreview.data,
        restoreMode,
        scoped ? selectedCategories : undefined,
      )
      const skippedCount = Object.values(result.skipped ?? {}).reduce((n, v) => n + v, 0)
      addToast({
        message: `Restore complete. Devices: ${result.stats.devices}, Routines: ${result.stats.routines}, Rooms: ${result.stats.rooms}${skippedCount > 0 ? `, Skipped orphans: ${skippedCount}` : ''}`,
        type: 'success',
      })
      if ((result.warnings ?? []).length > 0) {
        addToast({ message: result.warnings[0], type: 'error' })
      }
      setRestorePreview(null)
      setRestoreState('idle')
      setShowReplaceConfirm(false)
      setSelectedCategories(ALL_RESTORE_CATEGORIES)

      await Promise.allSettled([
        useDeviceStore.getState().fetchDevices(),
        useGroupStore.getState().fetchGroups(),
        useSpatialStore.getState().fetchHierarchy(),
        useAutomationStore.getState().fetchAutomation(),
        useStudioStore.getState().fetchStudioData(),
        useStripStore.getState().fetchStrips(),
        settingsApi.get().then((fresh) => {
          if (fresh && typeof fresh === 'object') setSettings((s) => ({ ...s, ...fresh }))
        }),
      ])
    } catch (err) {
      addToast({ message: `Restore failed: ${err.message}`, type: 'error' })
      setRestoreState('previewing')
    }
  }, [restorePreview, restoreMode, selectedCategories, addToast])

  if (loading) {
    return (
      <main className={styles.page}>
        <h1 className={styles.title}>Settings</h1>
        <div className={styles.skeleton} />
      </main>
    )
  }

  return (
    <main className={styles.page} id="main-content">
      <header className={styles.pageHeader}>
        <h1 className={styles.title}>Settings</h1>
        <div className={styles.saveStatusBadge} aria-live="polite">
          {saveStatus === 'saving' && (
            <span className={styles.savingText}>
              <svg className={styles.savingSpinner} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
                <path d="M3 3v5h5"/>
              </svg>
              Saving...
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className={styles.savedText}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Saved
            </span>
          )}
          {saveStatus === 'error' && (
            <span className={styles.errorText}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              Failed to save
            </span>
          )}
          {saveStatus === 'idle' && (
            <span className={styles.idleText}>
              All changes saved
            </span>
          )}
        </div>
      </header>

      {updateAvailable && (
        <div className={styles.updateBanner}>
          <div className={styles.updateBannerText}>
            <h3>Update Available: v{updateAvailable}</h3>
            <p>A new version of WLEDashboard is available! You can update seamlessly without losing any data or configuration.</p>
          </div>
          <div className={styles.updateInstructions}>
            <div className={styles.updatePlatformHeader}>
              <p className={styles.updateInstructionsHeader}>Select your deployment platform:</p>
              <div className={styles.platformToggleGroup} role="tablist" aria-label="Deployment platform">
                <button
                  type="button"
                  role="tab"
                  aria-selected={updatePlatform === 'docker'}
                  className={[styles.platformToggleBtn, updatePlatform === 'docker' && styles.platformToggleActive].filter(Boolean).join(' ')}
                  onClick={() => setUpdatePlatform('docker')}
                >
                  Docker Compose
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={updatePlatform === 'proxmox'}
                  className={[styles.platformToggleBtn, updatePlatform === 'proxmox' && styles.platformToggleActive].filter(Boolean).join(' ')}
                  onClick={() => setUpdatePlatform('proxmox')}
                >
                  Proxmox VE (LXC)
                </button>
              </div>
            </div>

            {updatePlatform === 'docker' ? (
              <>
                <p className={styles.updateInstructionsHeader}>Run the following command in your terminal where docker-compose.yml resides:</p>
                <div className={styles.updateCodeRow}>
                  <code className={styles.updateCodeBlock}>docker compose pull &amp;&amp; docker compose up -d</code>
                  <button
                    type="button"
                    className={[styles.copyUpdateBtn, copiedUpdateCmd && styles.copyUpdateBtnCopied].filter(Boolean).join(' ')}
                    onClick={handleCopyUpdateCmd}
                    title="Copy update command to clipboard"
                    aria-label="Copy update command to clipboard"
                  >
                    {copiedUpdateCmd ? (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        <span>Copy Command</span>
                      </>
                    )}
                  </button>
                </div>
                <div className={styles.updateTipsRow}>
                  <span className={styles.updateTip}>
                    <strong>Port 3001 Bookmarks:</strong> If upgrading from versions prior to v0.21.0, map <code>3001:8301</code> under ports in your docker-compose.yml to preserve bookmarks.
                  </span>
                  <span className={styles.updateTip}>
                    <strong>Watchtower:</strong> Automated background updates can be enabled by uncommenting the <code>com.centurylinklabs.watchtower.enable=true</code> label in your docker-compose.yml.
                  </span>
                </div>
              </>
            ) : (
              <>
                <p className={styles.updateInstructionsHeader}>From your Proxmox host shell (replace &lt;CTID&gt; with your container ID):</p>
                <div className={styles.updateCodeRow}>
                  <code className={styles.updateCodeBlock}>pct exec &lt;CTID&gt; -- update-wledashboard</code>
                  <button
                    type="button"
                    className={[styles.copyUpdateBtn, copiedUpdateCmd && styles.copyUpdateBtnCopied].filter(Boolean).join(' ')}
                    onClick={handleCopyUpdateCmd}
                    title="Copy update command to clipboard"
                    aria-label="Copy update command to clipboard"
                  >
                    {copiedUpdateCmd ? (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        <span>Copy Command</span>
                      </>
                    )}
                  </button>
                </div>
                <div className={styles.updateTipsRow}>
                  <span className={styles.updateTip}>
                    <strong>Inside Container Shell:</strong> If logged into the container console via <code>pct enter &lt;CTID&gt;</code>, you can run <code>update-wledashboard</code> directly.
                  </span>
                  <span className={styles.updateTip}>
                    <strong>Data Persistence:</strong> All SQLite database tables and configuration files in <code>/opt/wledashboard/data</code> are fully preserved during upgrades.
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className={styles.settingsSearchBar} role="search" aria-label="Search settings">
        <input
          type="search"
          className={styles.settingsSearchInput}
          placeholder="Search settings (e.g. music assistant, crate, wallpaper, mqtt, backup)..."
          value={settingsQuery}
          onChange={e => setSettingsQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') setSettingsQuery('') }}
          aria-label="Filter settings sections"
        />
        {isFilteringSettings && (
          <div className={styles.settingsSearchMeta}>
            <span>{searchResult.totalMatched} of {SETTINGS_SECTIONS.length} sections</span>
            <button
              type="button"
              className={styles.nudgeSmallBtn}
              onClick={() => setSettingsQuery('')}
            >
              Clear
            </button>
          </div>
        )}
      </div>

      <div className={styles.sections}>
        {isFilteringSettings && searchResult.totalMatched === 0 && (
          <div className={styles.settingsEmptyState}>
            <p>No settings sections matched &ldquo;{settingsQuery.trim()}&rdquo;.</p>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setSettingsQuery('')}
            >
              Clear search
            </button>
          </div>
        )}

        {/* Time & Clock */}
        <section className={styles.section} aria-labelledby="time-heading" hidden={!showSection('time')}>
          <h2 id="time-heading" className={styles.sectionTitle}>Time & Clock</h2>
          <p className={styles.sectionDesc}>
            Schedules and automations run on server time, which follows the host clock (Docker, Proxmox, and Unraid hosts all synchronize via NTP). No separate NTP setup is needed inside WLEDashboard.
            {serverTime && (
              <> Server time is currently <strong>{new Date(serverTime.serverTime).toLocaleString()}</strong> ({serverTime.timezone}).</>
            )}
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Sidebar Clock"
              hint="Show a live server clock in the sidebar footer"
              id="time_chip_enabled"
            >
              <div className={styles.unitToggleGroup}>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, settings.time_chip_enabled !== '0' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => handleImmediateChange('time_chip_enabled', '1')}
                >
                  On
                </button>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, settings.time_chip_enabled === '0' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => handleImmediateChange('time_chip_enabled', '0')}
                >
                  Off
                </button>
              </div>
            </SettingField>

            <SettingField
              label="Clock Style"
              hint="How much detail the sidebar clock shows"
              id="time_chip_style"
            >
              <select
                className={styles.selectInput}
                value={settings.time_chip_style}
                onChange={e => handleImmediateChange('time_chip_style', e.target.value)}
                aria-label="Clock style"
              >
                {TIME_CHIP_STYLES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </SettingField>

            <SettingField
              label="Display Time Zone"
              hint="Local follows this browser. Automations always use server time."
              id="time_zone"
            >
              <select
                className={styles.selectInput}
                value={settings.time_zone}
                onChange={e => handleImmediateChange('time_zone', e.target.value)}
                aria-label="Display time zone"
              >
                {TIME_ZONES.map(z => (
                  <option key={z} value={z}>{z === 'local' ? 'Local (browser)' : z}</option>
                ))}
              </select>
            </SettingField>
          </div>
        </section>

        {/* Unit System & Display */}
        <section className={styles.section} aria-labelledby="units-heading" hidden={!showSection('units')}>
          <h2 id="units-heading" className={styles.sectionTitle}>Display & Unit System</h2>
          <p className={styles.sectionDesc}>
            Choose your preferred measurement system for 3D Spatial View room dimensions and layout positioning.
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Room Dimension Units"
              hint="Imperial (Feet - ft) or Metric (Meters - m)"
              id="unit_system"
            >
              <div className={styles.unitToggleGroup}>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, settings.unit_system === 'imperial' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => handleImmediateChange('unit_system', 'imperial')}
                >
                  Imperial (ft)
                </button>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, settings.unit_system === 'metric' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => handleImmediateChange('unit_system', 'metric')}
                >
                  Metric (m)
                </button>
              </div>
            </SettingField>

            <SettingField
              label="Device Card IP Click Action"
              hint="Choose default behavior when clicking a controller's IP address on the dashboard"
              id="ip_click_action"
            >
              <div className={styles.unitToggleGroup}>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, deviceIpClickAction === 'menu' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => setDeviceIpClickAction('menu')}
                  title="Prompt with Open Web UI and Copy IP options"
                >
                  Action Menu
                </button>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, deviceIpClickAction === 'open' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => setDeviceIpClickAction('open')}
                  title="Directly launch the WLED instance in a new browser tab"
                >
                  Open in New Tab
                </button>
                <button
                  type="button"
                  className={[styles.unitToggleBtn, deviceIpClickAction === 'copy' && styles.unitToggleActive].filter(Boolean).join(' ')}
                  onClick={() => setDeviceIpClickAction('copy')}
                  title="Directly copy the IP address to clipboard"
                >
                  Copy IP
                </button>
              </div>
            </SettingField>

            <SettingField
              label="Interactive Demo Mode"
              hint="Test-drive WLEDashboard with simulated virtual controllers and a companion 3D spatial floorplan"
              id="demo_mode"
            >
              {demoMode ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <span className={styles.demoActiveBadge}>
                    <span className={styles.demoActiveDot}></span>
                    Active
                  </span>
                  <button
                    type="button"
                    className={styles.unitToggleBtn}
                    onClick={handleDisableDemo}
                  >
                    Exit Demo Mode
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={styles.promptBtnPrimary}
                  onClick={() => setShowDemoModal(true)}
                  style={{ height: '36px', padding: '0 1.25rem' }}
                >
                  Enable Demo Mode
                </button>
              )}
            </SettingField>
          </div>
        </section>

        {/* Appearance & Command Palette */}
        <section className={styles.section} aria-labelledby="appearance-heading" hidden={!showSection('appearance')}>
          <h2 id="appearance-heading" className={styles.sectionTitle}>Appearance &amp; Command Palette</h2>
          <p className={styles.sectionDesc}>
            Configure workspace surface styling, live optical strip canvases, shared card swatches, and global Ctrl+K search scope.
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Card Background Gradient & Color Perimeter Ring"
              hint="Off by default for a clean, neutral corporate surface. Enable to tint card backgrounds and perimeter borders with active device colors."
              id="card_color_accents"
            >
              <Toggle
                id="card_color_accents"
                checked={cardColorAccents}
                onChange={(val) => {
                  setCardColorAccents(val)
                  addToast({
                    message: val ? 'Enabled card ambient gradient & color perimeter ring' : 'Corporate Clean mode enabled: neutral card surfaces & borders',
                    type: 'info',
                    duration: 2200,
                  })
                }}
              />
            </SettingField>

            <SettingField
              label="Show Live Pixel Canvases on Cards"
              hint="Animates recessed optical LED bars in real time (pauses automatically when Reduced Motion is active)."
              id="show_live_canvases"
            >
              <Toggle
                id="show_live_canvases"
                checked={showLiveCanvases}
                onChange={(val) => setShowLiveCanvases(val)}
              />
            </SettingField>

            <SettingField
              label="Quick Card Color Palette (6 Predefined Slots)"
              hint="Click any slot to customize across every card, or reset back to the factory 6 swatches."
              id="quick_color_palette"
            >
              <div className={styles.paletteControlRow}>
                <div className={styles.paletteSwatches}>
                  {quickColorPalette.map((slotHex, idx) => (
                    <label
                      key={idx}
                      className={styles.paletteSlot}
                      style={{ backgroundColor: slotHex }}
                      title={`Edit slot ${idx + 1} (${slotHex.toUpperCase()})`}
                    >
                      <input
                        type="color"
                        value={slotHex}
                        onChange={(e) => setQuickColorSlot(idx, e.target.value)}
                        aria-label={`Customize quick palette slot ${idx + 1}`}
                      />
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  className={styles.resetPaletteBtn}
                  disabled={isDefaultQuickPalette(quickColorPalette)}
                  onClick={() => {
                    resetQuickColorPalette()
                    addToast({ message: 'Quick card color palette reset to defaults', type: 'info', duration: 2200 })
                  }}
                >
                  Reset Color Palette
                </button>
              </div>
            </SettingField>

            <SettingField
              label="Include Knowledgebase (Guides & Docs) in Ctrl+K Search"
              hint="Shows matching Guides & Docs under a dedicated DOCS section below hardware controls. Use '?' prefix in Ctrl+K to query docs anytime."
              id="cmd_include_kb"
            >
              <Toggle
                id="cmd_include_kb"
                checked={commandPaletteIncludeKb}
                onChange={(val) => setCommandPaletteIncludeKb(val)}
              />
            </SettingField>
          </div>
        </section>

        {/* Background & Ambiance */}
        <section className={styles.section} aria-labelledby="background-heading" hidden={!showSection('background')}>
          <h2 id="background-heading" className={styles.sectionTitle}>Background & Ambiance</h2>
          <p className={styles.sectionDesc}>
            Choose between a live ambient pattern or a custom uploaded wallpaper behind every view.
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Background Type"
              hint="Turn off background dressing, pick an ambient pattern, or upload a custom wallpaper"
              id="bg_type"
            >
              <div className={styles.unitToggleGroup} role="group" aria-label="Background type">
                {BACKGROUND_TYPES.map(t => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={backgroundType === t.id}
                    className={[styles.unitToggleBtn, backgroundType === t.id && styles.unitToggleActive].filter(Boolean).join(' ')}
                    onClick={() => {
                      if (t.id === 'none') {
                        setBackground({ pattern: 'none' })
                      } else if (t.id === 'wallpaper') {
                        setBackground({ pattern: 'wallpaper' })
                      } else {
                        setBackground({ pattern: lastPatternRef.current || 'aurora' })
                      }
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </SettingField>

            {backgroundType === 'pattern' && (
              <SettingField
                label="Pattern"
                hint="Subtle shell dressing behind every view"
                id="bg_pattern"
              >
                <select
                  className={styles.selectInput}
                  value={PATTERN_OPTIONS.some(p => p.id === background.pattern) ? background.pattern : 'aurora'}
                  onChange={e => {
                    lastPatternRef.current = e.target.value
                    setBackground({ pattern: e.target.value })
                  }}
                  aria-label="Background pattern"
                >
                  {PATTERN_OPTIONS.map(p => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              </SettingField>
            )}

            {backgroundType === 'wallpaper' && (
              <>
                <SettingField
                  label="Wallpaper Image"
                  hint="PNG, JPEG, WEBP, or GIF up to 10 MB. Stored on the server so all LAN browsers share it."
                  id="bg_wallpaper_upload"
                >
                  <div className={styles.wallpaperActionRow}>
                    <input
                      ref={wallpaperInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      style={{ display: 'none' }}
                      onChange={e => handleWallpaperUpload(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={wallpaperUploading}
                      onClick={() => wallpaperInputRef.current?.click()}
                    >
                      {wallpaperUploading ? 'Uploading...' : (background.wallpaperUrl ? 'Replace Wallpaper' : 'Upload Wallpaper')}
                    </button>
                    {background.wallpaperUrl && (
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={handleWallpaperRemove}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </SettingField>

                {background.wallpaperUrl && (
                  <div className={styles.wallpaperPreviewBox} aria-label="Wallpaper preview">
                    <div
                      className={styles.wallpaperPreviewInner}
                      style={buildWallpaperStyle({
                        url: background.wallpaperUrl,
                        fit: background.wallpaperFit,
                        position: background.wallpaperPosition,
                        opacity: background.wallpaperOpacity,
                        blur: background.wallpaperBlur,
                      })}
                    />
                  </div>
                )}

                <SettingField
                  label="Display Mode"
                  hint="How the wallpaper scales or repeats across the viewport"
                  id="bg_wallpaper_fit"
                >
                  <div className={styles.unitToggleGroup}>
                    {WALLPAPER_FIT_MODES.map(m => (
                      <button
                        key={m.id}
                        type="button"
                        className={[styles.unitToggleBtn, (background.wallpaperFit || 'cover') === m.id && styles.unitToggleActive].filter(Boolean).join(' ')}
                        onClick={() => setBackground({ wallpaperFit: m.id })}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </SettingField>

                {['cover', 'contain', 'center'].includes(background.wallpaperFit || 'cover') && (
                  <SettingField
                    label="Alignment"
                    hint="Anchor position for the image"
                    id="bg_wallpaper_pos"
                  >
                    <select
                      id="bg_wallpaper_pos"
                      className={styles.selectInput}
                      value={background.wallpaperPosition || 'center'}
                      onChange={e => setBackground({ wallpaperPosition: e.target.value })}
                      aria-label="Wallpaper alignment"
                    >
                      {WALLPAPER_POSITIONS.map(p => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </SettingField>
                )}

                <SettingField
                  label={`Opacity (${Math.round((background.wallpaperOpacity ?? 0.35) * 100)}%)`}
                  hint="Keep subtle so cards and controls stay legible"
                  id="bg_wallpaper_opacity"
                >
                  <input
                    id="bg_wallpaper_opacity"
                    type="range"
                    min="0.05"
                    max="1"
                    step="0.05"
                    value={background.wallpaperOpacity ?? 0.35}
                    onChange={e => setBackground({ wallpaperOpacity: Number(e.target.value) })}
                  />
                </SettingField>

                <SettingField
                  label={`Blur (${background.wallpaperBlur ?? 0}px)`}
                  hint="Optional soft blur behind translucent surfaces"
                  id="bg_wallpaper_blur"
                >
                  <input
                    id="bg_wallpaper_blur"
                    type="range"
                    min="0"
                    max="24"
                    step="1"
                    value={background.wallpaperBlur ?? 0}
                    onChange={e => setBackground({ wallpaperBlur: Number(e.target.value) })}
                  />
                </SettingField>
              </>
            )}

            {background.pattern !== 'none' && background.pattern !== 'wallpaper' && (
              <SettingField
                label="Color Source"
                hint="Fixed color or live light output"
                id="bg_mode"
              >
                <div className={styles.unitToggleGroup}>
                  {BACKGROUND_MODES.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      className={[styles.unitToggleBtn, background.mode === m.id && styles.unitToggleActive].filter(Boolean).join(' ')}
                      onClick={() => setBackground({ mode: m.id, targetId: null })}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </SettingField>
            )}

            {background.pattern !== 'none' && background.pattern !== 'wallpaper' && background.mode === 'custom' && (
              <SettingField
                label="Pattern Color"
                hint="Tint for the pattern"
                id="bg_color"
              >
                <input
                  type="color"
                  value={background.color}
                  onChange={e => setBackground({ color: e.target.value })}
                  className={styles.mappingColorInput}
                  aria-label="Pattern color"
                />
              </SettingField>
            )}

            {background.pattern !== 'none' && background.pattern !== 'wallpaper' && background.mode === 'device' && (
              <SettingField
                label="Follow Device"
                hint="Pattern follows this light in real time"
                id="bg_device"
              >
                <select
                  className={styles.selectInput}
                  value={background.targetId ?? ''}
                  onChange={e => setBackground({ targetId: e.target.value || null })}
                  aria-label="Background device"
                >
                  <option value="">Select a device...</option>
                  {sortedByName(devices).map(d => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </SettingField>
            )}

            {background.pattern !== 'none' && background.pattern !== 'wallpaper' && background.mode === 'group' && (
              <SettingField
                label="Follow Group"
                hint="Pattern follows the blended group output"
                id="bg_group"
              >
                <select
                  className={styles.selectInput}
                  value={background.targetId ?? ''}
                  onChange={e => setBackground({ targetId: e.target.value || null })}
                  aria-label="Background group"
                >
                  <option value="">Select a group...</option>
                  {sortedByName(groups).map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </SettingField>
            )}
          </div>
        </section>

        {/* Spatial View Options */}
        <section className={styles.section} aria-labelledby="spatial-heading" hidden={!showSection('spatial')}>
          <h2 id="spatial-heading" className={styles.sectionTitle}>Spatial View</h2>
          <p className={styles.sectionDesc}>
            Configure your 3D digital twin experience.
          </p>
          <div className={styles.fields}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem 0' }}>
              <div>
                <h4 style={{ margin: '0 0 0.25rem 0', color: 'var(--text-primary)', fontSize: '0.95rem', fontWeight: 600 }}>Play Globe Intro</h4>
                <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.85rem' }}>Show the futuristic Earth animation zooming into your location on load.</p>
              </div>
              <label className={styles.switch}>
                <input
                  type="checkbox"
                  checked={settings.spatial_intro_enabled !== 'false' && settings.spatial_intro_enabled !== false}
                  onChange={(e) => handleImmediateChange('spatial_intro_enabled', e.target.checked ? 'true' : 'false')}
                />
                <span className={styles.slider}></span>
              </label>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem 0' }}>
              <div>
                <h4 style={{ margin: '0 0 0.25rem 0', color: 'var(--text-primary)', fontSize: '0.95rem', fontWeight: 600 }}>Swap Mouse Buttons</h4>
                <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.85rem' }}>Left drag rotates and right drag pans, instead of the default left pan and right rotate.</p>
              </div>
              <label className={styles.switch}>
                <input
                  type="checkbox"
                  checked={settings.spatial_swap_mouse === '1' || settings.spatial_swap_mouse === true}
                  onChange={(e) => handleImmediateChange('spatial_swap_mouse', e.target.checked ? '1' : '0')}
                />
                <span className={styles.slider}></span>
              </label>
            </div>
          </div>
        </section>

        {/* Polling */}
        <section className={styles.section} aria-labelledby="polling-heading" hidden={!showSection('polling')}>
          <h2 id="polling-heading" className={styles.sectionTitle}>Polling</h2>
          <p className={styles.sectionDesc}>
            How often WLEDashboard fetches state from each device. Lower values
            are more responsive but increase network traffic.
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Device poll interval"
              hint="Milliseconds between state requests per device"
              id="poll_interval_ms"
            >
              <NumberInput
                id="poll_interval_ms"
                value={settings.poll_interval_ms}
                onChange={v => handleDebouncedChange('poll_interval_ms', v)}
                onBlur={() => handleBlur('poll_interval_ms')}
                min={1000}
                max={60000}
                step={500}
                unit="ms"
              />
            </SettingField>

            <SettingField
              label="mDNS scan interval"
              hint="How often to scan for new WLED devices on the network"
              id="mdns_scan_interval_ms"
            >
              <NumberInput
                id="mdns_scan_interval_ms"
                value={settings.mdns_scan_interval_ms}
                onChange={v => handleDebouncedChange('mdns_scan_interval_ms', v)}
                onBlur={() => handleBlur('mdns_scan_interval_ms')}
                min={5000}
                max={300000}
                step={5000}
                unit="ms"
              />
            </SettingField>
          </div>
        </section>

        {/* Device Names */}
        <section className={styles.section} aria-labelledby="names-heading" hidden={!showSection('names')}>
          <h2 id="names-heading" className={styles.sectionTitle}>Device Names</h2>
          <p className={styles.sectionDesc}>
            Pull the friendly name stored on each controller (the Name field in
            the WLED Config UI) and save it here. Select specific devices or
            sync them all. LED counts sync the same way and set the hard
            bookends for virtual strip ranges.
          </p>
          {devices.length === 0 ? (
            <p className={styles.sectionDesc}>No devices registered yet.</p>
          ) : (
            <>
              <div className={styles.nameSyncToolbar}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setNameSyncDeselected(new Set())}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setNameSyncDeselected(new Set(devices.map(d => d.id)))}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className={styles.syncNowBtn}
                  disabled={nameSyncing || ledSyncing || devices.every(d => nameSyncDeselected.has(d.id))}
                  onClick={handleNameSync}
                >
                  {nameSyncing ? 'Syncing...' : 'Sync Names'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={nameSyncing || ledSyncing || devices.every(d => nameSyncDeselected.has(d.id))}
                  onClick={handleLedSync}
                >
                  {ledSyncing ? 'Syncing...' : 'Sync LED Counts'}
                </button>
              </div>
              <div className={styles.nameSyncList} role="group" aria-label="Devices to sync">
                {sortedByName(devices).map(dev => {
                  const selected = !nameSyncDeselected.has(dev.id)
                  return (
                    <label
                      key={dev.id}
                      className={[styles.nameSyncItem, selected && styles.nameSyncItemActive].filter(Boolean).join(' ')}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleNameSyncDevice(dev.id)}
                        className={styles.nameSyncCheckbox}
                      />
                      <span className={[styles.nameSyncDot, dev.is_online ? styles.nameSyncDotOnline : styles.nameSyncDotOffline].join(' ')} />
                      <span className={styles.nameSyncTitle}>{dev.name}</span>
                      <span className={styles.nameSyncSub}>
                        {dev.ip_address} • {dev.led_count != null ? `${dev.led_count} LEDs` : 'LEDs unknown'}
                      </span>
                    </label>
                  )
                })}
              </div>
              {nameSyncResult && (
                <div className={styles.nameSyncResult} role="status">
                  <span>
                    Names: {nameSyncResult.updated} updated, {nameSyncResult.unchanged} unchanged, {nameSyncResult.failed} failed
                  </span>
                  {nameSyncResult.results.some(r => !r.ok) && (
                    <ul className={styles.nameSyncFailures}>
                      {nameSyncResult.results.filter(r => !r.ok).map(r => (
                        <li key={r.id}>{r.name ?? r.id}: {r.error}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {ledSyncResult && (
                <div className={styles.nameSyncResult} role="status">
                  <span>
                    LED counts: {ledSyncResult.updated} updated, {ledSyncResult.unchanged} unchanged, {ledSyncResult.failed} failed
                  </span>
                  {ledSyncResult.results.some(r => !r.ok) && (
                    <ul className={styles.nameSyncFailures}>
                      {ledSyncResult.results.filter(r => !r.ok).map(r => (
                        <li key={r.id}>{r.name ?? r.id}: {r.error}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* Media Sync */}
        <section className={styles.section} aria-labelledby="media-heading" hidden={!showSection('media')}>
          <div className={styles.sectionHeaderRow}>
            <h2 id="media-heading" className={styles.sectionTitle}>Media Sync</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span className={(advancedMode && mediaStatus?.security?.activeWhitelist?.length > 0) ? styles.securityPillWhitelist : styles.securityPillSafe}>
                {(advancedMode && mediaStatus?.security?.activeWhitelist?.length > 0)
                  ? `HTTPS + HTTP Whitelist (${mediaStatus.security.activeWhitelist.length})`
                  : 'HTTPS-Only Security Enforced'}
              </span>
              <Link to="/guides?topic=multi-platform-media-sync" className={styles.guideLink}>
                Setup Guide
              </Link>
            </div>
          </div>
          <p className={styles.sectionDesc}>
            Synchronize dynamic album artwork color palettes to WLED devices and groups across <strong>Spotify</strong>, <strong>Home Assistant Media Players</strong> (Apple Music/AirPlay, Amazon Echo, Google Cast, Sonos, TIDAL Connect), <strong>Last.fm / ListenBrainz</strong>, and the local <strong>Now Playing Webhook</strong>.
            {advancedMode ? (
              <> Manage HTTP whitelist origins on the <Link to="/advanced" className={styles.guideLink}>Advanced page</Link>.</>
            ) : (
              <> Outbound connections enforce HTTPS by default (enable Advanced Mode below to whitelist specific HTTP LAN origins).</>
            )}
          </p>

          {/* Live Status Banner + Manual Sync */}
          <div className={styles.nowPlayingBanner}>
            <div className={styles.nowPlayingMeta}>
              <span className={styles.nowPlayingTitle}>
                {mediaStatus?.state?.is_playing
                  ? `Playing via ${mediaStatus.state.source_label || mediaStatus.state.source}: ${mediaStatus.state.track_name}`
                  : 'Media Sync Idle'}
              </span>
              <span className={styles.nowPlayingSub}>
                {mediaStatus?.state?.is_playing
                  ? `${mediaStatus.state.artist_name}${mediaStatus.state.device_name ? ` on ${mediaStatus.state.device_name}` : ''} • ${mediaStatus.targetCounts?.devices || 0} dev, ${mediaStatus.targetCounts?.groups || 0} grp synced`
                  : `Configured targets: ${mediaStatus?.targetCounts?.devices || 0} devices, ${mediaStatus?.targetCounts?.groups || 0} groups`}
              </span>
            </div>
            <button
              type="button"
              className={styles.syncNowBtn}
              disabled={mediaSyncing}
              onClick={async () => {
                setMediaSyncing(true)
                try {
                  await mediaApi.syncNow()
                  const updated = await mediaApi.getStatus()
                  setMediaStatus(updated)
                  addToast({ message: 'Media Sync refreshed across active sources', type: 'success' })
                } catch (err) {
                  addToast({ message: `Media sync failed: ${err.message}`, type: 'error' })
                } finally {
                  setMediaSyncing(false)
                }
              }}
            >
              {mediaSyncing ? 'Syncing...' : 'Sync Media Now'}
            </button>
          </div>

          {/* Global Media Arbitration Controls */}
          <div className={styles.fields}>
            <SettingField
              label="Active Source Arbitration"
              hint="Auto uses priority order (Webhook > Music Assistant > Home Assistant > Spotify > Last.fm > ListenBrainz), or pin a single provider"
              id="media_active_mode"
            >
              <select
                id="media_active_mode"
                className={styles.selectInput}
                value={settings.media_active_mode}
                onChange={e => handleImmediateChange('media_active_mode', e.target.value)}
              >
                <option value="auto">Auto Priority (Recommended)</option>
                <option value="musicassistant">Music Assistant Only</option>
                <option value="spotify">Spotify Only</option>
                <option value="homeassistant">Home Assistant Only</option>
                <option value="lastfm">Last.fm Only</option>
                <option value="listenbrainz">ListenBrainz Only</option>
                <option value="webhook">Push Webhook Only</option>
              </select>
            </SettingField>

            <SettingField
              label="Webhook Stale Timeout"
              hint="Automatically clear push webhook state if no update arrives within this window"
              id="media_stale_timeout_sec"
            >
              <NumberInput
                id="media_stale_timeout_sec"
                value={settings.media_stale_timeout_sec}
                onChange={v => handleDebouncedChange('media_stale_timeout_sec', v)}
                onBlur={() => handleBlur('media_stale_timeout_sec')}
                min={30}
                max={3600}
                step={30}
                unit="sec"
              />
            </SettingField>
          </div>

          {/* Provider Configuration Tabs */}
          <div className={styles.providerTabs} role="tablist" aria-label="Media Sync providers">
            {[
              { id: 'spotify', label: 'Spotify' },
              { id: 'musicassistant', label: 'Music Assistant' },
              { id: 'homeassistant', label: 'Home Assistant' },
              { id: 'scrobble', label: 'Last.fm & ListenBrainz' },
              { id: 'webhook', label: 'Push Webhook' },
              { id: 'analyzer', label: 'Crate Analyzer' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mediaTab === tab.id}
                className={[styles.providerTabBtn, mediaTab === tab.id && styles.providerTabActive].filter(Boolean).join(' ')}
                onClick={() => setMediaTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Spotify */}
          {mediaTab === 'spotify' && (
            <>
              <div style={{ background: '#12141d', padding: '1rem', borderRadius: '8px', fontSize: '0.85rem', color: 'var(--text-secondary)', border: '1px solid #2d3348' }}>
                <h4 style={{ margin: '0 0 0.5rem 0', color: 'var(--text-primary)', fontSize: '0.95rem' }}>Spotify Dashboard Setup</h4>
                <ol style={{ margin: 0, paddingLeft: '1.5rem', lineHeight: '1.5' }}>
                  <li style={{ marginBottom: '0.5rem' }}><strong>APIs/SDKs:</strong> Select <strong>Web API</strong>.</li>
                  <li style={{ marginBottom: '0.5rem' }}>
                    <strong>Website:</strong> Enter <code>https://wledashboard.com</code> or your domain (informational display metadata in Spotify portal).
                  </li>
                  <li>
                    <strong>Redirect URIs (Strict):</strong> Spotify strictly requires Redirect URIs to be secure (HTTPS) unless using <code>localhost</code>.
                    Copy and paste the exact URL below into your Spotify Developer dashboard:
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                      <input
                        readOnly
                        value={spotifyRedirectUri}
                        style={{ flex: 1, background: '#1a1d29', border: '1px solid #2d3348', borderRadius: '4px', padding: '0.4rem 0.6rem', color: '#a5b4fc', fontFamily: 'monospace', fontSize: '0.8rem' }}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyToClipboard(spotifyRedirectUri)
                          if (ok) {
                            setCopiedSpotifyUri(true)
                            setTimeout(() => setCopiedSpotifyUri(false), 2000)
                            addToast({ message: 'Redirect URI copied to clipboard!', type: 'success' })
                          } else {
                            addToast({ message: 'Failed to copy redirect URI', type: 'error' })
                          }
                        }}
                        style={{
                          background: copiedSpotifyUri ? '#10b981' : '#2d3348',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '4px',
                          padding: '0 0.75rem',
                          cursor: 'pointer',
                          fontSize: '0.8rem',
                          fontWeight: copiedSpotifyUri ? 'bold' : 'normal',
                          transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                          transform: copiedSpotifyUri ? 'scale(0.95)' : 'scale(1)'
                        }}
                      >
                        {copiedSpotifyUri ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    {!(window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && (
                      <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: '#3f1616', border: '1px solid #7f1d1d', borderRadius: '6px', color: '#fca5a5', fontSize: '0.8rem' }}>
                        <strong>Warning:</strong> You are accessing this dashboard via an insecure IP (<code>{window.location.hostname}</code>). Spotify will reject this IP. Temporarily access via <code>http://localhost:{window.location.port || '8301'}</code> or configure HTTPS.
                      </div>
                    )}
                    <div style={{ marginTop: '0.5rem', fontSize: '0.8rem' }}>
                      Behind Cloudflare Tunnel or a reverse proxy? Read our <Link to="/guides?topic=cloudflare-tunnel-reverse-proxy" style={{ color: 'var(--accent-cyan)' }}>Remote Access &amp; Reverse Proxy Guide</Link>.
                    </div>
                  </li>
                </ol>
              </div>
              <div className={styles.fields}>
                <SettingField
                  label="Spotify Client ID"
                  hint="Found in your Spotify Developer Dashboard"
                  id="spotify_client_id"
                >
                  <TextInput
                    id="spotify_client_id"
                    value={settings.spotify_client_id || ''}
                    onChange={v => handleDebouncedChange('spotify_client_id', v)}
                    onBlur={() => handleBlur('spotify_client_id')}
                    placeholder="Enter Client ID"
                  />
                </SettingField>

                <SettingField
                  label="Spotify Client Secret"
                  hint="Found in your Spotify Developer Dashboard"
                  id="spotify_client_secret"
                >
                  <TextInput
                    id="spotify_client_secret"
                    type="password"
                    value={settings.spotify_client_secret || ''}
                    onChange={v => handleDebouncedChange('spotify_client_secret', v)}
                    onBlur={() => handleBlur('spotify_client_secret')}
                    placeholder="Enter Client Secret"
                  />
                </SettingField>

                <div className={styles.mqttActionRow}>
                  {spotifyConnected ? (
                    <>
                      <span style={{ color: 'var(--color-success, #10b981)', marginRight: '1rem', fontWeight: 600 }}>Spotify Connected</span>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={async () => {
                          try {
                            await spotifyApi.disconnect()
                            setSpotifyConnected(false)
                            addToast({ message: 'Spotify disconnected', type: 'success' })
                          } catch {
                            addToast({ message: 'Failed to disconnect', type: 'error' })
                          }
                        }}
                      >
                        Disconnect
                      </button>
                    </>
                  ) : (
                    <a
                      href={`/api/spotify/login?redirect_uri=${encodeURIComponent(spotifyRedirectUri)}`}
                      className={styles.secondaryBtn}
                      style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                      onClick={(e) => {
                        if (!settings.spotify_client_id || !settings.spotify_client_secret) {
                          e.preventDefault()
                          addToast({ message: 'Please enter your Spotify Client ID and Secret first!', type: 'error' })
                        }
                      }}
                    >
                      Connect to Spotify
                    </a>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Tab: Music Assistant (Phase 1) */}
          {mediaTab === 'musicassistant' && (
            <MusicAssistantPanel
              settings={settings}
              groups={groups}
              styles={styles}
              mediaStatus={mediaStatus}
              handleImmediateChange={handleImmediateChange}
              handleDebouncedChange={handleDebouncedChange}
              handleBlur={handleBlur}
              addToast={addToast}
            />
          )}

          {/* Tab: Crate Analyzer (Phase 2) */}
          {mediaTab === 'analyzer' && (
            <CrateAnalyzerPanel
              settings={settings}
              styles={styles}
              handleDebouncedChange={handleDebouncedChange}
              handleBlur={handleBlur}
              addToast={addToast}
            />
          )}

          {/* Tab 2: Home Assistant media_player (Phase 2) */}
          {mediaTab === 'homeassistant' && (
            <div className={styles.fields}>
              <div className={styles.infoBox}>
                <strong>Smart Speaker &amp; TV Coverage (Apple Music, Amazon Music, YouTube Music, Pandora, TIDAL):</strong>
                <span>Poll any Home Assistant <code>media_player.*</code> entity (Apple TV, HomePod, Sonos, Echo, Chromecast, Music Assistant). Enforces HTTPS by default; to poll a local <code>http://</code> Home Assistant address, enable <strong>Advanced Mode</strong> and add its exact origin under <strong>Advanced &gt; Outbound Media Security</strong>.</span>
              </div>

              <SettingField
                label="Enable Home Assistant Media Sync"
                hint="Read active track metadata and album artwork from Home Assistant media_player entities"
                id="media_ha_enabled"
              >
                <Toggle
                  id="media_ha_enabled"
                  checked={settings.media_ha_enabled === '1'}
                  onChange={val => handleImmediateChange('media_ha_enabled', val ? '1' : '0')}
                />
              </SettingField>

              <SettingField
                label="Home Assistant Server URL"
                hint="HTTPS origin recommended (e.g. https://ha.yourdomain.com). Local HTTP requires Advanced Mode whitelist."
                id="media_ha_url"
              >
                <TextInput
                  id="media_ha_url"
                  value={settings.media_ha_url || ''}
                  onChange={v => handleDebouncedChange('media_ha_url', v)}
                  onBlur={() => handleBlur('media_ha_url')}
                  placeholder="https://homeassistant.yourdomain.com"
                />
              </SettingField>

              <SettingField
                label="Long-Lived Access Token"
                hint="Create under your Home Assistant Profile > Security > Long-Lived Access Tokens"
                id="media_ha_token"
              >
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    id="media_ha_token"
                    type={showHaToken ? 'text' : 'password'}
                    value={settings.media_ha_token || ''}
                    onChange={e => handleDebouncedChange('media_ha_token', e.target.value)}
                    onBlur={() => handleBlur('media_ha_token')}
                    placeholder="Paste HA Long-Lived Token"
                    className={styles.textInput}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    style={{ padding: '0 0.75rem' }}
                    onClick={() => setShowHaToken(v => !v)}
                  >
                    {showHaToken ? 'Hide' : 'Reveal'}
                  </button>
                </div>
              </SettingField>

              <SettingField
                label="Monitored Media Player Entities"
                hint="Comma-separated media_player IDs, or leave empty to auto-detect any playing player"
                id="media_ha_entities"
              >
                <TextInput
                  id="media_ha_entities"
                  value={settings.media_ha_entities || ''}
                  onChange={v => handleDebouncedChange('media_ha_entities', v)}
                  onBlur={() => handleBlur('media_ha_entities')}
                  placeholder="media_player.living_room_sonos, media_player.apple_tv"
                />
              </SettingField>

              <div className={styles.mqttActionRow} style={{ gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={haTesting}
                  onClick={async () => {
                    setHaTesting(true)
                    setHaTestError(null)
                    try {
                      const res = await mediaApi.testHa({
                        url: settings.media_ha_url,
                        token: settings.media_ha_token,
                      })
                      setHaEntities(res.entities || [])
                      addToast({
                        message: `Connected to Home Assistant: found ${res.entities?.length || 0} media_player entities`,
                        type: 'success',
                      })
                    } catch (err) {
                      setHaTestError(err.message)
                      addToast({ message: err.message, type: 'error' })
                    } finally {
                      setHaTesting(false)
                    }
                  }}
                >
                  {haTesting ? 'Testing...' : 'Test & Discover Players'}
                </button>
                {haTestError && (
                  <span className={styles.statusPillWarn}>{haTestError}</span>
                )}
              </div>

              {haEntities.length > 0 && (
                <div className={styles.haEntityGrid} role="group" aria-label="Discovered Home Assistant media players">
                  {haEntities.map(ent => {
                    const selectedList = String(settings.media_ha_entities || '').split(',').map(s => s.trim()).filter(Boolean)
                    const checked = selectedList.includes(ent.entity_id)
                    return (
                      <label key={ent.entity_id} className={styles.haEntityRow}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? selectedList.filter(id => id !== ent.entity_id)
                                : [...selectedList, ent.entity_id]
                              handleImmediateChange('media_ha_entities', next.join(', '))
                            }}
                          />
                          <span>
                            <strong>{ent.friendly_name}</strong> <code>({ent.entity_id})</code>
                          </span>
                        </div>
                        <span className={ent.state === 'playing' ? styles.statusPillOk : styles.idleText}>
                          {ent.state === 'playing' && ent.media_title ? `Playing: ${ent.media_title}` : ent.state}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Last.fm & ListenBrainz */}
          {mediaTab === 'scrobble' && (
            <div className={styles.fields}>
              <div className={styles.infoBox}>
                <strong>Cross-Platform Scrobble Sync (HTTPS):</strong>
                <span>Works cleanly behind firewalls without OAuth redirects. TIDAL includes native Last.fm scrobbling; Apple Music, YouTube Music, Amazon Music, and Pandora work via Web Scrobbler, Pano Scrobbler, or Marvis. When scrobble sources omit album art, WLEDashboard fetches HTTPS artwork automatically.</span>
              </div>

              <SettingField
                label="Enable Last.fm Now Playing"
                hint="Polls user.getRecentTracks every 6s over HTTPS"
                id="media_lastfm_enabled"
              >
                <Toggle
                  id="media_lastfm_enabled"
                  checked={settings.media_lastfm_enabled === '1'}
                  onChange={val => handleImmediateChange('media_lastfm_enabled', val ? '1' : '0')}
                />
              </SettingField>

              <SettingField
                label="Last.fm Username"
                hint="Public Last.fm profile username"
                id="media_lastfm_username"
              >
                <TextInput
                  id="media_lastfm_username"
                  value={settings.media_lastfm_username || ''}
                  onChange={v => handleDebouncedChange('media_lastfm_username', v)}
                  onBlur={() => handleBlur('media_lastfm_username')}
                  placeholder="username"
                />
              </SettingField>

              <SettingField
                label="Last.fm API Key"
                hint="Create a free API account at last.fm/api/account/create"
                id="media_lastfm_api_key"
              >
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    id="media_lastfm_api_key"
                    type={showLastfmKey ? 'text' : 'password'}
                    value={settings.media_lastfm_api_key || ''}
                    onChange={e => handleDebouncedChange('media_lastfm_api_key', e.target.value)}
                    onBlur={() => handleBlur('media_lastfm_api_key')}
                    placeholder="32-char Last.fm API key"
                    className={styles.textInput}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    style={{ padding: '0 0.75rem' }}
                    onClick={() => setShowLastfmKey(v => !v)}
                  >
                    {showLastfmKey ? 'Hide' : 'Reveal'}
                  </button>
                </div>
              </SettingField>

              <SettingField
                label="Enable ListenBrainz Playing-Now"
                hint="Open-source scrobbling with zero API key needed"
                id="media_listenbrainz_enabled"
              >
                <Toggle
                  id="media_listenbrainz_enabled"
                  checked={settings.media_listenbrainz_enabled === '1'}
                  onChange={val => handleImmediateChange('media_listenbrainz_enabled', val ? '1' : '0')}
                />
              </SettingField>

              <SettingField
                label="ListenBrainz Username"
                hint="Your ListenBrainz handle"
                id="media_listenbrainz_username"
              >
                <TextInput
                  id="media_listenbrainz_username"
                  value={settings.media_listenbrainz_username || ''}
                  onChange={v => handleDebouncedChange('media_listenbrainz_username', v)}
                  onBlur={() => handleBlur('media_listenbrainz_username')}
                  placeholder="listenbrainz-user"
                />
              </SettingField>
            </div>
          )}

          {/* Tab 4: Push Webhook */}
          {mediaTab === 'webhook' && (
            <div className={styles.fields}>
              <div className={styles.infoBox}>
                <strong>Direct Push Webhook (Browser Extension / OS Bridge / Scripts):</strong>
                <span>Send authenticated track updates directly to <code>POST {window.location.origin}/api/media/now-playing</code> using your Long-Lived API Token. Supports <code>album_art_url</code> (HTTPS-only unless whitelisted in Advanced Mode) or inline <code>album_art_data</code> base64 data URI.</span>
              </div>

              <div className={styles.codeBlockBox}>
                <pre className={styles.codePre}>{`curl -X POST ${window.location.origin}/api/media/now-playing \\
  -H "Authorization: Bearer YOUR_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"is_playing":true,"title":"Midnight City","artist":"M83","source":"Apple Music Web"}'`}</pre>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={async () => {
                      const snippet = `curl -X POST ${window.location.origin}/api/media/now-playing -H "Authorization: Bearer ${settings.api_token || 'YOUR_API_TOKEN'}" -H "Content-Type: application/json" -d '{"is_playing":true,"title":"Midnight City","artist":"M83","source":"Apple Music Web"}'`
                      const ok = await copyToClipboard(snippet)
                      if (ok) {
                        setCopiedWebhookCurl(true)
                        setTimeout(() => setCopiedWebhookCurl(false), 2000)
                        addToast({ message: 'Webhook curl command copied to clipboard', type: 'success' })
                      }
                    }}
                  >
                    {copiedWebhookCurl ? 'Copied' : 'Copy Curl Example'}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={async () => {
                      try {
                        await mediaApi.clearNowPlaying()
                        const updated = await mediaApi.getStatus()
                        setMediaStatus(updated)
                        addToast({ message: 'Cleared active webhook playback state', type: 'info' })
                      } catch {
                        addToast({ message: 'Failed to clear webhook state', type: 'error' })
                      }
                    }}
                  >
                    Clear Active Webhook
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Telegram Mobile Chat Integration */}
        <section className={styles.section} aria-labelledby="telegram-heading" hidden={!showSection('telegram')}>
          <div className={styles.sectionHeaderRow}>
            <h2 id="telegram-heading" className={styles.sectionTitle}>Telegram Mobile Chat</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span className={telegramStatus?.running ? styles.statusPillOk : styles.statusPillWarn}>
                {telegramStatus?.running
                  ? `Bot Running${telegramStatus.botUsername ? ` (@${telegramStatus.botUsername})` : ''}`
                  : (telegramStatus?.enabled ? 'Waiting for Token' : 'Disabled')}
              </span>
              <Link to="/guides?topic=telegram-mobile-chat" className={styles.guideLink}>
                Bot Setup Guide
              </Link>
            </div>
          </div>
          <p className={styles.sectionDesc}>
            Chat with WLEDashboard from anywhere on your phone without exposing inbound firewall ports. Uses outbound Telegram HTTPS long-polling with strict Chat ID allowlist verification.
          </p>

          <div className={styles.fields}>
            <SettingField
              label="Enable Telegram Chat Bot"
              hint="Maintains an outbound-only long-poll connection to api.telegram.org when a valid token is set"
              id="telegram_enabled"
            >
              <Toggle
                id="telegram_enabled"
                checked={settings.telegram_enabled === '1'}
                onChange={async (val) => {
                  handleImmediateChange('telegram_enabled', val ? '1' : '0')
                  try {
                    const st = await telegramApi.configure({
                      enabled: val,
                      bot_token: settings.telegram_bot_token,
                      allowed_chat_ids: settings.telegram_allowed_chat_ids,
                      ambiguous_mode: settings.telegram_ambiguous_mode || 'confirm',
                    })
                    setTelegramStatus(st)
                  } catch {}
                }}
              />
            </SettingField>

            <SettingField
              label="Telegram Bot Token"
              hint="Obtained from @BotFather on Telegram"
              id="telegram_bot_token"
            >
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <input
                  id="telegram_bot_token"
                  type={showTelegramToken ? 'text' : 'password'}
                  value={settings.telegram_bot_token || ''}
                  onChange={e => setSettings(s => ({ ...s, telegram_bot_token: e.target.value }))}
                  placeholder="123456:ABC-DEF..."
                  className={styles.textInput}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  style={{ padding: '0 0.75rem' }}
                  onClick={() => setShowTelegramToken(v => !v)}
                >
                  {showTelegramToken ? 'Hide' : 'Reveal'}
                </button>
              </div>
            </SettingField>

            <SettingField
              label="Allowed Chat IDs"
              hint="Comma-separated numeric Telegram Chat IDs allowed to control lights (or pair via /pair below)"
              id="telegram_allowed_chat_ids"
            >
              <TextInput
                id="telegram_allowed_chat_ids"
                value={settings.telegram_allowed_chat_ids || ''}
                onChange={v => setSettings(s => ({ ...s, telegram_allowed_chat_ids: v }))}
                placeholder="e.g. 987654321"
              />
            </SettingField>

            <SettingField
              label="Partial & Multi-Match Mode"
              hint="Choose whether partial names (e.g. &quot;turn off office&quot;) prompt with Telegram tap buttons or immediately toggle every match"
              id="telegram_ambiguous_mode"
            >
              <select
                id="telegram_ambiguous_mode"
                className={styles.selectInput}
                value={settings.telegram_ambiguous_mode || 'confirm'}
                onChange={async (e) => {
                  const val = e.target.value === 'auto' ? 'auto' : 'confirm'
                  handleImmediateChange('telegram_ambiguous_mode', val)
                  try {
                    const st = await telegramApi.configure({ ambiguous_mode: val })
                    setTelegramStatus(st)
                  } catch {}
                }}
              >
                <option value="confirm">Ask First with Tap Buttons (Recommended)</option>
                <option value="auto">Fast Auto-Match (Control All Matching Targets)</option>
              </select>
            </SettingField>

            <div className={styles.mqttActionRow} style={{ gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className={styles.syncNowBtn}
                onClick={async () => {
                  try {
                    const st = await telegramApi.configure({
                      enabled: settings.telegram_enabled === '1',
                      bot_token: settings.telegram_bot_token,
                      allowed_chat_ids: settings.telegram_allowed_chat_ids,
                      ambiguous_mode: settings.telegram_ambiguous_mode || 'confirm',
                    })
                    setTelegramStatus(st)
                    addToast({ message: 'Telegram bot configuration applied', type: 'success' })
                  } catch (err) {
                    addToast({ message: `Failed to save Telegram config: ${err.message}`, type: 'error' })
                  }
                }}
              >
                Save &amp; Apply Bot Config
              </button>

              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={telegramTesting}
                onClick={async () => {
                  setTelegramTesting(true)
                  setTelegramTestResult(null)
                  try {
                    const res = await telegramApi.testConnection(settings.telegram_bot_token)
                    setTelegramTestResult(res)
                    addToast({ message: `Verified Telegram bot @${res.bot?.username}`, type: 'success' })
                    const st = await telegramApi.getStatus()
                    setTelegramStatus(st)
                  } catch (err) {
                    setTelegramTestResult({ ok: false, error: err.message })
                    addToast({ message: err.message, type: 'error' })
                  } finally {
                    setTelegramTesting(false)
                  }
                }}
              >
                {telegramTesting ? 'Testing...' : 'Test Bot Connection'}
              </button>

              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={async () => {
                  try {
                    const codeObj = await telegramApi.generatePairingCode()
                    setPairingCode(codeObj)
                    addToast({ message: `Generated 6-digit pairing code: ${codeObj.code}`, type: 'info' })
                  } catch (err) {
                    addToast({ message: `Failed to generate pairing code: ${err.message}`, type: 'error' })
                  }
                }}
              >
                Generate Pairing Code
              </button>

              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={async () => {
                  try {
                    const res = await telegramApi.sendTest()
                    addToast({ message: `Sent test message to ${res.sent} Telegram chat(s)`, type: 'success' })
                  } catch (err) {
                    addToast({ message: err.message, type: 'error' })
                  }
                }}
              >
                Send Test Message
              </button>
            </div>

            {telegramTestResult && (
              <div className={styles.infoBox}>
                {telegramTestResult.ok
                  ? `Connected cleanly as @${telegramTestResult.bot?.username} (${telegramTestResult.bot?.first_name}).`
                  : `Connection error: ${telegramTestResult.error}`}
              </div>
            )}

            {pairingCode && (
              <div className={styles.pairingBox}>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '2px' }}>
                    Send <code>/pair {pairingCode.code}</code> to your bot on Telegram (expires {new Date(pairingCode.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}):
                  </div>
                  <div className={styles.pairingCode}>{pairingCode.code}</div>
                </div>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={async () => {
                    const ok = await copyToClipboard(`/pair ${pairingCode.code}`)
                    if (ok) addToast({ message: 'Copied /pair command to clipboard', type: 'success' })
                  }}
                >
                  Copy /pair Command
                </button>
              </div>
            )}

            {telegramStatus?.pendingChats?.length > 0 && (
              <div className={styles.pendingChatList}>
                <span className={styles.fieldLabel}>Pending Chat Pairing Requests</span>
                {telegramStatus.pendingChats.map(pc => (
                  <div key={pc.chat_id} className={styles.pendingChatCard}>
                    <div style={{ fontSize: '0.82rem' }}>
                      <strong>{pc.first_name || pc.username || 'Telegram User'}</strong>{' '}
                      <code>(ID: {pc.chat_id})</code>
                      {pc.last_message ? ` • Last message: "${pc.last_message}"` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className={styles.syncNowBtn}
                        onClick={async () => {
                          try {
                            const st = await telegramApi.approveChat(pc.chat_id)
                            setTelegramStatus(st)
                            setSettings(s => ({ ...s, telegram_allowed_chat_ids: st.allowedChatIds.join(', ') }))
                            addToast({ message: `Approved Telegram Chat ID ${pc.chat_id}`, type: 'success' })
                          } catch (err) {
                            addToast({ message: `Failed to approve chat: ${err.message}`, type: 'error' })
                          }
                        }}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={async () => {
                          try {
                            const st = await telegramApi.removeChat(pc.chat_id)
                            setTelegramStatus(st)
                          } catch (err) {
                            addToast({ message: `Failed to dismiss chat: ${err.message}`, type: 'error' })
                          }
                        }}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* AI Agents: MCP & ACP Capabilities */}
        <section className={styles.section} aria-labelledby="agents-heading" hidden={!showSection('agents')}>
          <div className={styles.sectionHeaderRow}>
            <h2 id="agents-heading" className={styles.sectionTitle}>AI Agents (MCP &amp; ACP)</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span className={styles.securityPillSafe}>
                {agentCatalog.mcpCount} MCP Tools &bull; {agentCatalog.acpCount} ACP Agents
              </span>
              <Link to="/guides?topic=mcp-acp-agent-integrations" className={styles.guideLink}>
                MCP &amp; ACP Guide
              </Link>
            </div>
          </div>
          <p className={styles.sectionDesc}>
            Control devices, groups, 3D rooms, routines, Virtual Strips, Media Sync, Weather Sync, and Telegram notifications from AI desktop assistants (Claude, Cursor, VS Code) over <strong>MCP</strong> or multi-agent REST/SSE workflows over <strong>ACP</strong>.
          </p>

          <div className={styles.fields}>
            <SettingField
              label="Require API Token for MCP & ACP Execution"
              hint="When enabled, MCP SSE/messages and ACP /runs require Authorization: Bearer <API Token> or X-API-Key"
              id="agent_api_require_auth"
            >
              <Toggle
                id="agent_api_require_auth"
                checked={settings.agent_api_require_auth === '1'}
                onChange={val => handleImmediateChange('agent_api_require_auth', val ? '1' : '0')}
              />
            </SettingField>

            <div className={styles.endpointList}>
              {[
                { label: 'MCP SSE Endpoint', url: `${window.location.origin}/api/mcp/sse` },
                { label: 'MCP Tool Catalog', url: `${window.location.origin}/api/mcp/tools` },
                { label: 'ACP Agent Manifests', url: `${window.location.origin}/api/acp/agents` },
                { label: 'ACP Run Execution', url: `${window.location.origin}/api/acp/runs` },
              ].map(ep => (
                <div key={ep.label} className={styles.endpointRow}>
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{ep.label}:</strong> <code>{ep.url}</code>
                  </span>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    style={{ height: '28px', padding: '0 10px', fontSize: '0.75rem' }}
                    onClick={async () => {
                      const ok = await copyToClipboard(ep.url)
                      if (ok) addToast({ message: `Copied ${ep.label}`, type: 'success' })
                    }}
                  >
                    Copy
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Weather Sync */}
        <section className={styles.section} aria-labelledby="weather-heading" hidden={!showSection('weather')}>
          <h2 id="weather-heading" className={styles.sectionTitle}>Weather Sync</h2>
          <p className={styles.sectionDesc}>
            Connect OpenWeatherMap to automatically reflect live weather conditions via WLED effects on your ambient lights. Requires a free API key from <a href="https://home.openweathermap.org/api_keys" target="_blank" rel="noreferrer" style={{ color: 'var(--accent-cyan)' }}>OpenWeatherMap</a>.
          </p>

          <div className={styles.fields}>
            <SettingField
              label="OpenWeatherMap API Key"
              hint="Paste your free API key here to enable automated weather polling."
              id="openweathermap_api_key"
            >
              <TextInput
                id="openweathermap_api_key"
                value={settings.openweathermap_api_key || ''}
                onChange={v => handleDebouncedChange('openweathermap_api_key', v)}
                onBlur={() => handleBlur('openweathermap_api_key')}
                placeholder="00000000000000000000000000000000"
              />
            </SettingField>

            {/* Live Weather Status Card */}
            {weatherData && weatherData.status === 'active' && (
              <div className={styles.weatherCard}>
                <div className={styles.weatherHeader}>
                  <div className={styles.weatherHeaderMain}>
                    <span className={styles.weatherTemp}>
                      {settings.unit_system === 'metric' ? `${weatherData.temp_c}°C` : `${weatherData.temp_f}°F`}
                    </span>
                    <div>
                      <div className={styles.weatherCity}>{weatherData.city || 'Local Area'}, {weatherData.country || ''}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', textTransform: 'capitalize' }}>
                        {weatherData.description || weatherData.condition_name} ({weatherData.is_day ? 'Daytime' : 'Night'})
                      </div>
                    </div>
                  </div>

                  <span className={styles.weatherConditionBadge}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>
                    </svg>
                    {weatherData.condition_name || 'Active'}
                  </span>
                </div>

                <div className={styles.weatherStatsGrid}>
                  <div className={styles.weatherStatItem}>
                    <span className={styles.weatherStatLabel}>Humidity</span>
                    <span className={styles.weatherStatValue}>{weatherData.humidity ?? '--'}%</span>
                  </div>
                  <div className={styles.weatherStatItem}>
                    <span className={styles.weatherStatLabel}>Wind Speed</span>
                    <span className={styles.weatherStatValue}>
                      {weatherData.wind_speed != null 
                        ? (settings.unit_system === 'metric' ? `${weatherData.wind_speed} m/s` : `${Math.round(weatherData.wind_speed * 2.237)} mph`) 
                        : '--'}
                    </span>
                  </div>
                  <div className={styles.weatherStatItem}>
                    <span className={styles.weatherStatLabel}>Last Synced</span>
                    <span className={styles.weatherStatValue}>
                      {weatherData.last_sync_at ? new Date(weatherData.last_sync_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Never'}
                    </span>
                  </div>
                  <div className={styles.weatherStatItem}>
                    <span className={styles.weatherStatLabel}>Active Targets</span>
                    <span className={styles.weatherStatValue}>
                      {weatherData.targetCounts?.devices || 0} dev, {weatherData.targetCounts?.groups || 0} grp
                    </span>
                  </div>
                </div>

                <div className={styles.weatherActionsRow}>
                  <div className={styles.weatherTargetsNotice}>
                    Syncing live to <strong className={styles.weatherTargetsCount}>{weatherData.targetCounts?.devices || 0} devices</strong> and <strong className={styles.weatherTargetsCount}>{weatherData.targetCounts?.groups || 0} groups</strong>.
                  </div>

                  <button
                    type="button"
                    className={styles.syncNowBtn}
                    disabled={weatherSyncing}
                    onClick={async () => {
                      setWeatherSyncing(true)
                      try {
                        const res = await weatherApi.syncNow()
                        if (res.state) setWeatherData(res.state)
                        addToast({ message: 'Live weather synced to lights', type: 'success' })
                      } catch {
                        addToast({ message: 'Failed to sync weather', type: 'error' })
                      } finally {
                        setWeatherSyncing(false)
                      }
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ animation: weatherSyncing ? 'spin 1s linear infinite' : 'none' }}>
                      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
                      <path d="M3 3v5h5"/>
                      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
                      <path d="M16 21h5v-5"/>
                    </svg>
                    {weatherSyncing ? 'Syncing...' : 'Sync Now'}
                  </button>
                </div>
              </div>
            )}

            {/* Condition Simulator / Preview Matrix */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
              <div className={styles.simSubheading}>Simulate & Preview Conditions on Synced Lights</div>
              <div className={styles.weatherSimGrid}>
                {[
                  { key: 'thunderstorm', label: 'Thunderstorm' },
                  { key: 'rain',         label: 'Rain' },
                  { key: 'drizzle',      label: 'Drizzle' },
                  { key: 'snow',         label: 'Snow' },
                  { key: 'atmosphere',   label: 'Mist / Fog' },
                  { key: 'clear_day',    label: 'Clear Day' },
                  { key: 'clear_night',  label: 'Clear Night' },
                  { key: 'clouds',       label: 'Cloudy' },
                  { key: 'extreme',      label: 'Extreme Alert' },
                ].map(cond => (
                  <button
                    type="button"
                    key={cond.key}
                    className={styles.weatherSimBtn}
                    disabled={testingCondition === cond.key}
                    onClick={async () => {
                      setTestingCondition(cond.key)
                      try {
                        await weatherApi.testCondition(cond.key)
                        addToast({ message: `Simulating ${cond.label} on lights`, type: 'info' })
                      } catch {
                        addToast({ message: 'Failed to simulate condition', type: 'error' })
                      } finally {
                        setTimeout(() => setTestingCondition(null), 500)
                      }
                    }}
                  >
                    {testingCondition === cond.key ? 'Testing...' : cond.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Condition Mappings Toggle & Editor */}
            <div>
              <button
                type="button"
                className={styles.mappingToggleBtn}
                onClick={() => setShowMappingEditor(prev => !prev)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
                {showMappingEditor ? 'Hide Condition Lighting Config' : 'Customize Condition Lighting Effects'}
              </button>

              {showMappingEditor && customMappings && (
                <div className={styles.mappingEditor} style={{ marginTop: '0.75rem' }}>
                  {Object.entries(customMappings).map(([condKey, config]) => {
                    const primaryRgb = config.col?.[0] || [255, 255, 255]
                    const hexColor = `#${primaryRgb.map(c => c.toString(16).padStart(2, '0')).join('')}`
                    return (
                      <div key={condKey} className={styles.mappingRow}>
                        <div className={styles.mappingMeta}>
                          <span className={styles.mappingName}>{config.name || condKey}</span>
                          <span className={styles.mappingDesc}>{config.description || ''}</span>
                        </div>

                        <div className={styles.mappingControls}>
                          <input
                            type="color"
                            value={hexColor}
                            className={styles.mappingColorInput}
                            title="Primary Condition Color"
                            onChange={(e) => {
                              const hex = e.target.value
                              const r = parseInt(hex.slice(1, 3), 16)
                              const g = parseInt(hex.slice(3, 5), 16)
                              const b = parseInt(hex.slice(5, 7), 16)
                              setCustomMappings(prev => ({
                                ...prev,
                                [condKey]: {
                                  ...prev[condKey],
                                  col: [[r, g, b], prev[condKey]?.col?.[1] || [0, 0, 0], prev[condKey]?.col?.[2] || [0, 0, 0]],
                                }
                              }))
                            }}
                          />
                        </div>
                      </div>
                    )
                  })}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.5rem' }}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={async () => {
                        try {
                          await weatherApi.saveMappings(customMappings)
                          addToast({ message: 'Weather lighting mappings saved', type: 'success' })
                        } catch {
                          addToast({ message: 'Failed to save mappings', type: 'error' })
                        }
                      }}
                    >
                      Save Custom Mappings
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>


        {/* Home Assistant & MQTT Integration */}
        <section className={styles.section} aria-labelledby="mqtt-heading" hidden={!showSection('mqtt')}>
          <h2 id="mqtt-heading" className={styles.sectionTitle}>Home Assistant & MQTT Integration</h2>
          <p className={styles.sectionDesc}>
            Enable MQTT to automatically publish WLED devices, groups, and spatial scenes to Home Assistant via MQTT Auto-Discovery.
          </p>
          <div className={styles.fields}>
            <SettingField
              label="Enable Home Assistant MQTT Bridge"
              hint="Publishes devices and listens for HA control commands"
              id="mqtt_enabled"
            >
              <select
                id="mqtt_enabled"
                value={settings.mqtt_enabled}
                onChange={e => handleImmediateChange('mqtt_enabled', e.target.value)}
                className={styles.selectInput}
              >
                <option value="0">Disabled</option>
                <option value="1">Enabled</option>
              </select>
            </SettingField>

            <SettingField
              label="MQTT Broker URL"
              hint="Broker connection string (e.g. mqtt://localhost:1883)"
              id="mqtt_broker_url"
            >
              <input
                type="text"
                id="mqtt_broker_url"
                value={settings.mqtt_broker_url}
                onChange={e => handleDebouncedChange('mqtt_broker_url', e.target.value)}
                onBlur={() => handleBlur('mqtt_broker_url')}
                className={styles.textInput}
              />
            </SettingField>

            <div className={styles.mqttActionRow}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={async () => {
                  try {
                    await mqttApi.configure({
                      enabled: settings.mqtt_enabled === '1',
                      broker_url: settings.mqtt_broker_url,
                    })
                    await mqttApi.publishDiscovery()
                    addToast({ message: 'Published Home Assistant MQTT Auto-Discovery payloads', type: 'success' })
                  } catch {
                    addToast({ message: 'Failed to configure MQTT bridge', type: 'error' })
                  }
                }}
              >
                Publish HA Discovery Payload
              </button>
            </div>

            {/* Long-Lived API Access Token */}
            <SettingField
              label="Long-Lived API Token"
              hint="Use this token to authenticate the official WLEDashboard Home Assistant integration or external REST/WebSocket clients"
              id="api_token"
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%' }}>
                <div style={{ display: 'flex', gap: '0.5rem', width: '100%' }}>
                  <input
                    type={showApiToken ? 'text' : 'password'}
                    readOnly
                    value={settings.api_token || ''}
                    style={{ flex: 1, background: 'var(--surface-input)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-s)', padding: '0.4rem 0.6rem', color: 'var(--accent-amber)', fontFamily: 'monospace', fontSize: '0.85rem' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiToken(prev => !prev)}
                    className={styles.secondaryBtn}
                    style={{ padding: '0 0.75rem', fontSize: '0.8rem' }}
                  >
                    {showApiToken ? 'Hide' : 'Reveal'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!settings.api_token) return
                      const ok = await copyToClipboard(settings.api_token)
                      if (ok) {
                        setCopiedApiToken(true)
                        setTimeout(() => setCopiedApiToken(false), 2000)
                        addToast({ message: 'API Token copied to clipboard', type: 'success' })
                      } else {
                        addToast({ message: 'Failed to copy API token', type: 'error' })
                      }
                    }}
                    className={styles.secondaryBtn}
                    style={{
                      background: copiedApiToken ? 'var(--accent-emerald)' : undefined,
                      color: copiedApiToken ? '#000' : undefined,
                      padding: '0 0.75rem',
                      fontSize: '0.8rem',
                      fontWeight: copiedApiToken ? 600 : 'normal',
                    }}
                  >
                    {copiedApiToken ? 'Copied ✓' : 'Copy'}
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', color: 'var(--accent-rose)', borderColor: 'hsl(348 72% 58% / 0.3)' }}
                    onClick={async () => {
                      try {
                        const res = await settingsApi.regenerateApiToken()
                        if (res.api_token) {
                          setSettings(prev => ({ ...prev, api_token: res.api_token }))
                          addToast({ message: 'New API token generated', type: 'success' })
                        }
                      } catch {
                        addToast({ message: 'Failed to regenerate API token', type: 'error' })
                      }
                    }}
                  >
                    Regenerate API Token
                  </button>
                </div>
              </div>
            </SettingField>
          </div>
        </section>

        {/* Location & Astronomical Solar Times */}
        <section className={styles.section} aria-labelledby="location-heading" hidden={!showSection('location')}>
          <h2 id="location-heading" className={styles.sectionTitle}>Location & Astronomy</h2>
          <p className={styles.sectionDesc}>
            Tap anywhere on the map or click auto-detect to select your general region.
            A 15km privacy circle indicates your solar calculations area without needing your exact street address.
          </p>

          <LocationMapPicker
            lat={settings.latitude}
            lng={settings.longitude}
            onChange={(lat, lng) => handleLocationChange(lat, lng, true)}
          />

          <div className={styles.fields}>
            <SettingField
              label="Latitude"
              hint="Latitude coordinate"
              id="latitude"
            >
              <TextInput
                id="latitude"
                value={settings.latitude || ''}
                onChange={v => handleLocationChange(v, settings.longitude, false)}
                onBlur={() => handleBlur('location')}
                placeholder="37.7749"
              />
            </SettingField>

            <SettingField
              label="Longitude"
              hint="Longitude coordinate"
              id="longitude"
            >
              <TextInput
                id="longitude"
                value={settings.longitude || ''}
                onChange={v => handleLocationChange(settings.latitude, v, false)}
                onBlur={() => handleBlur('location')}
                placeholder="-122.4194"
              />
            </SettingField>

            <div className={styles.detectRow}>
              <button
                type="button"
                className={styles.detectBtn}
                disabled={!geoSupport.supported}
                title={geoSupport.supported ? undefined : geoSupport.message}
                onClick={() => {
                  if (!navigator.geolocation) {
                    addToast({ message: 'Browser geolocation not supported', type: 'error' })
                    return
                  }
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      const lat = pos.coords.latitude.toFixed(4)
                      const lng = pos.coords.longitude.toFixed(4)
                      handleLocationChange(lat, lng, true)
                      addToast({ message: `Location detected: ${lat}, ${lng}`, type: 'success' })
                    },
                    (err) => {
                      addToast({ message: describeGeoError(err), type: 'error' })
                    }
                  )
                }}
              >
                Auto-Detect Location (Browser GPS)
              </button>
              {!geoSupport.supported && (
                <p className={styles.updateTip} role="status">{geoSupport.message}</p>
              )}
            </div>
          </div>
        </section>

        {/* Mobile Web App (dynamically hidden on desktop) */}
        {showInstallButton && (
          <section className={styles.section} aria-labelledby="mobile-app-heading" hidden={!showSection('mobile')}>
            <h2 id="mobile-app-heading" className={styles.sectionTitle}>Mobile Web App</h2>
            <div className={styles.field}>
              <div className={styles.fieldMeta}>
                <span className={styles.fieldLabel}>Install WLEDashboard</span>
                <p className={styles.fieldHint}>
                  Run WLEDashboard as a standalone full-screen web app directly on your mobile device.
                </p>
              </div>
              <div className={styles.fieldControl}>
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={openInstallModal}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    backgroundColor: 'var(--accent-violet-10)',
                    color: 'var(--accent-violet)',
                    borderColor: 'var(--accent-violet)',
                    fontWeight: 600,
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <path d="M8 2v8m0 0l-3-3m3 3l3-3M2 13h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Install App to Home Screen
                </button>
              </div>
            </div>
          </section>
        )}
        {/* Advanced Mode */}
        <section className={styles.section} aria-labelledby="advanced-heading" hidden={!showSection('advanced')}>
          <div className={styles.sectionHeader}>
            <h2 id="advanced-heading" className={styles.sectionTitle}>Advanced Mode</h2>
            <p className={styles.sectionSubtitle}>
              Unlock developer telemetry, live activity stream console, low-level diagnostics, and administrative controls.
            </p>
          </div>
          <div className={styles.fields}>
            <SettingField
              label="Enable Advanced Mode"
              hint="Adds an Advanced system page to the sidebar featuring process health, real-time activity streaming, network diagnostics, and administrative tools."
              id="advanced_mode"
            >
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  id="advanced_mode"
                  checked={advancedMode}
                  onChange={handleToggleAdvancedMode}
                />
                <span className={styles.toggleSlider} />
              </label>
            </SettingField>
          </div>
        </section>

        {/* About */}
        {/* Backup & Restore */}
        <section className={styles.section} aria-labelledby="backup-heading" hidden={!showSection('backup')}>
          <div className={styles.sectionHeader}>
            <h2 id="backup-heading" className={styles.sectionTitle}>Backup & Restore</h2>
            <p className={styles.sectionSubtitle}>
              Export a complete snapshot of all devices, groups, automations, 3D spatial layouts, routines, palettes, and studio timelines. Import a previous backup to restore or migrate your configuration.
            </p>
          </div>

          {/* Export Row */}
          <div className={styles.backupRow}>
            <div className={styles.backupRowMeta}>
              <span className={styles.backupRowLabel}>Export Backup</span>
              <span className={styles.backupRowHint}>Downloads a timestamped JSON file containing all 18 database tables. Safe to run at any time and does not affect live data.</span>
            </div>
            <button
              type="button"
              className={styles.backupBtn}
              onClick={handleBackupExport}
              disabled={backupExporting}
              aria-label="Download full backup as JSON file"
            >
              {backupExporting ? (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={styles.backupSpinner}>
                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                  </svg>
                  Exporting...
                </>
              ) : (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Download Backup
                </>
              )}
            </button>
          </div>

          {/* Import Row */}
          <div className={styles.backupRow}>
            <div className={styles.backupRowMeta}>
              <span className={styles.backupRowLabel}>Restore from Backup</span>
              <span className={styles.backupRowHint}>Select a previously exported JSON backup file. You will be shown a preview of the backup version and record counts before any data is written.</span>
            </div>
            <button
              type="button"
              className={styles.backupBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={restoreState !== 'idle'}
              aria-label="Select backup file to restore"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              Select Backup File
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleRestoreFileSelect}
              aria-hidden="true"
            />
          </div>

          {/* Restore Preview Panel */}
          {restorePreview && restoreState === 'previewing' && (() => {
            const backupVer = restorePreview.schema_version || restorePreview.version || 'unknown'
            const currentVer = __APP_VERSION__
            const isOlderBackup = backupVer !== currentVer
            const counts = restorePreview.row_counts || {}
            return (
              <div className={styles.restorePreviewPanel}>
                <div className={styles.restorePreviewHeader}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span>Backup Preview</span>
                </div>

                <div className={styles.restoreVersionRow}>
                  <span className={styles.restoreVersionItem}>
                    <strong>Backup version:</strong> v{backupVer}
                  </span>
                  <span className={styles.restoreVersionItem}>
                    <strong>Current version:</strong> v{currentVer}
                  </span>
                  {isOlderBackup && (
                    <span className={styles.restoreVersionWarning}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                        <line x1="12" y1="9" x2="12" y2="13" />
                        <line x1="12" y1="17" x2="12.01" y2="17" />
                      </svg>
                      This backup is from v{backupVer} and you are running v{currentVer}. Features added since that version will not be in this backup and will remain empty after restore.
                    </span>
                  )}
                </div>

                {Object.keys(counts).length > 0 && (
                  <div className={styles.restoreCountGrid}>
                    {Object.entries(counts).map(([table, count]) => (
                      <div key={table} className={styles.restoreCountItem}>
                        <span className={styles.restoreCountValue}>{count}</span>
                        <span className={styles.restoreCountLabel}>{table.replace(/_/g, ' ')}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className={styles.restoreModeRow}>
                  <span className={styles.restoreModeLabel}>Restore scope (uncheck to skip):</span>
                  <div className={styles.restoreModeOptions}>
                    {RESTORE_CATEGORIES.map((cat) => {
                      const catCount = cat.tables.reduce((n, t) => n + (counts[t] ?? 0), 0)
                      return (
                        <label key={cat.key} className={styles.restoreModeOption}>
                          <input
                            type="checkbox"
                            checked={selectedCategories.includes(cat.key)}
                            onChange={() => toggleRestoreCategory(cat.key)}
                            aria-label={`Restore ${cat.label}`}
                          />
                          <div>
                            <strong>{cat.label} ({catCount})</strong>
                            <p>{cat.hint} Child records with missing parents are skipped automatically.</p>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                  {selectedCategories.length === 0 && (
                    <div className={styles.restoreReplaceWarning}>
                      <strong>Select at least one category to restore.</strong>
                    </div>
                  )}
                </div>

                <div className={styles.restoreModeRow}>
                  <span className={styles.restoreModeLabel}>Restore mode:</span>
                  <div className={styles.restoreModeOptions}>
                    <label className={styles.restoreModeOption}>
                      <input
                        type="radio"
                        name="restoreMode"
                        value="merge"
                        checked={restoreMode === 'merge'}
                        onChange={() => setRestoreMode('merge')}
                      />
                      <div>
                        <strong>Merge</strong>
                        <p>Add or update records from the backup without deleting existing data.</p>
                      </div>
                    </label>
                    <label className={styles.restoreModeOption}>
                      <input
                        type="radio"
                        name="restoreMode"
                        value="replace"
                        checked={restoreMode === 'replace'}
                        onChange={() => { setRestoreMode('replace'); setShowReplaceConfirm(false) }}
                      />
                      <div>
                        <strong>Replace</strong>
                        <p>Clear all existing data first, then import the backup. This cannot be undone.</p>
                      </div>
                    </label>
                  </div>
                </div>

                {restoreMode === 'replace' && !showReplaceConfirm && (
                  <div className={styles.restoreReplaceWarning}>
                    <strong>Replace mode will permanently erase {selectedCategories.length < ALL_RESTORE_CATEGORIES.length ? `current data in the selected categories (${selectedCategories.join(', ')})` : 'all current devices, groups, automations, spatial layouts, and studio content'} before restoring.</strong> Click Confirm Replace below to acknowledge this is intentional.
                  </div>
                )}

                <div className={styles.restoreActions}>
                  <button
                    type="button"
                    className={styles.backupBtnSecondary}
                    onClick={handleRestoreDismiss}
                  >
                    Cancel
                  </button>
                  {restoreMode === 'replace' && !showReplaceConfirm ? (
                    <button
                      type="button"
                      className={styles.backupBtnDanger}
                      onClick={() => setShowReplaceConfirm(true)}
                    >
                      Confirm Replace
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={restoreMode === 'replace' ? styles.backupBtnDanger : styles.backupBtn}
                      onClick={handleRestoreCommit}
                      disabled={restoreState === 'importing' || selectedCategories.length === 0}
                    >
                      {restoreState === 'importing' ? 'Restoring...' : (restoreMode === 'replace' ? 'Replace & Restore' : 'Merge & Restore')}
                    </button>
                  )}
                </div>
              </div>
            )
          })()}
        </section>

        {/* About */}
        <section className={styles.section} aria-labelledby="about-heading" hidden={!showSection('about')}>
          <h2 id="about-heading" className={styles.sectionTitle}>About</h2>
          <div className={styles.aboutGrid}>
            <AboutRow label="Website" value={<a href="https://wledashboard.com" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-cyan)' }}>wledashboard.com</a>} />
            <AboutRow label="Version" value={`v${__APP_VERSION__}`} />
            <AboutRow label="Storage" value="Local SQLite (local-first, no cloud)" />
            <AboutRow label="License" value="All Rights Reserved (Copyright (c) 2026 Jasen Henry)" />
          </div>

          {/* Community & Special Thanks Infinite Marquee */}
          <div className={styles.specialThanksSection}>
            <div className={styles.specialThanksHeader}>
              <h3 className={styles.specialThanksTitle}>Community & Special Thanks</h3>
            </div>
            <p className={styles.specialThanksDesc}>
              Special thanks to community members whose feature requests, feedback, and bug reports help shape WLEDashboard. (Hover to pause)
            </p>
            <div className={styles.thanksMarqueeContainer}>
              <div className={styles.thanksMarqueeTrack}>
                {[...CONTRIBUTORS, ...CONTRIBUTORS].map((c, idx) => (
                  <div key={`${c.name}-${idx}`} className={styles.thanksRow}>
                    <span className={`${styles.platformIcon} ${c.platform === 'github' ? styles.platformIconGithub : styles.platformIconReddit}`}>
                      {c.platform === 'github' ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"/>
                        </svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zm5.01 4.744c.688 0 1.25.561 1.25 1.249a1.25 1.25 0 0 1-2.498.056l-2.597-.547-.8 3.747c1.824.07 3.48.632 4.674 1.488.308-.309.73-.491 1.207-.491.968 0 1.754.786 1.754 1.754 0 .716-.435 1.333-1.01 1.614a3.111 3.111 0 0 1 .042.52c0 2.694-3.13 4.87-7.004 4.87-3.874 0-7.004-2.176-7.004-4.87 0-.183.015-.366.043-.534A1.748 1.748 0 0 1 4.028 12c0-.968.786-1.754 1.754-1.754.463 0 .898.196 1.207.49 1.207-.883 2.878-1.43 4.744-1.487l.885-4.182a.342.342 0 0 1 .14-.197.35.35 0 0 1 .238-.042l2.906.617a1.214 1.214 0 0 1 1.108-.701zM9.25 12C8.561 12 8 12.562 8 13.25c0 .687.561 1.248 1.25 1.248.687 0 1.248-.561 1.248-1.249 0-.688-.561-1.249-1.249-1.249zm5.5 0c-.687 0-1.248.561-1.248 1.25 0 .687.561 1.248 1.249 1.248.688 0 1.249-.561 1.249-1.249 0-.687-.562-1.249-1.25-1.249zm-4.742 3.892a.342.342 0 0 0-.25.578c.67.662 1.64.992 2.242.992.602 0 1.572-.33 2.242-.992a.342.342 0 1 0-.482-.486c-.516.516-1.32.744-1.76.744-.44 0-1.244-.228-1.76-.744a.339.339 0 0 0-.232-.092z"/>
                        </svg>
                      )}
                    </span>
                    <span className={styles.thanksName}>
                      {c.name}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* One-Time Unit Preference Modal */}
      {showUnitPromptModal && (
        <div className={styles.modalOverlay} onClick={() => handleSelectUnitPreference(null)}>
          <div className={styles.promptModal} onClick={e => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Location Updated</h3>
            <p className={styles.modalBody}>
              Would you like to set your room measurement units for 3D Spatial View based on your region preference?
            </p>
            <div className={styles.promptOptions}>
              <button
                type="button"
                className={styles.promptBtnPrimary}
                onClick={() => handleSelectUnitPreference('imperial')}
              >
                Imperial (Feet - ft)
              </button>
              <button
                type="button"
                className={styles.promptBtnPrimary}
                onClick={() => handleSelectUnitPreference('metric')}
              >
                Metric (Meters - m)
              </button>
            </div>
            <button
              type="button"
              className={styles.promptBtnSecondary}
              onClick={() => handleSelectUnitPreference(null)}
            >
              Keep Current Preference ({settings.unit_system === 'imperial' ? 'Imperial' : 'Metric'})
            </button>
          </div>
        </div>
      )}

      {/* Interactive Demo Mode Double Confirmation Modal */}
      {showDemoModal && (
        <div className={styles.modalOverlay} onClick={() => setShowDemoModal(false)}>
          <div className={styles.promptModal} onClick={e => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Enable Interactive Demo Mode?</h3>
            <div className={styles.demoNoticeBox}>
              <p className={styles.demoNoticeHighlight}>Physical devices are hidden but preserved.</p>
              <p className={styles.demoNoticeText}>
                Simulated virtual devices and a companion 3D spatial floorplan will be loaded so you can safely explore color controls, segments, presets, and spatial mapping without affecting your physical hardware.
              </p>
            </div>
            <p className={styles.modalBody}>
              No physical controllers or settings will be modified or deleted. You can return to your live setup at any time from General Settings or the top navigation banner.
            </p>
            <div className={styles.demoModalActions}>
              <button
                type="button"
                className={styles.promptBtnSecondary}
                onClick={() => setShowDemoModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.promptBtnPrimary}
                onClick={handleConfirmEnableDemo}
              >
                Enable Demo Mode
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SettingField({ label, hint, id, children }) {
  return (
    <div className={styles.field}>
      <div className={styles.fieldMeta}>
        <label htmlFor={id} className={styles.fieldLabel}>{label}</label>
        {hint && <p className={styles.fieldHint}>{hint}</p>}
      </div>
      <div className={styles.fieldControl}>{children}</div>
    </div>
  )
}

function NumberInput({ id, value, onChange, onBlur, min, max, step, unit }) {
  return (
    <div className={styles.numberInput}>
      <input
        type="number"
        id={id}
        value={value}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
        min={min}
        max={max}
        step={step}
        className={styles.numberInputField}
      />
      {unit && <span className={styles.unit}>{unit}</span>}
    </div>
  )
}

function TextInput({ id, value, onChange, onBlur, placeholder, type = "text" }) {
  return (
    <div className={styles.numberInput}>
      <input
        type={type}
        id={id}
        value={value}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        className={styles.textInput}
      />
    </div>
  )
}

function AboutRow({ label, value }) {
  return (
    <div className={styles.aboutRow}>
      <span className={styles.aboutLabel}>{label}</span>
      <span className={styles.aboutValue}>{value}</span>
    </div>
  )
}
