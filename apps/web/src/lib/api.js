/**
 * API client for WLEDashboard backend.
 * All WLED calls are proxied through /api — the frontend never talks directly
 * to device IPs.
 */

const BASE = '/api'

async function request(method, path, body, timeoutMs) {
  const isFormData = body instanceof FormData
  const controller = timeoutMs ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: isFormData ? undefined : (body ? { 'Content-Type': 'application/json' } : undefined),
      body: isFormData ? body : (body ? JSON.stringify(body) : undefined),
      signal: controller?.signal,
    })
  } finally {
    if (timer) clearTimeout(timer)
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw Object.assign(new Error(err.error ?? res.statusText), { status: res.status, data: err })
  }

  if (res.status === 204) return null
  return res.json()
}

// ─── Devices ──────────────────────────────────────────────────────────────────
export const devicesApi = {
  list: () => request('GET', '/devices'),
  get: (id) => request('GET', `/devices/${id}`),
  create: (data) => request('POST', '/devices', data),
  update: (id, data) => request('PATCH', `/devices/${id}`, data),
  delete: (id) => request('DELETE', `/devices/${id}`),
  reorder: (ids) => request('POST', '/devices/reorder', { ids }),
  command: (id, payload) => request('POST', `/devices/${id}/command`, payload, 10000),
  refresh: (id) => request('POST', `/devices/${id}/refresh`, undefined, 10000),
  syncNames: (ids) => request('POST', '/devices/sync-names', { ids }, 30000),
  syncLedCounts: (ids) => request('POST', '/devices/sync-led-counts', { ids }, 30000),
  effects: (id) => request('GET', `/devices/${id}/effects`),
  state: (id) => request('GET', `/devices/${id}/state`),
  uploadFirmware: (id, formData) => request('POST', `/devices/${id}/firmware`, formData),
}

