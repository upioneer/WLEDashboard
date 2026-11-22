import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import dgram from 'node:dgram'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

function makeTempDir(prefix) {
  try {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  } catch {
    const fallbackBase = path.join(process.cwd(), '.test-tmp')
    fs.mkdirSync(fallbackBase, { recursive: true })
    return fs.mkdtempSync(path.join(fallbackBase, `${prefix}-`))
  }
}

process.env.DATA_DIR = makeTempDir('wled-arbiter-timeline-test-')

const { getDb } = await import('../src/db/database.js')
const { createDevice, deleteDevice, sendDeviceCommand } = await import('../src/services/deviceService.js')
const { createStrip } = await import('../src/services/stripService.js')
const { playStrip, stopStrip, isStripPlaying } = await import('../src/services/stripPlayer.js')
const { stopTimeline, getTimelineStatus } = await import('../src/services/timelinePlayer.js')
const { isSameUtcMinute, shouldTriggerSchedule, applyMinutesOffset } = await import('../src/services/automationService.js')
const { studioRoutes } = await import('../src/routes/studio.js')
const { automationRoutes } = await import('../src/routes/automation.js')
const Fastify = (await import('fastify')).default

function installFetchMock(t) {
  const posts = []
  let state = { on: true, bri: 200, live: false, seg: [{ id: 0, fx: 0, pal: 0, col: [[255, 255, 255]] }] }
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const raw = typeof url === 'string' ? url : url?.url
    const u = new URL(raw)
    const method = String(opts.method ?? 'GET').toUpperCase()
    if (method === 'POST' || method === 'PUT') {
      const parsed = JSON.parse(opts.body || '{}')
      posts.push(parsed)
      state = { ...state, ...parsed }
      return { ok: true, status: 200, json: async () => state }
    }
    if (u.pathname === '/json/effects') {
      return { ok: true, status: 200, json: async () => ['Solid', 'Blink', 'Breathe', 'Wipe', 'Rainbow'] }
    }
    if (u.pathname === '/json/info') {
      return { ok: true, status: 200, json: async () => ({ name: 'Mock', ver: '0.15.0', leds: { count: 30 } }) }
    }
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(state)) }
  })
  return { posts }
}

function startDdpCapture(ip) {
  const packets = []
  const sock = dgram.createSocket('udp4')
  return new Promise((resolve, reject) => {
    sock.on('error', reject)
    sock.on('message', (msg) => packets.push(Buffer.from(msg)))
    sock.bind(4048, ip, () => resolve({
      packets,
      close: () => new Promise((r) => sock.close(r)),
    }))
  })
}

function startMockWled() {
  const received = []
  let state = { on: true, bri: 200, live: false, seg: [{ id: 0, fx: 0, pal: 0, col: [[255, 255, 255]] }] }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      if (req.url === '/json/state' && req.method === 'POST') {
        const parsed = JSON.parse(body || '{}')
        received.push(parsed)
        state = { ...state, ...parsed }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(state))
        return
      }
      if (req.url === '/json/effects') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(['Solid', 'Blink', 'Breathe', 'Wipe', 'Rainbow']))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ state, info: { ver: '0.15.0', leds: { count: 30 } } }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        host: `127.0.0.1:${port}`,
        received,
        close: () => new Promise((r) => server.close(r)),
      })
    })
  })
}

