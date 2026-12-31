import WebSocket from 'ws'
import { getDb } from '../db/database.js'
import { safeFetch, validateOutboundUrl } from './urlSecurityService.js'
import { logEvent } from './loggerService.js'
import { resolveTrackIntelligence } from './trackAnalysisService.js'

const RECONNECT_BASE_MS = 1000
const RECONNECT_MAX_MS = 30000
const PING_INTERVAL_MS = 30000

let wsClient = null
let reconnectTimer = null
let pingTimer = null
let reconnectAttempts = 0
let clientEnabled = false
let activeOrigin = null
let activeToken = ''
let msgSeq = 0
let lastLookaheadKey = null

let connectionMeta = {
  connected: false,
  authenticated: false,
  url: null,
  lastEventAt: null,
  error: null,
}

const cachedPlayers = new Map() // player_id -> raw player object
const cachedQueues = new Map()  // queue_id -> raw queue object

function readSetting(key, fallback = '') {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? row.value : fallback
  } catch {
    return fallback
  }
}

function getConfiguredPlayerFilter() {
  return String(readSetting('media_ma_players', '') || '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function getPlayerTargetMap() {
  const raw = readSetting('media_ma_player_targets', '{}')
  try {
    const parsed = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function resolveMaImageUrl(image, baseOrigin) {
  if (!image) return null
  if (typeof image === 'string') {
    const trimmed = image.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed
    if (trimmed.startsWith('/') && baseOrigin) return `${baseOrigin}${trimmed}`
    return null
  }
  if (typeof image === 'object') {
    const imgPath = String(image.path || '').trim()
    const provider = String(image.provider || '').trim()
    if (!imgPath) return null
    if ((imgPath.startsWith('https://') || imgPath.startsWith('http://')) && image.remotely_accessible !== false) {
      return imgPath
    }
    if (baseOrigin && provider) {
      return `${baseOrigin}/imageproxy?path=${encodeURIComponent(imgPath)}&provider=${encodeURIComponent(provider)}&size=500`
    }
    if (imgPath.startsWith('https://') || imgPath.startsWith('http://')) return imgPath
  }
  return null
}

function extractMediaItemMeta(item, baseOrigin) {
  if (!item || typeof item !== 'object') return null
  const media = item.media_item && typeof item.media_item === 'object' ? item.media_item : item
  const title = media.name || item.name || item.title || null
  if (!title) return null

  let artist = ''
  if (Array.isArray(media.artists) && media.artists.length > 0) {
    artist = media.artists.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean).join(', ')
  } else if (typeof media.artist === 'string') {
    artist = media.artist
  } else if (media.artist?.name) {
    artist = media.artist.name
  }

  const album = media.album?.name || (typeof media.album === 'string' ? media.album : null)
  const durationSec = Number(media.duration ?? item.duration)
  const durationMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : null

  let isrc = null
  if (Array.isArray(media.external_ids)) {
    const found = media.external_ids.find((pair) => Array.isArray(pair) && String(pair[0]).toLowerCase() === 'isrc')
    if (found && found[1]) isrc = String(found[1]).trim().toUpperCase()
  } else if (typeof media.isrc === 'string' && media.isrc.trim()) {
    isrc = media.isrc.trim().toUpperCase()
  }

  let spotifyTrackId = null
  if (Array.isArray(media.provider_mappings)) {
    const sp = media.provider_mappings.find((m) => String(m?.provider_domain || '').toLowerCase() === 'spotify' && m?.item_id)
    if (sp) spotifyTrackId = String(sp.item_id)
  }

  let localPath = null
  if (Array.isArray(media.provider_mappings)) {
    const fsMap = media.provider_mappings.find((m) => String(m?.provider_domain || '').toLowerCase() === 'filesystem_local' && m?.item_id)
    if (fsMap) localPath = String(fsMap.item_id)
  }

  const rawImg =
    item.image ||
    media.metadata?.images?.[0] ||
    media.album?.metadata?.images?.[0] ||
    media.image ||
    null
  const albumArt = resolveMaImageUrl(rawImg, baseOrigin)

  return {
    track_id: spotifyTrackId || media.uri || item.queue_item_id || null,
    track_name: String(title),
    artist_name: artist || 'Unknown Artist',
    album_name: album || null,
    duration_ms: durationMs,
    isrc,
    local_path: localPath,
    album_art: albumArt,
  }
}

export function extractMaPlayersAndQueues(playersRaw = [], queuesRaw = [], baseOrigin = null) {
  const queueList = Array.isArray(queuesRaw) ? queuesRaw : []
  const playerList = Array.isArray(playersRaw) ? playersRaw : []
  const queueById = new Map()
  for (const q of queueList) {
    if (q?.queue_id) queueById.set(q.queue_id, q)
  }

  const players = playerList.map((p) => {
    const playerId = p.player_id || p.id
    const q = queueById.get(playerId) || queueById.get(p.active_source) || null
    const current = q?.current_item ? extractMediaItemMeta(q.current_item, baseOrigin) : null
    const next = q?.next_item ? extractMediaItemMeta(q.next_item, baseOrigin) : null
    const elapsedSec = Number(q?.elapsed_time ?? p?.elapsed_time)
    const elapsedMs = Number.isFinite(elapsedSec) && elapsedSec >= 0 ? Math.round(elapsedSec * 1000) : null
    const state = String(q?.state || p?.state || 'idle').toLowerCase()

    return {
      player_id: playerId,
      display_name: p.display_name || p.name || playerId,
      available: p.available !== false,
      state,
      is_playing: state === 'playing',
      active_source: p.active_source || null,
      volume_level: p.volume_level ?? null,
      queue_id: q?.queue_id || null,
      elapsed_ms: elapsedMs,
      current_track: current,
      next_track: next,
    }
  })

  const queues = queueList.map((q) => {
    const elapsedSec = Number(q?.elapsed_time)
    return {
      queue_id: q.queue_id,
      display_name: q.display_name || q.queue_id,
      state: String(q.state || 'idle').toLowerCase(),
      elapsed_ms: Number.isFinite(elapsedSec) && elapsedSec >= 0 ? Math.round(elapsedSec * 1000) : null,
      current_track: q.current_item ? extractMediaItemMeta(q.current_item, baseOrigin) : null,
      next_track: q.next_item ? extractMediaItemMeta(q.next_item, baseOrigin) : null,
    }
  })

  return { players, queues }
}

export async function callMaApi(command, args = {}, { url, token, fetchImpl = globalThis.fetch } = {}) {
  const rawUrl = String(url ?? readSetting('media_ma_url', '') ?? '').trim().replace(/\/+$/, '')
  const rawToken = String(token ?? readSetting('media_ma_token', '') ?? '').trim()

  if (!rawUrl) {
    return { ok: false, error: 'Music Assistant Server URL is required.' }
  }

  const policyCheck = validateOutboundUrl(rawUrl, { allowPrivateHttps: true })
  if (!policyCheck.ok) {
    return {
      ok: false,
      blockedBySecurityPolicy: true,
      error: policyCheck.reason,
    }
  }

  const headers = { 'Content-Type': 'application/json' }
  if (rawToken) {
    headers.Authorization = `Bearer ${rawToken}`
  }

  try {
    const res = await safeFetch(`${policyCheck.origin}/api`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ command, args }),
      allowPrivateHttps: true,
      fetchImpl,
      timeoutMs: 6000,
    })
    if (!res.ok) {
      return { ok: false, error: `Music Assistant returned HTTP ${res.status}` }
    }
    return {
      ok: true,
      origin: policyCheck.origin,
      data: res.json(),
    }
  } catch (err) {
    return {
      ok: false,
      blockedBySecurityPolicy: err?.code === 'URL_POLICY_BLOCKED',
      error: err.message,
    }
  }
}

