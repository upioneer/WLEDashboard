import { Vibrant } from 'node-vibrant/node'
import { getDb } from '../db/database.js'
import { listDevices, sendDeviceCommand } from './deviceService.js'
import { listGroups, sendGroupCommand } from './groupService.js'
import { logEvent } from './loggerService.js'
import {
  safeFetch,
  validateOutboundUrl,
  getSecurityPolicyStatus,
} from './urlSecurityService.js'
import {
  getTrackAnalysis,
  resolveTrackIntelligence,
  getPlayerLatencyOffset,
} from './trackAnalysisService.js'
import {
  pollMusicAssistantOnce,
  startMusicAssistantClient,
  stopMusicAssistantClient,
  getMusicAssistantConnectionStatus,
} from './musicAssistantService.js'

export const MEDIA_SOURCES = ['webhook', 'musicassistant', 'homeassistant', 'spotify', 'lastfm', 'listenbrainz']

export const SOURCE_LABELS = {
  spotify: 'Spotify',
  musicassistant: 'Music Assistant',
  homeassistant: 'Home Assistant',
  lastfm: 'Last.fm',
  listenbrainz: 'ListenBrainz',
  webhook: 'Webhook',
}

export const DEFAULT_SOURCE_PRIORITY = ['webhook', 'musicassistant', 'homeassistant', 'spotify', 'lastfm', 'listenbrainz']

const LASTFM_PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f'
const FALLBACK_COLORS = [[99, 102, 241], [56, 189, 248], [139, 92, 246]]
const PALETTE_CACHE_MAX = 200

const providerStates = new Map()
const providerMeta = new Map()
const paletteCache = new Map()
const subscribers = new Set()

let pollerTimers = {
  lastfm: null,
  listenbrainz: null,
  homeassistant: null,
  webhookStale: null,
}

let currentMediaState = { is_playing: false }
let currentArtwork = null // { buffer, contentType, key, updatedAt }
let lastDispatchedTrackKey = null
let activeVersion = 0
let recomputeSeq = 0

function readSetting(key, fallback = null) {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? row.value : fallback
  } catch {
    return fallback
  }
}

export function subscribeToMedia(fn) {
  subscribers.add(fn)
  return () => subscribers.delete(fn)
}

export function getCurrentMediaState() {
  pruneStaleWebhookState()
  return currentMediaState
}

export function getCurrentArtwork() {
  return currentArtwork
}

export function getMediaTargets() {
  const devices = listDevices().filter((d) => d.spotify_sync_enabled === 1)
  const groups = listGroups().filter((g) => g.spotify_sync_enabled === 1)
  return { devices, groups }
}

export function getStaleTimeoutMs() {
  const raw = Number(readSetting('media_stale_timeout_sec', '300'))
  const sec = Number.isFinite(raw) ? Math.max(30, Math.min(3600, Math.round(raw))) : 300
  return sec * 1000
}

export function getSourcePriority() {
  const raw = readSetting('media_source_priority', DEFAULT_SOURCE_PRIORITY.join(',')) || ''
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => MEDIA_SOURCES.includes(s))
  const combined = [...parsed]
  for (const s of DEFAULT_SOURCE_PRIORITY) {
    if (!combined.includes(s)) combined.push(s)
  }
  return combined
}

export function getActiveSourceMode() {
  const mode = (readSetting('media_active_mode', 'auto') || 'auto').trim().toLowerCase()
  if (mode === 'auto' || MEDIA_SOURCES.includes(mode)) return mode
  return 'auto'
}

function notifyMediaSubscribers(state) {
  currentMediaState = state
  for (const fn of subscribers) {
    try { fn(currentMediaState) } catch {}
  }
}

function cachePalette(cacheKey, entry) {
  if (!cacheKey) return
  if (paletteCache.has(cacheKey)) {
    paletteCache.delete(cacheKey)
  } else if (paletteCache.size >= PALETTE_CACHE_MAX) {
    const oldestKey = paletteCache.keys().next().value
    if (oldestKey !== undefined) paletteCache.delete(oldestKey)
  }
  paletteCache.set(cacheKey, entry)
}

function getCachedPalette(cacheKey) {
  if (!cacheKey || !paletteCache.has(cacheKey)) return null
  const val = paletteCache.get(cacheKey)
  paletteCache.delete(cacheKey)
  paletteCache.set(cacheKey, val)
  return val
}

