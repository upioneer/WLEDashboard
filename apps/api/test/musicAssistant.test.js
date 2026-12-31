import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
import Fastify from 'fastify'
import { WebSocketServer } from 'ws'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wled-ma-test-'))
process.env.DATA_DIR = tmpDir

const { getDb, closeDb } = await import('../src/db/database.js')
const { mediaRoutes } = await import('../src/routes/media.js')
const {
  extractMaPlayersAndQueues,
  testMusicAssistantConnection,
  startMusicAssistantClient,
  stopMusicAssistantClient,
  getMusicAssistantConnectionStatus,
} = await import('../src/services/musicAssistantService.js')
const { getCurrentMediaState, stopMediaSync } = await import('../src/services/mediaSyncService.js')

function setSetting(key, value) {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, String(value), String(value))
}

function waitFor(predicate, timeoutMs = 4000, intervalMs = 40) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = () => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error('Timed out waiting for condition'))
        return
      }
      setTimeout(tick, intervalMs)
    }
    tick()
  })
}

test('Music Assistant Phase 1: security, discovery, live WebSocket, and latency offset', async (t) => {
  getDb()

  const fastify = Fastify({ logger: false })
  await fastify.register(mediaRoutes, { prefix: '/api' })
  await fastify.ready()

  t.after(async () => {
    stopMusicAssistantClient()
    await stopMediaSync()
    await fastify.close()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('blocks unwhitelisted HTTP and cloud metadata URLs', async () => {
    const blockedHttp = await testMusicAssistantConnection({ url: 'http://192.168.1.99:8095' })
    assert.equal(blockedHttp.ok, false)
    assert.equal(blockedHttp.blockedBySecurityPolicy, true)

    const blockedMeta = await testMusicAssistantConnection({ url: 'http://169.254.169.254:8095' })
    assert.equal(blockedMeta.ok, false)
    assert.equal(blockedMeta.blockedBySecurityPolicy, true)
  })

  await t.test('extractMaPlayersAndQueues normalizes elapsed_time, isrc, next_track, and imageproxy URL', () => {
    const players = [
      { player_id: 'living_room', display_name: 'Living Room', state: 'playing', available: true, active_source: 'living_room' },
    ]
    const queues = [
      {
        queue_id: 'living_room',
        state: 'playing',
        elapsed_time: 42.5,
        current_item: {
          queue_item_id: 'qi-1',
          media_item: {
            name: 'Strobe',
            artists: [{ name: 'deadmau5' }],
            album: { name: 'For Lack of a Better Name' },
            duration: 634,
            external_ids: [['isrc', 'usum70912345']],
            provider_mappings: [{ provider_domain: 'filesystem_local', item_id: '/music/deadmau5 - Strobe.flac' }],
            metadata: { images: [{ path: '/covers/strobe.jpg', provider: 'filesystem_local', remotely_accessible: false }] },
          },
        },
        next_item: {
          media_item: {
            name: 'Ghosts n Stuff',
            artists: [{ name: 'deadmau5' }],
            duration: 328,
          },
        },
      },
    ]

    const result = extractMaPlayersAndQueues(players, queues, 'http://127.0.0.1:8095')
    assert.equal(result.players.length, 1)
    const p = result.players[0]
    assert.equal(p.player_id, 'living_room')
    assert.equal(p.is_playing, true)
    assert.equal(p.elapsed_ms, 42500)
    assert.equal(p.current_track.track_name, 'Strobe')
    assert.equal(p.current_track.artist_name, 'deadmau5')
    assert.equal(p.current_track.duration_ms, 634000)
    assert.equal(p.current_track.isrc, 'USUM70912345')
    assert.equal(p.current_track.local_path, '/music/deadmau5 - Strobe.flac')
    assert.ok(p.current_track.album_art.startsWith('http://127.0.0.1:8095/imageproxy?path='))
    assert.equal(p.next_track.track_name, 'Ghosts n Stuff')
  })

  await t.test('connects to mock Music Assistant HTTP + WebSocket server and pushes live state', async () => {
    let authedToken = null

    const server = http.createServer((req, res) => {
      if (req.url === '/api' && req.method === 'POST') {
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}')
          res.setHeader('Content-Type', 'application/json')
          if (parsed.command === 'players/all') {
            res.end(JSON.stringify([{ player_id: 'office_spk', display_name: 'Office Speaker', state: 'playing', available: true }]))
            return
          }
          if (parsed.command === 'player_queues/all') {
            res.end(JSON.stringify([{
              queue_id: 'office_spk',
              state: 'playing',
              elapsed_time: 12.3,
              current_item: {
                media_item: {
                  name: 'Midnight City',
                  artists: [{ name: 'M83' }],
                  duration: 243,
                  external_ids: [['isrc', 'FRZ041100460']],
                },
              },
            }]))
            return
          }
          res.end(JSON.stringify({ server_id: 'mock-ma', schema_version: 28 }))
        })
        return
      }
      res.statusCode = 404
      res.end()
    })

    const wss = new WebSocketServer({ server, path: '/ws' })
    wss.on('connection', (ws) => {
      ws.send(JSON.stringify({ server_id: 'mock-ma', schema_version: 28 }))
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString())
        if (msg.command === 'auth') {
          authedToken = msg.args?.token || null
          ws.send(JSON.stringify({ message_id: msg.message_id, result: { user: 'tester' } }))
        } else if (msg.command === 'players/all') {
          ws.send(JSON.stringify({
            message_id: msg.message_id,
            result: [{ player_id: 'office_spk', display_name: 'Office Speaker', state: 'playing', available: true }],
          }))
        } else if (msg.command === 'player_queues/all') {
          ws.send(JSON.stringify({
            message_id: msg.message_id,
            result: [{
              queue_id: 'office_spk',
              state: 'playing',
              elapsed_time: 15.0,
              current_item: {
                media_item: {
                  name: 'Midnight City',
                  artists: [{ name: 'M83' }],
                  duration: 243,
                  external_ids: [['isrc', 'FRZ041100460']],
                },
              },
              next_item: {
                media_item: {
                  name: 'Intro',
                  artists: [{ name: 'M83' }],
                  duration: 322,
                },
              },
            }],
          }))
          // Emit a real-time queue_time_updated tick shortly after bootstrap
          setTimeout(() => {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({
                event: 'queue_time_updated',
                object_id: 'office_spk',
                data: 21.5,
              }))
            }
          }, 80)
        }
      })
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const baseUrl = `http://127.0.0.1:${port}`

    try {
      setSetting('advanced_mode', 'true')
      setSetting('media_http_whitelist', baseUrl)
      setSetting('media_ma_enabled', '1')
      setSetting('media_ma_url', baseUrl)
      setSetting('media_ma_token', 'secret-ma-token')

      const testRes = await fastify.inject({
        method: 'POST',
        url: '/api/media/ma/test',
        payload: { url: baseUrl, token: 'secret-ma-token' },
      })
      assert.equal(testRes.statusCode, 200)
      const testBody = JSON.parse(testRes.body)
      assert.equal(testBody.ok, true)
      assert.equal(testBody.players.length, 1)
      assert.equal(testBody.players[0].player_id, 'office_spk')

      startMusicAssistantClient()
      await waitFor(() => {
        const st = getCurrentMediaState()
        return st.is_playing && st.source === 'musicassistant' && st.elapsed_ms >= 21000
      })

      assert.equal(authedToken, 'secret-ma-token')
      const status = getMusicAssistantConnectionStatus()
      assert.equal(status.connected, true)
      assert.equal(status.authenticated, true)

      const media = getCurrentMediaState()
      assert.equal(media.track_name, 'Midnight City')
      assert.equal(media.artist_name, 'M83')
      assert.equal(media.isrc, 'FRZ041100460')
      assert.equal(media.next_track?.track_name, 'Intro')

      // Test latency set + nudge endpoint
      const setLat = await fastify.inject({
        method: 'PATCH',
        url: '/api/media/latency',
        payload: { player_id: 'office_spk', offset_ms: 120 },
      })
      assert.equal(setLat.statusCode, 200)
      assert.equal(JSON.parse(setLat.body).offset_ms, 120)

      const nudgeLat = await fastify.inject({
        method: 'PATCH',
        url: '/api/media/latency',
        payload: { player_id: 'office_spk', delta_ms: -25 },
      })
      assert.equal(nudgeLat.statusCode, 200)
      assert.equal(JSON.parse(nudgeLat.body).offset_ms, 95)
      assert.equal(getCurrentMediaState().latency_offset_ms, 95)
    } finally {
      stopMusicAssistantClient()
      wss.close()
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
