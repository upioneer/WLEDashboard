import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import zlib from 'node:zlib'

function makeTempDir(prefix) {
  try {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  } catch {
    const fallbackBase = path.join(process.cwd(), '.test-tmp')
    fs.mkdirSync(fallbackBase, { recursive: true })
    return fs.mkdtempSync(path.join(fallbackBase, `${prefix}-`))
  }
}

function makeSolidPngBuffer(r = 255, g = 90, b = 30) {
  const width = 4
  const height = 4
  const rows = []
  for (let y = 0; y < height; y++) {
    rows.push(0) // filter type 0
    for (let x = 0; x < width; x++) {
      rows.push(r, g, b)
    }
  }
  const idat = zlib.deflateSync(Buffer.from(rows))

  const crcTable = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const t = Buffer.from(type, 'ascii')
    const body = Buffer.concat([t, data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body), 0)
    return Buffer.concat([len, body, crc])
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const PNG_BYTES = makeSolidPngBuffer()

const tmpDir = makeTempDir('wled-media-test-')
process.env.DATA_DIR = tmpDir

const { getDb } = await import('../src/db/database.js')
const { mediaRoutes } = await import('../src/routes/media.js')
const { settingsRoutes } = await import('../src/routes/settings.js')
const { deviceRoutes } = await import('../src/routes/devices.js')
const { groupRoutes } = await import('../src/routes/groups.js')
const { deleteDevice } = await import('../src/services/deviceService.js')
const {
  ingestWebhookNowPlaying,
  clearWebhookNowPlaying,
  pollLastfmOnce,
  pollListenBrainzOnce,
  pollHomeAssistantMediaOnce,
  fetchHaMediaPlayers,
  reportProviderState,
  getCurrentMediaState,
  getMediaStatus,
  stopMediaSync,
  resetMediaStateForTests,
} = await import('../src/services/mediaSyncService.js')
const Fastify = (await import('fastify')).default

test('Multi-platform Media Sync Engine & Security Enforcement', async (t) => {
  const db = getDb()
  const fastify = Fastify({ logger: false })
  await fastify.register(mediaRoutes)
  await fastify.register(settingsRoutes)
  await fastify.register(deviceRoutes)
  await fastify.register(groupRoutes)

  // Seed Demo Mode active so dispatch doesn't attempt hardware LAN calls
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '1')").run()

  t.after(async () => {
    await stopMediaSync()
    resetMediaStateForTests()
    await fastify.close()
    try { getDb().close() } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('supports backward-compatible media_sync_enabled alias on devices & groups', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '0')").run()
    const dRes = await fastify.inject({
      method: 'POST',
      url: '/devices',
      payload: { name: 'Media Lamp', ip_address: '127.0.0.1', media_sync_enabled: true },
    })
    assert.equal(dRes.statusCode, 201)
    const dev = JSON.parse(dRes.body)
    assert.equal(dev.spotify_sync_enabled, 1)

    const gRes = await fastify.inject({
      method: 'POST',
      url: '/groups',
      payload: { name: 'Media Group', media_sync_enabled: 1 },
    })
    assert.equal(gRes.statusCode, 201)
    assert.equal(JSON.parse(gRes.body).spotify_sync_enabled, 1)

    deleteDevice(dev.id)
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '1')").run()
  })

  await t.test('POST /media/now-playing requires valid API token and ingests webhook updates', async () => {
    const sRes = await fastify.inject({ method: 'GET', url: '/settings' })
    const apiToken = JSON.parse(sRes.body).api_token
    assert.ok(apiToken.startsWith('wled_'))

    const noAuth = await fastify.inject({
      method: 'POST',
      url: '/media/now-playing',
      payload: { is_playing: true, title: 'Track A', artist: 'Artist A' },
    })
    assert.equal(noAuth.statusCode, 401)

    const badAuth = await fastify.inject({
      method: 'POST',
      url: '/media/now-playing',
      headers: { Authorization: 'Bearer wrong_token' },
      payload: { is_playing: true, title: 'Track A', artist: 'Artist A' },
    })
    assert.equal(badAuth.statusCode, 401)

    const dataUri = `data:image/png;base64,${PNG_BYTES.toString('base64')}`
    const okRes = await fastify.inject({
      method: 'POST',
      url: '/media/now-playing',
      headers: { Authorization: `Bearer ${apiToken}` },
      payload: {
        is_playing: true,
        title: 'Midnight City',
        artist: 'M83',
        album_art_data: dataUri,
        source: 'Apple Music Web',
      },
    })
    assert.equal(okRes.statusCode, 200)
    const body = JSON.parse(okRes.body)
    assert.equal(body.ok, true)
    assert.equal(body.state.source, 'webhook')
    assert.equal(body.state.track_name, 'Midnight City')
    assert.equal(body.state.colors.length, 3)

    const artRes = await fastify.inject({ method: 'GET', url: '/media/artwork/current' })
    assert.equal(artRes.statusCode, 200)
    assert.equal(artRes.headers['content-type'], 'image/png')

    await clearWebhookNowPlaying()
    resetMediaStateForTests()
  })

  await t.test('Last.fm & ListenBrainz poll over HTTPS and fall back to iTunes artwork search when missing art', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_lastfm_enabled', '1')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_lastfm_username', 'tester')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_lastfm_api_key', 'fake-lfm-key')").run()

    const mockFetch = async (url) => {
      if (url.includes('ws.audioscrobbler.com')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
            recenttracks: {
              track: [{
                name: 'Veridis Quo',
                artist: { '#text': 'Daft Punk' },
                album: { '#text': 'Discovery' },
                '@attr': { nowplaying: 'true' },
                image: [{ size: 'extralarge', '#text': 'https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png' }],
              }],
            },
          })).buffer,
        }
      }
      if (url.includes('itunes.apple.com')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
            results: [{ artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg' }],
          })).buffer,
        }
      }
      if (url.includes('mzstatic.com')) {
        assert.ok(url.includes('600x600bb.jpg'))
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'image/png' }),
          arrayBuffer: async () => PNG_BYTES.buffer.slice(PNG_BYTES.byteOffset, PNG_BYTES.byteOffset + PNG_BYTES.byteLength),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const lfmRes = await pollLastfmOnce({ fetchImpl: mockFetch })
    assert.equal(lfmRes.ok, true)
    assert.equal(getCurrentMediaState().source, 'lastfm')
    assert.equal(getCurrentMediaState().track_name, 'Veridis Quo')
    assert.equal(getCurrentMediaState().colors.length, 3)

    // ListenBrainz test
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_listenbrainz_enabled', '1')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_listenbrainz_username', 'lbuser')").run()

    const lbFetch = async (url) => {
      if (url.includes('api.listenbrainz.org')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
            payload: {
              playing_now: true,
              listens: [{
                playing_now: true,
                track_metadata: {
                  track_name: 'Digital Love',
                  artist_name: 'Daft Punk',
                  release_name: 'Discovery',
                },
              }],
            },
          })).buffer,
        }
      }
      return mockFetch(url)
    }

    const lbRes = await pollListenBrainzOnce({ fetchImpl: lbFetch })
    assert.equal(lbRes.ok, true)
    assert.equal(getMediaStatus().providers.listenbrainz.track_name, 'Digital Love')
    resetMediaStateForTests()
  })

  await t.test('Home Assistant media_player enforces HTTPS-only unless Advanced Mode + HTTP whitelist enabled', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'false')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_http_whitelist', 'http://homeassistant.local:8123')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_ha_enabled', '1')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_ha_url', 'http://homeassistant.local:8123')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_ha_token', 'ha-secret-token')").run()

    const mockHaFetch = async (url, init) => {
      if (url.endsWith('/api/states')) {
        assert.equal(init.headers.Authorization, 'Bearer ha-secret-token')
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify([
            {
              entity_id: 'light.ignore_me',
              state: 'on',
              attributes: {},
            },
            {
              entity_id: 'media_player.living_room_apple_tv',
              state: 'playing',
              attributes: {
                friendly_name: 'Living Room Apple TV',
                media_title: 'Harder Better Faster Stronger',
                media_artist: 'Daft Punk',
                entity_picture: '/api/media_player_proxy/media_player.living_room_apple_tv?token=abc',
              },
            },
          ])).buffer,
        }
      }
      if (url.includes('/api/media_player_proxy/')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'image/png' }),
          arrayBuffer: async () => PNG_BYTES.buffer.slice(PNG_BYTES.byteOffset, PNG_BYTES.byteOffset + PNG_BYTES.byteLength),
        }
      }
      throw new Error(`Unexpected HA URL: ${url}`)
    }

    // Blocked when Advanced Mode is off
    const blockedRes = await fetchHaMediaPlayers({ fetchImpl: mockHaFetch })
    assert.equal(blockedRes.ok, false)
    assert.equal(blockedRes.blockedBySecurityPolicy, true)

    // Enable Advanced Mode -> whitelisted HTTP succeeds
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'true')").run()
    const okRes = await pollHomeAssistantMediaOnce({ fetchImpl: mockHaFetch })
    assert.equal(okRes.ok, true)
    assert.equal(getCurrentMediaState().source, 'homeassistant')
    assert.equal(getCurrentMediaState().source_label, 'Home Assistant')
    assert.equal(getCurrentMediaState().track_name, 'Harder Better Faster Stronger')
    assert.match(getCurrentMediaState().artwork_proxy_url, /^\/api\/media\/artwork\/current\?v=\d+/)

    // Source priority check: Webhook overrides Home Assistant when both are playing
    const dataUri = `data:image/png;base64,${PNG_BYTES.toString('base64')}`
    await ingestWebhookNowPlaying({
      is_playing: true,
      title: 'Webhook Winner',
      artist: 'Priority Artist',
      album_art_data: dataUri,
    }, { fetchImpl: mockHaFetch })
    assert.equal(getCurrentMediaState().source, 'webhook')
    assert.equal(getCurrentMediaState().track_name, 'Webhook Winner')

    // Never leaks HA token in status
    const statusJson = JSON.stringify(getMediaStatus())
    assert.equal(statusJson.includes('ha-secret-token'), false)

    await clearWebhookNowPlaying()
    await reportProviderState('homeassistant', { is_playing: false })
    resetMediaStateForTests()
  })
})
