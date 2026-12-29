import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { systemRoutes } from '../src/routes/system.js'
import { getLatestWledRelease, clearWledReleaseCache } from '../src/services/systemService.js'
import { sendDdpRgbBuffer, DDP_HEADER_BYTES, DDP_LEDS_PER_PACKET } from '../src/services/ddpService.js'
import { fetchDeviceState } from '../src/services/deviceService.js'
import { getDb } from '../src/db/database.js'

test('Performance quick wins: WLED release TTL cache, DDP buffer sender, and /json polling', async (t) => {
  getDb()

  await t.test('getLatestWledRelease caches results until force=true', async () => {
    clearWledReleaseCache()
    let calls = 0
    const mockFetch = async () => {
      calls += 1
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            tag_name: calls === 1 ? 'v0.15.0' : 'v0.15.1',
            name: `WLED 0.15.${calls - 1}`,
            published_at: '2026-01-01T00:00:00Z',
            body: 'Notes',
            html_url: 'https://github.com/wled/WLED/releases/latest',
          }
        },
      }
    }

    const first = await getLatestWledRelease({ fetchImpl: mockFetch })
    assert.equal(first.ok, true)
    assert.equal(first.cached, false)
    assert.equal(first.version, '0.15.0')
    assert.equal(calls, 1)

    const second = await getLatestWledRelease({ fetchImpl: mockFetch })
    assert.equal(second.ok, true)
    assert.equal(second.cached, true)
    assert.equal(second.version, '0.15.0')
    assert.equal(calls, 1, 'second call should hit in-memory TTL cache')

    const forced = await getLatestWledRelease({ force: true, fetchImpl: mockFetch })
    assert.equal(forced.ok, true)
    assert.equal(forced.cached, false)
    assert.equal(forced.version, '0.15.1')
    assert.equal(calls, 2, 'force=true should bypass TTL cache')
  })

  await t.test('GET /api/system/wled-latest serves cached release payload', async () => {
    const fastify = Fastify()
    await fastify.register(systemRoutes, { prefix: '/api' })
    await fastify.ready()
    try {
      const res = await fastify.inject({ method: 'GET', url: '/api/system/wled-latest' })
      assert.equal(res.statusCode, 200)
      const data = JSON.parse(res.body)
      assert.equal(data.ok, true)
      assert.equal(data.cached, true)
      assert.equal(data.version, '0.15.1')
    } finally {
      await fastify.close()
      clearWledReleaseCache()
    }
  })

  await t.test('sendDdpRgbBuffer handles single-packet reuse and multi-packet frames safely', () => {
    const singleLeds = 30
    const singleRgb = new Uint8Array(singleLeds * 3)
    singleRgb.fill(128)
    const packetBuf = Buffer.allocUnsafe(DDP_HEADER_BYTES + singleLeds * 3)
    assert.doesNotThrow(() => {
      sendDdpRgbBuffer('127.0.0.1', singleRgb, singleLeds, { ledOffset: 0, packetBuf })
    })

    const multiLeds = DDP_LEDS_PER_PACKET + 25
    const multiRgb = new Uint8Array(multiLeds * 3)
    multiRgb.fill(64)
    assert.doesNotThrow(() => {
      sendDdpRgbBuffer('127.0.0.1', multiRgb, multiLeds, { ledOffset: 10, packetBuf })
    })
  })

  await t.test('fetchDeviceState prefers consolidated /json and falls back on 404', async () => {
    const seenUrlsSingle = []
    const singleOkFetch = async (url) => {
      seenUrlsSingle.push(url)
      return {
        ok: true,
        status: 200,
        async json() {
          return { state: { on: true, bri: 200 }, info: { ver: '0.15.0', leds: { count: 60 } } }
        },
      }
    }
    const r1 = await fetchDeviceState({ ip_address: '10.0.0.50' }, singleOkFetch)
    assert.equal(r1.ok, true)
    assert.equal(r1.state.bri, 200)
    assert.equal(r1.info.ver, '0.15.0')
    assert.deepEqual(seenUrlsSingle, ['http://10.0.0.50/json'])

    const seenUrlsFallback = []
    const fallbackFetch = async (url) => {
      seenUrlsFallback.push(url)
      if (url.endsWith('/json')) {
        return { ok: false, status: 404, async json() { return {} } }
      }
      if (url.endsWith('/json/state')) {
        return { ok: true, status: 200, async json() { return { on: false, bri: 0 } } }
      }
      return { ok: true, status: 200, async json() { return { ver: '0.13.3' } } }
    }
    const r2 = await fetchDeviceState({ ip_address: '10.0.0.51' }, fallbackFetch)
    assert.equal(r2.ok, true)
    assert.equal(r2.state.on, false)
    assert.equal(r2.info.ver, '0.13.3')
    assert.ok(seenUrlsFallback.includes('http://10.0.0.51/json'))
    assert.ok(seenUrlsFallback.includes('http://10.0.0.51/json/state'))
    assert.ok(seenUrlsFallback.includes('http://10.0.0.51/json/info'))
  })
})