function parseDataUriArtwork(dataUri) {
  if (typeof dataUri !== 'string') return null
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(dataUri.trim())
  if (!match) {
    throw new Error('Invalid image data URI format (only base64 PNG/JPEG/WEBP/GIF supported)')
  }
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
  if (buffer.length === 0 || buffer.length > 1024 * 1024) {
    throw new Error('Encoded image data URI must be between 1 byte and 1 MB')
  }
  return {
    buffer,
    contentType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
  }
}

export async function lookupArtworkFallback(artist, track, fetchImpl = globalThis.fetch) {
  const query = [artist, track].map((s) => String(s || '').trim()).filter(Boolean).join(' ')
  if (!query) return null
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=1`
    const res = await safeFetch(url, { timeoutMs: 4500, maxBytes: 512 * 1024, fetchImpl })
    if (!res.ok) return null
    const json = res.json()
    const item = Array.isArray(json?.results) ? json.results[0] : null
    const art100 = item?.artworkUrl100 || item?.artworkUrl60
    if (!art100 || typeof art100 !== 'string') return null
    return art100.replace(/100x100bb/i, '600x600bb').replace(/60x60bb/i, '600x600bb')
  } catch {
    return null
  }
}

async function extractPaletteFromBuffer(buffer) {
  try {
    const palette = await Vibrant.from(buffer).getPalette()
    const colors = []
    if (palette?.Vibrant) colors.push(palette.Vibrant.rgb.map(Math.round))
    if (palette?.LightVibrant) colors.push(palette.LightVibrant.rgb.map(Math.round))
    if (palette?.DarkVibrant) colors.push(palette.DarkVibrant.rgb.map(Math.round))
    if (palette?.Muted && colors.length < 3) colors.push(palette.Muted.rgb.map(Math.round))
    if (palette?.LightMuted && colors.length < 3) colors.push(palette.LightMuted.rgb.map(Math.round))
    if (palette?.DarkMuted && colors.length < 3) colors.push(palette.DarkMuted.rgb.map(Math.round))
    while (colors.length > 0 && colors.length < 3) {
      colors.push([...colors[0]])
    }
    if (colors.length >= 3) {
      return colors.slice(0, 3)
    }
  } catch {}
  return FALLBACK_COLORS.map((c) => [...c])
}

async function dispatchColorsToTargets(colors, targetOverride = null) {
  if (!Array.isArray(colors) || colors.length !== 3) return
  const payload = { pl: -1, seg: [{ id: 0, pal: 0, col: colors }] }

  const overrideDeviceIds = Array.isArray(targetOverride?.deviceIds) ? targetOverride.deviceIds.filter(Boolean) : []
  const overrideGroupIds = Array.isArray(targetOverride?.groupIds) ? targetOverride.groupIds.filter(Boolean) : []
  const hasOverride = overrideDeviceIds.length > 0 || overrideGroupIds.length > 0

  if (hasOverride) {
    const allDevices = overrideDeviceIds.length > 0 ? listDevices() : []
    for (const devId of overrideDeviceIds) {
      const device = allDevices.find((d) => d.id === devId)
      if (device && device.is_online !== 0) {
        Promise.resolve(sendDeviceCommand(device, payload)).catch(() => {})
      }
    }
    for (const grpId of overrideGroupIds) {
      Promise.resolve(sendGroupCommand(grpId, payload)).catch(() => {})
    }
    return
  }

  const { devices, groups } = getMediaTargets()

  for (const device of devices) {
    if (device.is_online !== 0) {
      Promise.resolve(sendDeviceCommand(device, payload)).catch(() => {})
    }
  }

  for (const group of groups) {
    Promise.resolve(sendGroupCommand(group.id, payload)).catch(() => {})
  }
}

function isUsableImageUrl(url) {
  if (!url || typeof url !== 'string') return false
  if (url.includes(LASTFM_PLACEHOLDER_HASH)) return false
  return true
}

async function resolveArtworkAndPalette(trackPayload, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    allowPrivateHttps = false,
    authHeaders = {},
    trustedOrigin = null,
  } = options

  const artist = String(trackPayload.artist_name || '').trim()
  const track = String(trackPayload.track_name || '').trim()
  const cacheKey = artist || track ? `${artist.toLowerCase()}::${track.toLowerCase()}` : null
  const imageUrl = isUsableImageUrl(trackPayload.album_art) ? trackPayload.album_art : null
  const imageDataUri = trackPayload.album_art_data || null
  const artKey = trackPayload.track_id || cacheKey || String(Date.now())

  // Reuse LRU RGB palette if no new explicit data URI and track matches cache.
  // paletteCache stores only extracted RGB colors + URLs (never raw image Buffers).
  let cachedColors = null
  let cachedResolvedArtUrl = null
  if (cacheKey && !imageDataUri) {
    const cached = getCachedPalette(cacheKey)
    if (cached && (!imageUrl || cached.sourceUrl === imageUrl)) {
      cachedColors = cached.colors
      cachedResolvedArtUrl = cached.resolvedArtUrl
      const hasCurrentBufferedArt = currentArtwork?.key === artKey && Boolean(currentArtwork?.buffer)
      const requiresProxy = Boolean(options._requiresProxy || trackPayload._requiresProxy)
      const hasDirectHttpsArt = Boolean(cachedResolvedArtUrl && cachedResolvedArtUrl.startsWith('https://') && !requiresProxy)
      if (hasDirectHttpsArt || hasCurrentBufferedArt) {
        return {
          colors: cachedColors,
          resolvedArtUrl: cachedResolvedArtUrl,
          hasBufferedArt: hasCurrentBufferedArt,
        }
      }
    }
  }

  let buffer = null
  let contentType = 'image/jpeg'
  let resolvedArtUrl = imageUrl

  if (imageDataUri) {
    const decoded = parseDataUriArtwork(imageDataUri)
    buffer = decoded.buffer
    contentType = decoded.contentType
    resolvedArtUrl = null
  } else if (imageUrl) {
    try {
      let headersToSend = {}
      if (trustedOrigin) {
        try {
          if (new URL(imageUrl).origin.toLowerCase() === trustedOrigin.toLowerCase()) {
            headersToSend = { ...authHeaders }
          }
        } catch {}
      }
      const res = await safeFetch(imageUrl, {
        requireImage: true,
        headers: headersToSend,
        allowPrivateHttps,
        fetchImpl,
      })
      if (res.ok && res.buffer.length > 0) {
        buffer = res.buffer
        contentType = res.contentType
      }
    } catch (err) {
      if (err?.code === 'URL_POLICY_BLOCKED') {
        logEvent('warn', 'media', `Blocked artwork URL (${trackPayload.source || 'media'}): ${err.message}`)
      }
      resolvedArtUrl = null
    }
  }

  if (!buffer && (artist || track)) {
    const fallbackUrl = await lookupArtworkFallback(artist, track, fetchImpl)
    if (fallbackUrl) {
      try {
        const res = await safeFetch(fallbackUrl, {
          requireImage: true,
          fetchImpl,
        })
        if (res.ok && res.buffer.length > 0) {
          buffer = res.buffer
          contentType = res.contentType
          resolvedArtUrl = fallbackUrl
        }
      } catch {}
    }
  }

  if (!buffer) {
    return {
      colors: cachedColors || (currentMediaState.colors?.length === 3 ? currentMediaState.colors : []),
      resolvedArtUrl: cachedResolvedArtUrl || null,
      hasBufferedArt: false,
    }
  }

  const colors = cachedColors || await extractPaletteFromBuffer(buffer)
  const artworkEntry = {
    buffer,
    contentType,
    key: artKey,
    updatedAt: new Date().toISOString(),
  }
  currentArtwork = artworkEntry

  if (cacheKey) {
    cachePalette(cacheKey, {
      sourceUrl: imageUrl,
      resolvedArtUrl,
      colors,
    })
  }

  return {
    colors,
    resolvedArtUrl,
    hasBufferedArt: true,
  }
}

function pruneStaleWebhookState() {
  const webhook = providerStates.get('webhook')
  if (!webhook || !webhook.is_playing) return false
  const age = Date.now() - (webhook.receivedAtMs || 0)
  if (age > getStaleTimeoutMs()) {
    providerStates.set('webhook', {
      source: 'webhook',
      is_playing: false,
      updated_at: new Date().toISOString(),
    })
    providerMeta.set('webhook', {
      ...(providerMeta.get('webhook') || {}),
      lastUpdatedAt: new Date().toISOString(),
      error: null,
    })
    return true
  }
  return false
}

function selectWinningProviderState() {
  pruneStaleWebhookState()
  const activeMode = getActiveSourceMode()

  if (activeMode !== 'auto') {
    const pinned = providerStates.get(activeMode)
    if (pinned && pinned.is_playing) return pinned
    return { source: activeMode, is_playing: false }
  }

  const priority = getSourcePriority()
  for (const src of priority) {
    const state = providerStates.get(src)
    if (state && state.is_playing) {
      return state
    }
  }

  return { is_playing: false }
}

async function recomputeAndBroadcast(options = {}) {
  const mySeq = ++recomputeSeq
  const winner = selectWinningProviderState()
  if (!winner || !winner.is_playing) {
    if (currentMediaState.is_playing) {
      lastDispatchedTrackKey = null
      currentArtwork = null
      notifyMediaSubscribers({ is_playing: false, source: winner?.source || null })
    }
    return currentMediaState
  }

  const compositeTrackId =
    winner.track_id ||
    `${winner.source}:${(winner.artist_name || '').toLowerCase()}::${(winner.track_name || '').toLowerCase()}`
  const dispatchKey = `${winner.source}::${compositeTrackId}`
  const isNewDispatch = dispatchKey !== lastDispatchedTrackKey

  let colors = winner.colors || currentMediaState.colors || []
  let resolvedArtUrl = winner.album_art || null
  let artworkProxyUrl = currentMediaState.artwork_proxy_url || null

  if (isNewDispatch || !Array.isArray(colors) || colors.length !== 3) {
    const resolved = await resolveArtworkAndPalette(
      { ...winner, track_id: compositeTrackId },
      options,
    )
    // A newer state update (e.g. elapsed_time tick or pause) superseded this call
    if (mySeq !== recomputeSeq) {
      return currentMediaState
    }
    if (resolved.colors && resolved.colors.length === 3) {
      colors = resolved.colors
      lastDispatchedTrackKey = dispatchKey
      await dispatchColorsToTargets(colors, winner.target_override || null)
    } else {
      lastDispatchedTrackKey = dispatchKey
    }
    if (resolved.resolvedArtUrl) {
      resolvedArtUrl = resolved.resolvedArtUrl
    }
    if (resolved.hasBufferedArt) {
      activeVersion += 1
      artworkProxyUrl = `/api/media/artwork/current?v=${activeVersion}`
    } else if (!resolvedArtUrl) {
      artworkProxyUrl = null
    }
  }

  const publicUrl =
    resolvedArtUrl && resolvedArtUrl.startsWith('https://') && !winner._requiresProxy
      ? resolvedArtUrl
      : (artworkProxyUrl || resolvedArtUrl || null)

  const cachedAnalysis = getTrackAnalysis({
    isrc: winner.isrc,
    artist: winner.artist_name,
    title: winner.track_name,
  })
  const latencyOffsetMs = winner.player_id ? getPlayerLatencyOffset(winner.player_id) : 0

  const nextState = {
    is_playing: true,
    source: winner.source,
    source_label: SOURCE_LABELS[winner.source] || winner.source,
    player_id: winner.player_id || null,
    track_id: compositeTrackId,
    track_name: winner.track_name || 'Unknown Track',
    artist_name: winner.artist_name || 'Unknown Artist',
    album_name: winner.album_name || null,
    album_art: publicUrl,
    artwork_proxy_url: artworkProxyUrl,
    colors: Array.isArray(colors) ? colors : [],
    duration_ms: winner.duration_ms ?? null,
    elapsed_ms: winner.elapsed_ms ?? null,
    elapsed_updated_at_ms: winner.elapsed_ms != null ? Date.now() : null,
    isrc: winner.isrc || null,
    local_path: winner.local_path || null,
    next_track: winner.next_track || null,
    latency_offset_ms: latencyOffsetMs,
    analysis: cachedAnalysis || null,
    device_name: winner.device_name || null,
    updated_at: winner.updated_at || new Date().toISOString(),
  }

  providerStates.set(winner.source, {
    ...winner,
    colors: nextState.colors,
    album_art: nextState.album_art,
  })

  notifyMediaSubscribers(nextState)

  // Non-blocking background Track Intelligence resolution when not yet cached
  if (isNewDispatch && !cachedAnalysis) {
    const expectedKey = compositeTrackId
    resolveTrackIntelligence(
      {
        artist: nextState.artist_name,
        title: nextState.track_name,
        album: nextState.album_name,
        isrc: nextState.isrc,
        track_id: compositeTrackId,
        duration_ms: nextState.duration_ms,
        local_path: nextState.local_path,
        palette: nextState.colors,
      },
      { fetchImpl: options.fetchImpl || globalThis.fetch }
    )
      .then((resolved) => {
        if (resolved && currentMediaState.is_playing && currentMediaState.track_id === expectedKey) {
          notifyMediaSubscribers({ ...currentMediaState, analysis: resolved })
        }
      })
      .catch(() => {})
  }

  return nextState
}

export function refreshCurrentTrackAnalysis() {
  if (!currentMediaState || !currentMediaState.is_playing) {
    return currentMediaState
  }
  const analysis = getTrackAnalysis({
    isrc: currentMediaState.isrc,
    artist: currentMediaState.artist_name,
    title: currentMediaState.track_name,
  })
  const latencyOffsetMs = currentMediaState.player_id
    ? getPlayerLatencyOffset(currentMediaState.player_id)
    : (currentMediaState.latency_offset_ms || 0)
  notifyMediaSubscribers({
    ...currentMediaState,
    analysis: analysis || null,
    latency_offset_ms: latencyOffsetMs,
  })
  return currentMediaState
}

export async function reportProviderState(source, payload, options = {}) {
  const normalizedSource = String(source || '').toLowerCase()
  const nowIso = new Date().toISOString()

  providerMeta.set(normalizedSource, {
    ...(providerMeta.get(normalizedSource) || {}),
    lastCheckedAt: nowIso,
    error: options.error || null,
  })

  if (!payload || !payload.is_playing) {
    providerStates.set(normalizedSource, {
      source: normalizedSource,
      is_playing: false,
      updated_at: nowIso,
    })
    return recomputeAndBroadcast(options)
  }

  providerStates.set(normalizedSource, {
    source: normalizedSource,
    is_playing: true,
    player_id: payload.player_id || null,
    track_id: payload.track_id || null,
    track_name: payload.track_name || 'Unknown Track',
    artist_name: payload.artist_name || 'Unknown Artist',
    album_name: payload.album_name || null,
    album_art: payload.album_art || null,
    album_art_data: payload.album_art_data || null,
    duration_ms: payload.duration_ms ?? null,
    elapsed_ms: payload.elapsed_ms ?? null,
    isrc: payload.isrc || null,
    local_path: payload.local_path || null,
    next_track: payload.next_track || null,
    target_override: payload.target_override || null,
    device_name: payload.device_name || null,
    _requiresProxy: Boolean(options._requiresProxy),
    receivedAtMs: Date.now(),
    updated_at: nowIso,
  })

  return recomputeAndBroadcast(options)
}

export async function ingestWebhookNowPlaying(payload, options = {}) {
  if (pollerTimers.webhookStale) {
    clearTimeout(pollerTimers.webhookStale)
    pollerTimers.webhookStale = null
  }

  const isPlaying = Boolean(payload?.is_playing)
  if (!isPlaying) {
    return reportProviderState('webhook', { is_playing: false }, options)
  }

  const normalized = {
    is_playing: true,
    track_id: payload.track_id || null,
    track_name: payload.title || payload.track_name || 'Unknown Track',
    artist_name: payload.artist || payload.artist_name || 'Unknown Artist',
    album_name: payload.album || payload.album_name || null,
    album_art: payload.album_art_url || payload.album_art || null,
    album_art_data: payload.album_art_data || null,
    device_name: payload.device_name || payload.source || 'External Player',
  }

  const timeoutMs = getStaleTimeoutMs()
  pollerTimers.webhookStale = setTimeout(() => {
    recomputeAndBroadcast().catch(() => {})
  }, timeoutMs + 50)
  pollerTimers.webhookStale.unref?.()

  return reportProviderState('webhook', normalized, options)
}

export async function clearWebhookNowPlaying() {
  if (pollerTimers.webhookStale) {
    clearTimeout(pollerTimers.webhookStale)
    pollerTimers.webhookStale = null
  }
  return reportProviderState('webhook', { is_playing: false })
}

// ─── Phase 1: Last.fm Scrobble Poller ─────────────────────────────────────────

export async function pollLastfmOnce({ fetchImpl = globalThis.fetch } = {}) {
  const enabled = readSetting('media_lastfm_enabled') === '1'
  const username = (readSetting('media_lastfm_username') || '').trim()
  const apiKey = (readSetting('media_lastfm_api_key') || '').trim()
  const { devices, groups } = getMediaTargets()

  if (!enabled || !username || !apiKey || (devices.length === 0 && groups.length === 0)) {
    const hadPlaying = providerStates.get('lastfm')?.is_playing
    if (hadPlaying) {
      await reportProviderState('lastfm', { is_playing: false })
    }
    return { skipped: true }
  }

  try {
    const url =
      `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks` +
      `&user=${encodeURIComponent(username)}&api_key=${encodeURIComponent(apiKey)}&format=json&limit=1`
    const res = await safeFetch(url, { fetchImpl })
    if (!res.ok) {
      throw new Error(`Last.fm HTTP ${res.status}`)
    }
    const data = res.json()
    if (data?.error) {
      throw new Error(data.message || `Last.fm error ${data.error}`)
    }
    const tracks = data?.recenttracks?.track
    const first = Array.isArray(tracks) ? tracks[0] : tracks
    const isNowPlaying = first?.['@attr']?.nowplaying === 'true' || first?.['@attr']?.nowplaying === true

    if (!isNowPlaying) {
      await reportProviderState('lastfm', { is_playing: false }, { fetchImpl })
      return { ok: true, is_playing: false }
    }

    const images = Array.isArray(first.image) ? first.image : []
    const bestImg =
      images.find((i) => i.size === 'extralarge')?.['#text'] ||
      images.find((i) => i.size === 'large')?.['#text'] ||
      images[images.length - 1]?.['#text'] ||
      null

    const artist = first.artist?.['#text'] || first.artist?.name || 'Unknown Artist'
    const track = first.name || 'Unknown Track'
    const album = first.album?.['#text'] || null

    const state = await reportProviderState(
      'lastfm',
      {
        is_playing: true,
        track_id: first.mbid || `lastfm:${artist}::${track}`,
        track_name: track,
        artist_name: artist,
        album_name: album,
        album_art: isUsableImageUrl(bestImg) ? bestImg : null,
        device_name: 'Last.fm Scrobble',
      },
      { fetchImpl },
    )
    return { ok: true, state }
  } catch (err) {
    providerMeta.set('lastfm', { lastCheckedAt: new Date().toISOString(), error: err.message })
    return { ok: false, error: err.message }
  }
}

// ─── Phase 1: ListenBrainz Playing-Now Poller ─────────────────────────────────

export async function pollListenBrainzOnce({ fetchImpl = globalThis.fetch } = {}) {
  const enabled = readSetting('media_listenbrainz_enabled') === '1'
  const username = (readSetting('media_listenbrainz_username') || '').trim()
  const { devices, groups } = getMediaTargets()

  if (!enabled || !username || (devices.length === 0 && groups.length === 0)) {
    if (providerStates.get('listenbrainz')?.is_playing) {
      await reportProviderState('listenbrainz', { is_playing: false })
    }
    return { skipped: true }
  }

  try {
    const url = `https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}/playing-now`
    const res = await safeFetch(url, { fetchImpl })
    if (!res.ok) {
      throw new Error(`ListenBrainz HTTP ${res.status}`)
    }
    const data = res.json()
    const listen = data?.payload?.listens?.[0]
    const meta = listen?.track_metadata

    if (!listen?.playing_now && !meta) {
      await reportProviderState('listenbrainz', { is_playing: false }, { fetchImpl })
      return { ok: true, is_playing: false }
    }

    const track = meta?.track_name || 'Unknown Track'
    const artist = meta?.artist_name || 'Unknown Artist'
    const album = meta?.release_name || null
    const mbid = meta?.additional_info?.recording_mbid || meta?.mbid_mapping?.recording_mbid || null
    const caaId = meta?.mbid_mapping?.caa_id
    const caaRelease = meta?.mbid_mapping?.caa_release_mbid
    const caaArt = caaRelease ? `https://coverartarchive.org/release/${caaRelease}/front-500` : null

    const state = await reportProviderState(
      'listenbrainz',
      {
        is_playing: true,
        track_id: mbid || `lb:${artist}::${track}${caaId ? ':' + caaId : ''}`,
        track_name: track,
        artist_name: artist,
        album_name: album,
        album_art: caaArt,
        device_name: 'ListenBrainz',
      },
      { fetchImpl },
    )
    return { ok: true, state }
  } catch (err) {
    providerMeta.set('listenbrainz', { lastCheckedAt: new Date().toISOString(), error: err.message })
    return { ok: false, error: err.message }
  }
}