test('Command Arbiter, Timeline Playback, and Automation Fixes', async (t) => {
  getDb()
  const fastify = Fastify({ logger: false })
  await fastify.register(studioRoutes)
  await fastify.register(automationRoutes)

  await t.test('Manual device command preempts active Virtual Strip with lor:1 and skips stale restore', async (sub) => {
    const { posts } = installFetchMock(sub)
    const udp = await startDdpCapture('127.0.0.81')
    let dev = null
    try {
      dev = createDevice({ name: 'Arbiter Dev', ip_address: '127.0.0.81', led_count: 30 })
      const strip = createStrip({
        name: 'Arbiter Strip',
        members: [{ device_id: dev.id, offset: 0, length: 30, reverse: false }],
      })

      await playStrip(strip.id, { pattern: 'chase', params: { color1: [255, 0, 0], speed: 128 } })
      assert.equal(isStripPlaying(strip.id), true)

      const beforeCount = posts.length
      // Manual color selection from Dashboard
      await sendDeviceCommand(dev, { on: true, pl: -1, seg: [{ id: 0, fx: 0, pal: 0, col: [[0, 255, 0]] }] })

      assert.equal(isStripPlaying(strip.id), false, 'Strip should be preempted by manual command')
      const afterCmds = posts.slice(beforeCount)
      assert.equal(afterCmds.length, 1, 'Should send only the manual command, not a stale snapshot restore')
      assert.equal(afterCmds[0].lor, 1, 'Manual override should attach lor:1 to exit DDP live override')
      assert.deepEqual(afterCmds[0].seg[0].col, [[0, 255, 0]])
    } finally {
      if (dev) deleteDevice(dev.id)
      await udp.close()
    }
  })

  await t.test('Virtual Strip hot-swaps pattern live without restart', async (sub) => {
    installFetchMock(sub)
    const udp = await startDdpCapture('127.0.0.82')
    let dev = null
    try {
      dev = createDevice({ name: 'HotSwap Dev', ip_address: '127.0.0.82', led_count: 10 })
      const strip = createStrip({
        name: 'HotSwap Strip',
        members: [{ device_id: dev.id, offset: 0, length: 10, reverse: false }],
      })

      await playStrip(strip.id, { pattern: 'solid', params: { color1: [255, 0, 0] } })
      await new Promise((r) => setTimeout(r, 80))
      const pktBefore = udp.packets[udp.packets.length - 1]
      assert.ok(pktBefore, 'Should receive initial DDP packet')
      assert.deepEqual([pktBefore[10], pktBefore[11], pktBefore[12]], [255, 0, 0])

      // Hot-swap to blue solid while already playing
      await playStrip(strip.id, { pattern: 'solid', params: { color1: [0, 0, 255] } })
      await new Promise((r) => setTimeout(r, 90))
      const pktAfter = udp.packets[udp.packets.length - 1]
      assert.deepEqual([pktAfter[10], pktAfter[11], pktAfter[12]], [0, 0, 255], 'Next DDP tick should render updated color')

      await stopStrip(strip.id, { restore: false })
    } finally {
      if (dev) deleteDevice(dev.id)
      await udp.close()
    }
  })

  await t.test('Studio Timeline persists full keyframe fields, plays to hardware, and yields to manual command', async () => {
    const wled = await startMockWled()
    let dev = null
    try {
      dev = createDevice({ name: 'Timeline Dev', ip_address: wled.host, led_count: 30 })

      const createRes = await fastify.inject({
        method: 'POST',
        url: '/studio/animations',
        payload: {
          name: 'Two Step Pulse',
          duration_ms: 2000,
          timeline: [
            { time_ms: 0, bri: 255, col: '#ff0000', fx: 0, fxName: 'Solid', sx: 128, ix: 128 },
            { time_ms: 150, bri: 200, col: '#0000ff', fx: 4, fxName: 'Rainbow', sx: 180, ix: 200 },
          ],
        },
      })
      assert.equal(createRes.statusCode, 201)
      const anim = JSON.parse(createRes.body)
      assert.equal(anim.timeline[0].fxName, 'Solid', 'fxName must not be stripped by Zod')

      const playRes = await fastify.inject({
        method: 'POST',
        url: `/studio/animations/${anim.id}/play`,
        payload: { target_type: 'device', target_id: dev.id, loop: true },
      })
      assert.equal(playRes.statusCode, 200)
      assert.equal(getTimelineStatus().playing, true)

      await new Promise((r) => setTimeout(r, 260))
      assert.ok(wled.received.length >= 2, 'Both timeline keyframes should have dispatched')
      assert.deepEqual(wled.received[0].seg[0].col, [[255, 0, 0]])
      assert.equal(wled.received[1].seg[0].fx, 4)

      // Manual override preempts the looping timeline
      await sendDeviceCommand(dev, { on: true, pl: -1, seg: [{ id: 0, fx: 0, pal: 0, col: [[0, 255, 0]] }] })
      assert.equal(getTimelineStatus().playing, false, 'Timeline must stop when user sends manual command')
    } finally {
      stopTimeline()
      if (dev) deleteDevice(dev.id)
      await wled.close()
    }
  })

  await t.test('Automation scheduler deduplicates SQLite UTC timestamps and enforces days_of_week + solar offsets', () => {
    const wed1900Utc = new Date('2026-06-10T19:00:35.000Z') // Wednesday
    assert.equal(isSameUtcMinute('2026-06-10 19:00:05', wed1900Utc), true)
    assert.equal(isSameUtcMinute('2026-06-10 18:59:59', wed1900Utc), false)

    assert.equal(applyMinutesOffset('19:30', -20), '19:10')
    assert.equal(applyMinutesOffset('00:10', -20), '23:50')
    assert.equal(applyMinutesOffset('23:50', 25), '00:15')

    const localWed = new Date(2026, 5, 10, 19, 10, 0) // Local Wed 19:10
    const sunTimes = { sunrise: '06:00', sunset: '19:30' }

    const matchingSchedule = {
      enabled: true,
      trigger_type: 'sunset',
      trigger_value: '19:30',
      days_of_week: [1, 2, 3, 4, 5],
      offset_minutes: -20,
      last_run_at: null,
    }
    assert.equal(shouldTriggerSchedule(matchingSchedule, localWed, sunTimes), true)

    // Same minute already ran -> must NOT double-fire
    const alreadyRan = {
      ...matchingSchedule,
      last_run_at: localWed.toISOString().replace('T', ' ').slice(0, 19),
    }
    assert.equal(shouldTriggerSchedule(alreadyRan, localWed, sunTimes), false)

    // Wrong day of week (weekends only on a Wednesday) -> must NOT fire
    const weekendOnly = { ...matchingSchedule, days_of_week: [0, 6] }
    assert.equal(shouldTriggerSchedule(weekendOnly, localWed, sunTimes), false)
  })

  await t.test('Automation routes accept weather trigger, strip/timeline targets, days_of_week, and offset_minutes', async () => {
    const weatherRes = await fastify.inject({
      method: 'POST',
      url: '/automation/schedules',
      payload: {
        name: 'Storm Strip Alert',
        trigger_type: 'weather',
        trigger_value: 'thunderstorm',
        target_type: 'strip',
        target_id: 'strip-123',
        days_of_week: [1, 2, 3, 4, 5],
        offset_minutes: 0,
        payload: { action: 'play', pattern: 'sparkle', params: { color1: [255, 255, 255] } },
      },
    })
    assert.equal(weatherRes.statusCode, 201)
    const sch = JSON.parse(weatherRes.body)
    assert.equal(sch.trigger_type, 'weather')
    assert.equal(sch.target_type, 'strip')
    assert.deepEqual(sch.days_of_week, [1, 2, 3, 4, 5])

    const routineRes = await fastify.inject({
      method: 'POST',
      url: '/automation/routines',
      payload: {
        name: 'Showtime',
        steps: [
          { target_type: 'strip', target_id: 'strip-123', payload: { action: 'play', pattern: 'comet' }, delay_ms: 0 },
          { target_type: 'timeline', target_id: 'anim-123', payload: { action: 'play', target_type: 'device', target_id: 'dev-1', loop: false }, delay_ms: 1000 },
        ],
      },
    })
    assert.equal(routineRes.statusCode, 201)
    const rt = JSON.parse(routineRes.body)
    assert.equal(rt.steps.length, 2)
    assert.equal(rt.steps[1].target_type, 'timeline')
  })

  await fastify.close()
})
