import { getDb } from '../db/database.js'
import {
  reportProviderState,
  subscribeToMedia,
  getCurrentMediaState,
  getMediaTargets,
} from './mediaSyncService.js'

let pollerTimeout = null
let pollerGen = 0
let accessToken = null
let tokenExpiresAt = 0

export function subscribeToSpotify(fn) {
  return subscribeToMedia(fn)
}

export function getCurrentSpotifyState() {
  return getCurrentMediaState()
}

function getSetting(key) {
  const db = getDb()
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
  return row ? row.value : null
}

function setSetting(key, value) {
  const db = getDb()
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, value, value)
}

function deleteSetting(key) {
  const db = getDb()
  db.prepare('DELETE FROM settings WHERE key = ?').run(key)
}

export function getSpotifyAuthUrl(originOrRedirectUri, state) {
  const clientId = process.env.SPOTIFY_CLIENT_ID || getSetting('spotify_client_id')
  if (!clientId) return null

  const redirectUri = originOrRedirectUri.includes('/api/spotify/callback')
    ? originOrRedirectUri
    : originOrRedirectUri.replace(/\/+$/, '') + '/api/spotify/callback'

  const scopes = 'user-read-currently-playing'

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: scopes,
    ...(state ? { state } : {}),
  })

  return `https://accounts.spotify.com/authorize?${params.toString()}`
}

export async function handleSpotifyCallback(code, originOrRedirectUri) {
  const clientId = process.env.SPOTIFY_CLIENT_ID || getSetting('spotify_client_id')
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET || getSetting('spotify_client_secret')
  const redirectUri = originOrRedirectUri.includes('/api/spotify/callback')
    ? originOrRedirectUri
    : originOrRedirectUri.replace(/\/+$/, '') + '/api/spotify/callback'

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10000),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error('Failed to fetch Spotify token: ' + err)
  }

  const data = await res.json()
  setSetting('spotify_refresh_token', data.refresh_token)

  accessToken = data.access_token
  tokenExpiresAt = Date.now() + (data.expires_in * 1000)

  startSpotifyPoller()
}

export function stopSpotifyPoller() {
  pollerGen += 1
  if (pollerTimeout) {
    clearTimeout(pollerTimeout)
    pollerTimeout = null
  }
}

export function disconnectSpotify() {
  deleteSetting('spotify_refresh_token')
  accessToken = null
  tokenExpiresAt = 0
  stopSpotifyPoller()
  reportProviderState('spotify', { is_playing: false }).catch(() => {})
}

export function getSpotifyStatus() {
  return {
    connected: !!getSetting('spotify_refresh_token'),
  }
}

async function refreshAccessToken(fetchImpl = globalThis.fetch) {
  const refreshToken = getSetting('spotify_refresh_token')
  if (!refreshToken) throw new Error('No refresh token')

  const clientId = process.env.SPOTIFY_CLIENT_ID || getSetting('spotify_client_id')
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET || getSetting('spotify_client_secret')

  const res = await fetchImpl('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(10000),
  })

  if (!res.ok) {
    throw new Error('Failed to refresh token')
  }

  const data = await res.json()
  accessToken = data.access_token
  tokenExpiresAt = Date.now() + (data.expires_in * 1000)
}

export async function pollSpotifyOnce({ fetchImpl = globalThis.fetch } = {}) {
  const { devices, groups } = getMediaTargets()
  const refreshToken = getSetting('spotify_refresh_token')

  if (!refreshToken || (devices.length === 0 && groups.length === 0)) {
    await reportProviderState('spotify', { is_playing: false }, { fetchImpl })
    return { nextPollMs: 10000, skipped: true }
  }

  try {
    if (!accessToken || Date.now() >= tokenExpiresAt - 60000) {
      await refreshAccessToken(fetchImpl)
    }

    const res = await fetchImpl('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: 'Bearer ' + accessToken },
      signal: AbortSignal.timeout(10000),
    })

    if (res.status === 429) {
      const retryAfter = parseInt(res.headers.get('Retry-After') || '5', 10)
      console.warn(`[spotify] Rate limited. Backing off for ${retryAfter} seconds.`)
      return { nextPollMs: retryAfter * 1000 }
    }

    if (res.status === 204 || res.status >= 400) {
      await reportProviderState('spotify', { is_playing: false }, { fetchImpl })
      return { nextPollMs: 10000 }
    }

    const data = await res.json()
    if (data && data.item && data.is_playing) {
      const images = data.item.album?.images || []
      const imageUrl = images.length > 1 ? images[1].url : (images[0]?.url || null)
      const highResImageUrl = images.length > 0 ? images[0].url : imageUrl

      await reportProviderState(
        'spotify',
        {
          is_playing: true,
          player_id: data.device?.id || 'spotify',
          track_id: data.item.id,
          track_name: data.item.name,
          artist_name: data.item.artists?.[0]?.name || 'Unknown Artist',
          album_name: data.item.album?.name || null,
          duration_ms: data.item.duration_ms ?? null,
          elapsed_ms: data.progress_ms ?? null,
          isrc: data.item.external_ids?.isrc || null,
          album_art: highResImageUrl || imageUrl,
          device_name: data.device?.name || 'Spotify',
        },
        { fetchImpl },
      )
    } else {
      await reportProviderState('spotify', { is_playing: false }, { fetchImpl })
    }

    return { nextPollMs: (data && data.is_playing) ? 5000 : 15000 }
  } catch (err) {
    console.error('[spotify] Poller error:', err.message)
    await reportProviderState('spotify', { is_playing: false }, { fetchImpl, error: err.message })
    return { nextPollMs: 10000, error: err.message }
  }
}

export async function startSpotifyPoller() {
  stopSpotifyPoller()
  const gen = pollerGen
  const result = await pollSpotifyOnce()
  if (gen !== pollerGen) return
  const delay = result?.nextPollMs || 10000
  pollerTimeout = setTimeout(() => {
    if (gen === pollerGen) startSpotifyPoller()
  }, delay)
  pollerTimeout.unref?.()
}