// ─── Phase 2: Home Assistant media_player Integration ─────────────────────────

export async function fetchHaMediaPlayers({ url, token, fetchImpl = globalThis.fetch } = {}) {
  const rawUrl = (url ?? readSetting('media_ha_url') ?? '').trim().replace(/\/+$/, '')
  const rawToken = (token ?? readSetting('media_ha_token') ?? '').trim()

  if (!rawUrl || !rawToken) {
    return {
      ok: false,
      entities: [],
      error: 'Home Assistant URL and Long-Lived Access Token are required.',
    }
  }

  const policyCheck = validateOutboundUrl(rawUrl, { allowPrivateHttps: true })
  if (!policyCheck.ok) {
    return {
      ok: false,
      entities: [],
      blockedBySecurityPolicy: true,
      error: policyCheck.reason,
    }
  }

  try {
    const res = await safeFetch(`${rawUrl}/api/states`, {
      headers: {
        Authorization: `Bearer ${rawToken}`,
        'Content-Type': 'application/json',
      },
      allowPrivateHttps: true,
      fetchImpl,
    })

    if (!res.ok) {
      return {
        ok: false,
        entities: [],
        error: `Home Assistant returned HTTP ${res.status} ${res.statusText}`.trim(),
      }
    }

    const states = res.json()
    if (!Array.isArray(states)) {
      return { ok: false, entities: [], error: 'Unexpected Home Assistant response shape.' }
    }

    const entities = states
      .filter((item) => typeof item?.entity_id === 'string' && item.entity_id.startsWith('media_player.'))
      .map((item) => ({
        entity_id: item.entity_id,
        state: item.state,
        friendly_name: item.attributes?.friendly_name || item.entity_id,
        media_title: item.attributes?.media_title || null,
        media_artist: item.attributes?.media_artist || item.attributes?.media_album_artist || null,
        media_album_name: item.attributes?.media_album_name || null,
        entity_picture: item.attributes?.entity_picture || null,
        app_name: item.attributes?.app_name || null,
      }))

    return {
      ok: true,
      origin: policyCheck.origin,
      usedHttpWhitelist: policyCheck.usedWhitelist,
      entities,
    }
  } catch (err) {
    return {
      ok: false,
      entities: [],
      blockedBySecurityPolicy: err?.code === 'URL_POLICY_BLOCKED',
      error: err.message,
    }
  }
}