// ─── Settings ─────────────────────────────────────────────────────────────────
export const settingsApi = {
  get: () => request('GET', '/settings'),
  update: (data) => request('PATCH', '/settings', data),
  regenerateApiToken: () => request('POST', '/settings/api-token/regenerate'),
  uploadWallpaper: async (formData) => {
    const res = await fetch(`${BASE}/settings/wallpaper`, {
      method: 'POST',
      body: formData,
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    return json
  },
  deleteWallpaper: () => request('DELETE', '/settings/wallpaper'),
}

// ─── Groups ───────────────────────────────────────────────────────────────────
export const groupsApi = {
  list: () => request('GET', '/groups'),
  get: (id) => request('GET', `/groups/${id}`),
  create: (data) => request('POST', '/groups', data),
  update: (id, data) => request('PATCH', `/groups/${id}`, data),
  delete: (id) => request('DELETE', `/groups/${id}`),
  reorder: (ids) => request('POST', '/groups/reorder', { ids }),
  command: (id, payload) => request('POST', `/groups/${id}/command`, payload, 10000),
}

export const stripsApi = {
  list: () => request('GET', '/virtual-strips'),
  get: (id) => request('GET', `/virtual-strips/${id}`),
  create: (data) => request('POST', '/virtual-strips', data),
  update: (id, data) => request('PATCH', `/virtual-strips/${id}`, data),
  delete: (id) => request('DELETE', `/virtual-strips/${id}`),
  play: (id, data) => request('POST', `/virtual-strips/${id}/play`, data, 15000),
  stop: (id) => request('POST', `/virtual-strips/${id}/stop`, undefined, 15000),
  status: (id) => request('GET', `/virtual-strips/${id}/status`),
}

// ─── Config (Export/Import) ───────────────────────────────────────────────────
export const configApi = {
  export: () => request('GET', '/config/export'),
  categories: () => request('GET', '/config/categories'),
  import: (data, mode = 'merge', categories) => request(
    'POST',
    '/config/import',
    categories ? { data, mode, categories } : { data, mode },
  ),
}

// ─── Automation (Schedules & Routines) ────────────────────────────────────────
export const automationApi = {
  listSchedules: () => request('GET', '/automation/schedules'),
  createSchedule: (data) => request('POST', '/automation/schedules', data),
  updateSchedule: (id, data) => request('PATCH', `/automation/schedules/${id}`, data),
  deleteSchedule: (id) => request('DELETE', `/automation/schedules/${id}`),
  triggerSchedule: (id) => request('POST', `/automation/schedules/${id}/trigger`),

  listRoutines: () => request('GET', '/automation/routines'),
  createRoutine: (data) => request('POST', '/automation/routines', data),
  updateRoutine: (id, data) => request('PATCH', `/automation/routines/${id}`, data),
  deleteRoutine: (id) => request('DELETE', `/automation/routines/${id}`),
  executeRoutine: (id) => request('POST', `/automation/routines/${id}/execute`),

  getSunTimes: () => request('GET', '/automation/suntimes'),
}

// ─── Spatial ──────────────────────────────────────────────────────────────────
export const spatialApi = {
  getHierarchy: () => request('GET', '/spatial/hierarchy'),
  createDwelling: (data) => request('POST', '/spatial/dwellings', data),
  createFloor: (data) => request('POST', '/spatial/floors', data),
  createRoom: (data) => request('POST', '/spatial/rooms', data),
  updateRoom: (id, data) => request('PATCH', `/spatial/rooms/${id}`, data),
  deleteRoom: (id) => request('DELETE', `/spatial/rooms/${id}`),
  createAnchor: (data) => request('POST', '/spatial/anchors', data),
  updateAnchor: (id, data) => request('PATCH', `/spatial/anchors/${id}`, data),
  deleteAnchor: (id) => request('DELETE', `/spatial/anchors/${id}`),
}

// ─── Studio ───────────────────────────────────────────────────────────────────
export const studioApi = {
  getEffects: () => request('GET', '/studio/effects'),
  getPaletteCatalog: () => request('GET', '/studio/palettes/catalog'),
  listAnimations: () => request('GET', '/studio/animations'),
  createAnimation: (data) => request('POST', '/studio/animations', data),
  updateAnimation: (id, data) => request('PATCH', `/studio/animations/${id}`, data),
  deleteAnimation: (id) => request('DELETE', `/studio/animations/${id}`),
  playAnimation: (id, data) => request('POST', `/studio/animations/${id}/play`, data),
  stopAnimation: (filter) => request(
    'POST',
    '/studio/animations/stop',
    typeof filter === 'string'
      ? { animation_id: filter }
      : (filter && typeof filter === 'object' ? filter : {}),
  ),
  animationStatus: () => request('GET', '/studio/animations/status'),
  listPalettes: () => request('GET', '/studio/palettes'),
  createPalette: (data) => request('POST', '/studio/palettes', data),
  deletePalette: (id) => request('DELETE', `/studio/palettes/${id}`),
  getShapes: () => request('GET', '/studio/shapes'),
  previewObject: (data) => request('POST', '/studio/objects/preview', data),
  listObjects: () => request('GET', '/studio/objects'),
  createObject: (data) => request('POST', '/studio/objects', data),
  updateObject: (id, data) => request('PATCH', `/studio/objects/${id}`, data),
  deleteObject: (id) => request('DELETE', `/studio/objects/${id}`),
}

// ─── MQTT ─────────────────────────────────────────────────────────────────────
export const mqttApi = {
  getStatus: () => request('GET', '/mqtt/status'),
  configure: (data) => request('POST', '/mqtt/configure', data),
  publishDiscovery: () => request('POST', '/mqtt/discover'),
}

// ─── Audio ────────────────────────────────────────────────────────────────────
export const audioApi = {
  streamDdp: (data) => request('POST', '/audio/stream-ddp', data),
}

// ─── Matrix ───────────────────────────────────────────────────────────────────
export const matrixApi = {
  listConfigs: () => request('GET', '/matrix/configs'),
  createConfig: (data) => request('POST', '/matrix/configs', data),
  deleteConfig: (id) => request('DELETE', `/matrix/configs/${id}`),
  listDrawings: () => request('GET', '/matrix/drawings'),
  saveDrawing: (data) => request('POST', '/matrix/drawings', data),
  deleteDrawing: (id) => request('DELETE', `/matrix/drawings/${id}`),
  streamDdp: (data) => request('POST', '/matrix/stream-ddp', data),
}

// ─── Health ───────────────────────────────────────────────────────────────────
export const healthApi = {
  check: () => request('GET', '/health'),
}

// ─── Spotify & Multi-Platform Media Sync ──────────────────────────────────────
export const spotifyApi = {
  getStatus: () => request('GET', '/spotify/status'),
  disconnect: () => request('DELETE', '/spotify/disconnect'),
}

export const mediaApi = {
  getStatus: () => request('GET', '/media/status'),
  syncNow: () => request('POST', '/media/sync-now'),
  pushNowPlaying: (data) => request('POST', '/media/now-playing', data),
  clearNowPlaying: () => request('DELETE', '/media/now-playing'),
  getHaEntities: () => request('GET', '/media/ha/entities'),
  testHa: (data) => request('POST', '/media/ha/test', data),
  getMaPlayers: () => request('GET', '/media/ma/players'),
  testMa: (data) => request('POST', '/media/ma/test', data),
  setLatency: (data) => request('PATCH', '/media/latency', data),
  listAnalyses: ({ search = '', limit = 50, offset = 0 } = {}) => {
    const q = new URLSearchParams()
    if (search) q.set('search', search)
    q.set('limit', String(limit))
    q.set('offset', String(offset))
    return request('GET', `/media/analysis?${q.toString()}`)
  },
  getCurrentAnalysis: () => request('GET', '/media/analysis/current'),
  lookupAnalysis: (data) => request('POST', '/media/analysis/lookup', data),
  saveAnalysisOverride: (trackKey, data) => request('PUT', `/media/analysis/${encodeURIComponent(trackKey)}`, data),
  deleteAnalysis: (trackKey) => request('DELETE', `/media/analysis/${encodeURIComponent(trackKey)}`),
  uploadTrackForAnalysis: async (formData) => {
    const res = await fetch(`${BASE}/media/analysis/upload`, {
      method: 'POST',
      body: formData,
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    return json
  },
  startLibraryScan: (dir) => request('POST', '/media/analysis/scan', dir !== undefined ? { dir } : {}),
  getLibraryScanStatus: () => request('GET', '/media/analysis/scan/status'),
  validateWhitelist: (whitelist) => request('POST', '/media/whitelist/validate', { whitelist }),
}

// ─── Telegram Mobile Chat ─────────────────────────────────────────────────────
export const telegramApi = {
  getStatus: () => request('GET', '/telegram/status'),
  configure: (data) => request('POST', '/telegram/configure', data),
  testConnection: (bot_token) => request('POST', '/telegram/test', bot_token !== undefined ? { bot_token } : {}),
  sendTest: (data) => request('POST', '/telegram/send-test', data || {}),
  generatePairingCode: () => request('POST', '/telegram/pairing-code'),
  approveChat: (chat_id) => request('POST', '/telegram/chats/approve', { chat_id }),
  removeChat: (chatId) => request('DELETE', `/telegram/chats/${encodeURIComponent(chatId)}`),
}

// ─── AI Agents (MCP & ACP) ────────────────────────────────────────────────────
export const agentsApi = {
  getMcpTools: () => request('GET', '/mcp/tools'),
  getAcpAgents: () => request('GET', '/acp/agents'),
}

// ─── Weather ──────────────────────────────────────────────────────────────────
export const weatherApi = {
  getCurrent: () => request('GET', '/weather/current'),
  syncNow: () => request('POST', '/weather/sync-now'),
  testCondition: (condition) => request('POST', '/weather/test', { condition }),
  saveMappings: (mappings) => request('PATCH', '/weather/mappings', mappings),
}

// ─── System / Advanced ───────────────────────────────────────────────────────
export const systemApi = {
  getHealth: () => request('GET', '/system/health'),
  getTime: () => request('GET', '/system/time'),
  getLogs: (params) => {
    const q = new URLSearchParams()
    if (params?.level) q.set('level', params.level)
    if (params?.limit) q.set('limit', params.limit)
    const qs = q.toString()
    return request('GET', `/system/logs${qs ? `?${qs}` : ''}`)
  },
  clearLogs: () => request('POST', '/system/logs/clear'),
  runDiagnostics: () => request('POST', '/system/diagnostics/run'),
  restartPoller: () => request('POST', '/system/actions/restart-poller'),
  clearCache: () => request('POST', '/system/actions/clear-cache'),
  resetSpatial: () => request('POST', '/system/actions/reset-spatial'),
  factoryReset: (confirm) => request('POST', '/system/actions/factory-reset', { confirm }),
  getLatestWledRelease: (force = false) => request('GET', force ? '/system/wled-latest?force=1' : '/system/wled-latest'),
}