export async function testMusicAssistantConnection({ url, token, fetchImpl = globalThis.fetch } = {}) {
  const playersRes = await callMaApi('players/all', {}, { url, token, fetchImpl })
  if (!playersRes.ok) {
    return {
      ok: false,
      players: [],
      queues: [],
      blockedBySecurityPolicy: playersRes.blockedBySecurityPolicy,
      error: playersRes.error,
    }
  }

  const queuesRes = await callMaApi('player_queues/all', {}, { url, token, fetchImpl })
  const infoRes = await callMaApi('server_info', {}, { url, token, fetchImpl }).catch(() => ({ ok: false }))

  const normalized = extractMaPlayersAndQueues(
    Array.isArray(playersRes.data) ? playersRes.data : [],
    queuesRes.ok && Array.isArray(queuesRes.data) ? queuesRes.data : [],
    playersRes.origin
  )

  return {
    ok: true,
    origin: playersRes.origin,
    players: normalized.players,
    queues: normalized.queues,
    serverInfo: infoRes.ok ? infoRes.data : null,
  }
}

function selectPlayingPlayer(players) {
  const filter = getConfiguredPlayerFilter()
  const candidates = filter.length > 0
    ? players.filter((p) => filter.includes(p.player_id))
    : players
  return candidates.find((p) => p.is_playing && p.current_track) || null
}