export async function pollHomeAssistantMediaOnce({ fetchImpl = globalThis.fetch } = {}) {
  const enabled = readSetting('media_ha_enabled') === '1'
  const haUrl = (readSetting('media_ha_url') || '').trim().replace(/\/+$/, '')
  const haToken = (readSetting('media_ha_token') || '').trim()
  const { devices, groups } = getMediaTargets()

  if (!enabled || !haUrl || !haToken || (devices.length === 0 && groups.length === 0)) {
    if (providerStates.get('homeassistant')?.is_playing) {
      await reportProviderState('homeassistant', { is_playing: false })
    }
    return { skipped: true }
  }

  const configuredIds = (readSetting('media_ha_entities') || '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  const fetched = await fetchHaMediaPlayers({ url: haUrl, token: haToken, fetchImpl })
  if (!fetched.ok) {
    providerMeta.set('homeassistant', {
      lastCheckedAt: new Date().toISOString(),
      error: fetched.error,
    })
    return fetched
  }

  const candidates = configuredIds.length > 0
    ? fetched.entities.filter((e) => configuredIds.includes(e.entity_id))
    : fetched.entities

  const playing = candidates.find((e) => e.state === 'playing' && (e.media_title || e.media_artist))
  if (!playing) {
    await reportProviderState('homeassistant', { is_playing: false }, { fetchImpl })
    return { ok: true, is_playing: false }
  }

  let artUrl = null
  let requiresProxy = false
  if (playing.entity_picture) {
    try {
      const resolved = new URL(playing.entity_picture, `${haUrl}/`)
      artUrl = resolved.toString()
      requiresProxy = resolved.origin.toLowerCase() === fetched.origin.toLowerCase()
    } catch {}
  }

  const track = playing.media_title || 'Unknown Track'
  const artist = playing.media_artist || playing.app_name || playing.friendly_name

  const state = await reportProviderState(
    'homeassistant',
    {
      is_playing: true,
      track_id: `ha:${playing.entity_id}:${artist}::${track}`,
      track_name: track,
      artist_name: artist,
      album_name: playing.media_album_name || null,
      album_art: artUrl,
      device_name: playing.friendly_name,
    },
    {
      fetchImpl,
      allowPrivateHttps: true,
      trustedOrigin: fetched.origin,
      authHeaders: { Authorization: `Bearer ${haToken}` },
      _requiresProxy: requiresProxy,
    },
  )

  return { ok: true, state }
}

// ─── Poller Lifecycle & Status ────────────────────────────────────────────────

let mediaPollerGen = 0

function scheduleLastfmLoop(gen) {
  if (pollerTimers.lastfm) clearTimeout(pollerTimers.lastfm)
  const run = async () => {
    if (gen !== mediaPollerGen) return
    const res = await pollLastfmOnce()
    if (gen !== mediaPollerGen) return
    const nextMs = res?.state?.is_playing ? 6000 : 15000
    pollerTimers.lastfm = setTimeout(run, nextMs)
    pollerTimers.lastfm.unref?.()
  }
  run().catch(() => {})
}

function scheduleListenBrainzLoop(gen) {
  if (pollerTimers.listenbrainz) clearTimeout(pollerTimers.listenbrainz)
  const run = async () => {
    if (gen !== mediaPollerGen) return
    const res = await pollListenBrainzOnce()
    if (gen !== mediaPollerGen) return
    const nextMs = res?.state?.is_playing ? 6000 : 15000
    pollerTimers.listenbrainz = setTimeout(run, nextMs)
    pollerTimers.listenbrainz.unref?.()
  }
  run().catch(() => {})
}

function scheduleHaLoop(gen) {
  if (pollerTimers.homeassistant) clearTimeout(pollerTimers.homeassistant)
  const run = async () => {
    if (gen !== mediaPollerGen) return
    const res = await pollHomeAssistantMediaOnce()
    if (gen !== mediaPollerGen) return
    const nextMs = res?.state?.is_playing ? 5000 : 12000
    pollerTimers.homeassistant = setTimeout(run, nextMs)
    pollerTimers.homeassistant.unref?.()
  }
  run().catch(() => {})
}

export async function startMediaSync() {
  const gen = ++mediaPollerGen
  const { startSpotifyPoller } = await import('./spotifyService.js')
  if (gen !== mediaPollerGen) return
  startSpotifyPoller()
  startMusicAssistantClient()
  scheduleLastfmLoop(gen)
  scheduleListenBrainzLoop(gen)
  scheduleHaLoop(gen)
}

export async function stopMediaSync() {
  mediaPollerGen += 1
  for (const key of Object.keys(pollerTimers)) {
    if (pollerTimers[key]) {
      clearTimeout(pollerTimers[key])
      pollerTimers[key] = null
    }
  }
  stopMusicAssistantClient()
  try {
    const { stopSpotifyPoller } = await import('./spotifyService.js')
    stopSpotifyPoller()
  } catch {}
}

export async function syncMediaNow({ fetchImpl = globalThis.fetch } = {}) {
  const { pollSpotifyOnce } = await import('./spotifyService.js')
  await Promise.allSettled([
    pollSpotifyOnce({ fetchImpl }),
    pollMusicAssistantOnce({ fetchImpl }),
    pollLastfmOnce({ fetchImpl }),
    pollListenBrainzOnce({ fetchImpl }),
    pollHomeAssistantMediaOnce({ fetchImpl }),
  ])
  return recomputeAndBroadcast({ fetchImpl })
}

export function getMediaStatus() {
  pruneStaleWebhookState()
  const { devices, groups } = getMediaTargets()
  const hasSpotify = Boolean(readSetting('spotify_refresh_token'))
  const hasMa = readSetting('media_ma_enabled') === '1' && Boolean(readSetting('media_ma_url'))
  const hasLastfm = readSetting('media_lastfm_enabled') === '1' && Boolean(readSetting('media_lastfm_username')) && Boolean(readSetting('media_lastfm_api_key'))
  const hasListenBrainz = readSetting('media_listenbrainz_enabled') === '1' && Boolean(readSetting('media_listenbrainz_username'))
  const hasHa = readSetting('media_ha_enabled') === '1' && Boolean(readSetting('media_ha_url')) && Boolean(readSetting('media_ha_token'))
  const maStatus = getMusicAssistantConnectionStatus()

  const providers = {}
  for (const src of MEDIA_SOURCES) {
    const st = providerStates.get(src) || { is_playing: false }
    const meta = providerMeta.get(src) || {}
    let configured = false
    if (src === 'spotify') configured = hasSpotify
    if (src === 'musicassistant') configured = hasMa
    if (src === 'lastfm') configured = hasLastfm
    if (src === 'listenbrainz') configured = hasListenBrainz
    if (src === 'homeassistant') configured = hasHa
    if (src === 'webhook') configured = true

    providers[src] = {
      source: src,
      label: SOURCE_LABELS[src],
      configured,
      is_playing: Boolean(st.is_playing),
      track_name: st.track_name || null,
      artist_name: st.artist_name || null,
      lastCheckedAt: src === 'musicassistant' ? (maStatus.lastEventAt || meta.lastCheckedAt || null) : (meta.lastCheckedAt || null),
      error: src === 'musicassistant' ? (maStatus.error || meta.error || null) : (meta.error || null),
      ...(src === 'musicassistant' ? { connected: maStatus.connected, authenticated: maStatus.authenticated } : {}),
    }
  }

  return {
    state: currentMediaState,
    activeMode: getActiveSourceMode(),
    priority: getSourcePriority(),
    staleTimeoutSec: Math.round(getStaleTimeoutMs() / 1000),
    targetCounts: { devices: devices.length, groups: groups.length },
    security: getSecurityPolicyStatus(),
    providers,
  }
}

export function resetMediaStateForTests() {
  providerStates.clear()
  providerMeta.clear()
  paletteCache.clear()
  currentMediaState = { is_playing: false }
  currentArtwork = null
  lastDispatchedTrackKey = null
  activeVersion = 0
}