async function publishPlayingSnapshot(players, origin, token, fetchImpl) {
  const { reportProviderState } = await import('./mediaSyncService.js')
  const playing = selectPlayingPlayer(players)

  if (!playing || !playing.current_track) {
    await reportProviderState('musicassistant', { is_playing: false }, { fetchImpl })
    return { is_playing: false }
  }

  const track = playing.current_track
  const targetsMap = getPlayerTargetMap()
  const targetOverride = targetsMap[playing.player_id] || null
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {}
  const requiresProxy = Boolean(track.album_art && origin && track.album_art.startsWith(origin))

  // Pre-analyze queued next track in the background (lookahead)
  if (playing.next_track) {
    const nextKey = `${playing.next_track.artist_name}::${playing.next_track.track_name}`
    if (nextKey !== lastLookaheadKey) {
      lastLookaheadKey = nextKey
      resolveTrackIntelligence(playing.next_track, { fetchImpl }).catch(() => {})
    }
  }

  return reportProviderState(
    'musicassistant',
    {
      is_playing: true,
      player_id: playing.player_id,
      track_id: track.track_id || `ma:${playing.player_id}:${track.artist_name}::${track.track_name}`,
      track_name: track.track_name,
      artist_name: track.artist_name,
      album_name: track.album_name,
      duration_ms: track.duration_ms,
      elapsed_ms: playing.elapsed_ms,
      isrc: track.isrc,
      local_path: track.local_path,
      album_art: track.album_art,
      next_track: playing.next_track,
      device_name: playing.display_name,
      target_override: targetOverride,
    },
    {
      fetchImpl,
      allowPrivateHttps: true,
      trustedOrigin: origin,
      authHeaders,
      _requiresProxy: requiresProxy,
    }
  )
}

export async function pollMusicAssistantOnce({ fetchImpl = globalThis.fetch } = {}) {
  const enabled = readSetting('media_ma_enabled', '0') === '1'
  const rawUrl = String(readSetting('media_ma_url', '') || '').trim()
  const rawToken = String(readSetting('media_ma_token', '') || '').trim()

  if (!enabled || !rawUrl) {
    return { skipped: true }
  }

  const res = await testMusicAssistantConnection({ url: rawUrl, token: rawToken, fetchImpl })
  if (!res.ok) {
    connectionMeta = { ...connectionMeta, error: res.error }
    return { ok: false, error: res.error }
  }

  cachedPlayers.clear()
  for (const p of res.players) cachedPlayers.set(p.player_id, p)
  const state = await publishPlayingSnapshot(res.players, res.origin, rawToken, fetchImpl)
  return { ok: true, state }
}

// ─── Real-Time WebSocket Client ───────────────────────────────────────────────

function clearTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (pingTimer) {
    clearInterval(pingTimer)
    pingTimer = null
  }
}

function sendWsCommand(ws, command, args = {}) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return null
  const messageId = `wled_${++msgSeq}`
  try {
    ws.send(JSON.stringify({ message_id: messageId, command, args }))
    return messageId
  } catch {
    return null
  }
}

function scheduleReconnect() {
  if (!clientEnabled || reconnectTimer) return
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempts, RECONNECT_MAX_MS)
  reconnectAttempts += 1
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (clientEnabled) openMaSocket()
  }, delay)
  reconnectTimer.unref?.()
}

function pushCachedWsSnapshot() {
  const normalized = extractMaPlayersAndQueues(
    [...cachedPlayers.values()],
    [...cachedQueues.values()],
    activeOrigin
  )
  publishPlayingSnapshot(normalized.players, activeOrigin, activeToken, globalThis.fetch).catch(() => {})
}

function openMaSocket() {
  if (!activeOrigin) return
  const wsUrl = activeOrigin.replace(/^http/i, 'ws') + '/ws'

  let ws
  try {
    ws = new WebSocket(wsUrl, { handshakeTimeout: 5000 })
  } catch (err) {
    connectionMeta = { ...connectionMeta, connected: false, authenticated: false, error: err.message }
    scheduleReconnect()
    return
  }

  wsClient = ws
  let isAlive = true
  let bootstrapped = false

  const bootstrap = () => {
    if (bootstrapped) return
    bootstrapped = true
    connectionMeta.authenticated = true
    connectionMeta.error = null
    sendWsCommand(ws, 'players/all')
    sendWsCommand(ws, 'player_queues/all')
  }

  ws.on('open', () => {
    if (wsClient !== ws) return
    reconnectAttempts = 0
    isAlive = true
    connectionMeta = {
      connected: true,
      authenticated: !activeToken,
      url: wsUrl,
      lastEventAt: new Date().toISOString(),
      error: null,
    }
    if (pingTimer) clearInterval(pingTimer)
    pingTimer = setInterval(() => {
      if (wsClient !== ws || ws.readyState !== WebSocket.OPEN) {
        clearInterval(pingTimer)
        return
      }
      if (!isAlive) {
        try { ws.terminate() } catch {}
        return
      }
      isAlive = false
      try { ws.ping() } catch {}
    }, PING_INTERVAL_MS)
    pingTimer.unref?.()

    if (!activeToken) {
      bootstrap()
    }
    logEvent('info', 'media', `Connected to Music Assistant WebSocket at ${wsUrl}`)
  })

  ws.on('pong', () => {
    isAlive = true
  })

  ws.on('message', (raw) => {
    if (wsClient !== ws) return
    isAlive = true
    connectionMeta.lastEventAt = new Date().toISOString()

    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }

    // Initial handshake message carrying server_info
    if (msg.server_id || msg.schema_version) {
      if (activeToken) {
        sendWsCommand(ws, 'auth', { token: activeToken })
      } else {
        bootstrap()
      }
      return
    }

    // Command responses
    if (msg.message_id && msg.error_code) {
      connectionMeta.error = msg.details || `Music Assistant error ${msg.error_code}`
      return
    }

    if (msg.message_id && msg.result !== undefined) {
      if (!bootstrapped && activeToken) {
        bootstrap()
        return
      }
      if (Array.isArray(msg.result)) {
        let changed = false
        for (const item of msg.result) {
          if (item?.player_id) {
            cachedPlayers.set(item.player_id, item)
            changed = true
          } else if (item?.queue_id) {
            cachedQueues.set(item.queue_id, item)
            changed = true
          }
        }
        if (changed) pushCachedWsSnapshot()
      }
      return
    }

    // Real-time event stream
    if (msg.event) {
      const data = msg.data
      if (msg.event === 'player_updated' && data?.player_id) {
        cachedPlayers.set(data.player_id, data)
        pushCachedWsSnapshot()
      } else if (msg.event === 'queue_updated' && data?.queue_id) {
        cachedQueues.set(data.queue_id, data)
        pushCachedWsSnapshot()
      } else if (msg.event === 'queue_time_updated' && msg.object_id && typeof data === 'number') {
        const existing = cachedQueues.get(msg.object_id)
        if (existing) {
          cachedQueues.set(msg.object_id, { ...existing, elapsed_time: data })
          pushCachedWsSnapshot()
        }
      } else if (msg.event === 'queue_items_updated' && msg.object_id) {
        sendWsCommand(ws, 'player_queues/get', { queue_id: msg.object_id })
      }
    }
  })

  ws.on('error', (err) => {
    if (wsClient !== ws) return
    connectionMeta.error = err.message
  })

  ws.on('close', () => {
    if (wsClient !== ws) return
    wsClient = null
    if (pingTimer) {
      clearInterval(pingTimer)
      pingTimer = null
    }
    connectionMeta.connected = false
    connectionMeta.authenticated = false
    scheduleReconnect()
  })
}

export function startMusicAssistantClient() {
  stopMusicAssistantClient()
  const enabled = readSetting('media_ma_enabled', '0') === '1'
  const rawUrl = String(readSetting('media_ma_url', '') || '').trim().replace(/\/+$/, '')
  const rawToken = String(readSetting('media_ma_token', '') || '').trim()

  if (!enabled || !rawUrl) {
    connectionMeta = { connected: false, authenticated: false, url: null, lastEventAt: null, error: null }
    return
  }

  const check = validateOutboundUrl(rawUrl, { allowPrivateHttps: true })
  if (!check.ok) {
    connectionMeta = { connected: false, authenticated: false, url: rawUrl, lastEventAt: null, error: check.reason }
    return
  }

  clientEnabled = true
  activeOrigin = check.origin
  activeToken = rawToken
  openMaSocket()
}

export function stopMusicAssistantClient() {
  clientEnabled = false
  clearTimers()
  if (wsClient) {
    const old = wsClient
    wsClient = null
    try { old.close() } catch {}
  }
  cachedPlayers.clear()
  cachedQueues.clear()
  connectionMeta.connected = false
  connectionMeta.authenticated = false
}

export function syncMusicAssistantConnection() {
  startMusicAssistantClient()
}

export function getMusicAssistantConnectionStatus() {
  return { ...connectionMeta }
}
