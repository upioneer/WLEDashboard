import test from 'node:test'
import assert from 'node:assert/strict'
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

const tmpDir = makeTempDir('wled-secbugs-test-')
process.env.DATA_DIR = tmpDir

const { getDb, closeDb } = await import('../src/db/database.js')
const { exportConfig, importConfig } = await import('../src/services/configService.js')
const { validateOutboundUrl, safeFetch } = await import('../src/services/urlSecurityService.js')
const { computeLayout } = await import('../src/services/studioObjects.js')
const { createAcpRun, resetAcpStateForTests } = await import('../src/services/acpService.js')
const {
  generatePairingCode,
  handleTelegramUpdate,
  resetTelegramStateForTests,
} = await import('../src/services/telegramService.js')
const { deviceRoutes } = await import('../src/routes/devices.js')
const { audioRoutes } = await import('../src/routes/audio.js')
const { matrixRoutes } = await import('../src/routes/matrix.js')
const { spatialRoutes } = await import('../src/routes/spatial.js')
const { spotifyRoutes } = await import('../src/routes/spotify.js')
const { systemRoutes } = await import('../src/routes/system.js')
const Fastify = (await import('fastify')).default

test('Security and bugfix regression suite', async (t) => {
  const db = getDb()
  const fastify = Fastify({ logger: false })
  await fastify.register(deviceRoutes, { prefix: '/api' })
  await fastify.register(audioRoutes, { prefix: '/api' })
  await fastify.register(matrixRoutes, { prefix: '/api' })
  await fastify.register(spatialRoutes, { prefix: '/api' })
  await fastify.register(spotifyRoutes, { prefix: '/api' })
  await fastify.register(systemRoutes, { prefix: '/api' })
  await fastify.ready()

  t.after(async () => {
    resetAcpStateForTests()
    resetTelegramStateForTests()
    await fastify.close()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('SQLite busy_timeout pragma is configured', () => {
    const busyTimeout = db.pragma('busy_timeout', { simple: true })
    assert.equal(busyTimeout, 5000)
  })

  await t.test('importConfig merge uses ON CONFLICT DO UPDATE and does not cascade delete memberships or null anchors', () => {
    db.prepare("INSERT INTO devices (id, name, ip_address) VALUES ('fk-dev-1', 'Old Name', '192.168.1.40')").run()
    db.prepare("INSERT INTO groups (id, name, type) VALUES ('fk-grp-1', 'Main Group', 'zone')").run()
    db.prepare("INSERT INTO group_members (group_id, device_id) VALUES ('fk-grp-1', 'fk-dev-1')").run()
    db.prepare("INSERT INTO dwellings (id, name, sort_order) VALUES ('fk-dw-1', 'Home', 0)").run()
    db.prepare("INSERT INTO floors (id, dwelling_id, name, elevation, sort_order) VALUES ('fk-fl-1', 'fk-dw-1', 'F1', 0, 0)").run()
    db.prepare("INSERT INTO rooms (id, floor_id, name, width, depth, position_x, position_y, sort_order) VALUES ('fk-rm-1', 'fk-fl-1', 'Living', 4, 4, 0, 0, 0)").run()
    db.prepare("INSERT INTO anchors (id, room_id, device_id, name, type) VALUES ('fk-an-1', 'fk-rm-1', 'fk-dev-1', 'Strip', 'line_horizontal')").run()

    // Merge update of existing device only
    const result = importConfig({
      data: {
        devices: [{ id: 'fk-dev-1', name: 'Renamed Device', ip_address: '192.168.1.41' }],
      },
    }, 'merge', { categories: ['devices'] })

    assert.equal(result.ok, true)
    assert.equal(db.prepare('SELECT name FROM devices WHERE id = ?').get('fk-dev-1').name, 'Renamed Device')
    assert.ok(db.prepare('SELECT * FROM group_members WHERE group_id = ? AND device_id = ?').get('fk-grp-1', 'fk-dev-1'))
    assert.equal(db.prepare('SELECT device_id FROM anchors WHERE id = ?').get('fk-an-1').device_id, 'fk-dev-1')
  })

  await t.test('exportConfig redacts secrets by default and includes them when includeSecrets=true', () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('api_token', 'wled_secret_token')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_bot_token', '999:tg_secret')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme', 'dark')").run()

    const redacted = exportConfig()
    assert.equal(redacted.secrets_redacted, true)
    assert.equal(redacted.data.settings.some((s) => s.key === 'api_token'), false)
    assert.equal(redacted.data.settings.some((s) => s.key === 'telegram_bot_token'), false)
    assert.equal(redacted.data.settings.some((s) => s.key === 'theme'), true)

    const full = exportConfig({ includeSecrets: true })
    assert.equal(full.secrets_redacted, false)
    assert.equal(full.data.settings.some((s) => s.key === 'api_token'), true)
    assert.equal(full.data.settings.some((s) => s.key === 'telegram_bot_token'), true)
  })

  await t.test('urlSecurityService blocks IPv4-mapped IPv6 hex bypasses, DNS rebinding, and streaming over-limit bodies', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'false')").run()

    for (const badUrl of [
      'http://[::ffff:7f00:1]/',
      'https://[::ffff:a00:1]/',
      'https://[::ffff:a9fe:a9fe]/latest/meta-data/',
      'https://[::ffff:0:0]/',
      'https://[::ffff:c0a8:101]/',
    ]) {
      const check = validateOutboundUrl(badUrl)
      assert.equal(check.ok, false, `Expected ${badUrl} to be blocked`)
    }

    await assert.rejects(
      () => safeFetch('https://rebind.example.com/art.png', {
        dnsLookup: async () => [{ address: '127.0.0.1' }],
        fetchImpl: async () => { throw new Error('Should not have fetched') },
      }),
      (err) => err.code === 'URL_POLICY_BLOCKED',
    )

    const chunkStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(600))
        controller.enqueue(new Uint8Array(600))
        controller.close()
      },
    })
    await assert.rejects(
      () => safeFetch('https://public.example.com/big.png', {
        maxBytes: 1000,
        dnsLookup: async () => [{ address: '93.184.216.34' }],
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: new Headers({ 'content-type': 'image/png' }),
          body: chunkStream,
        }),
      }),
      /maximum allowed size/i,
    )
  })

  await t.test('studioObjects rejects zero/negative spacing and caps points safely', () => {
    assert.throws(
      () => computeLayout({ shape: 'plane', dims: { width: 1, height: 1 }, strategy: 'serpentine_rows', options: { rowSpacing: 0 } }),
      /greater than 0/i,
    )
    assert.throws(
      () => computeLayout({ shape: 'cone', dims: { height: 2, radius: 0.5 }, strategy: 'rings', options: { ringSpacing: 0 } }),
      /greater than 0/i,
    )
    assert.throws(
      () => computeLayout({ shape: 'sphere', dims: { radius: 1 }, strategy: 'latitude_rings', options: { ringSpacing: -0.1 } }),
      /greater than 0/i,
    )
    const capped = computeLayout({
      shape: 'plane',
      dims: { width: 500, height: 500 },
      strategy: 'serpentine_rows',
      options: { density: 500, rowSpacing: 0.01 },
    })
    assert.ok(capped.count <= 100000, `Expected <= 100000 points, got ${capped.count}`)
  })

  await t.test('ACP fleet-diagnostics is strictly read-only', async () => {
    const toolDenied = await createAcpRun({
      agent_name: 'fleet-diagnostics',
      mode: 'sync',
      input: [{ role: 'user', content_type: 'application/json', content: { tool: 'chat_command', arguments: { text: '/all off' } } }],
    })
    assert.equal(toolDenied.status, 'failed')
    assert.match(toolDenied.error, /not permitted/i)

    const textDenied = await createAcpRun({
      agent_name: 'fleet-diagnostics',
      mode: 'sync',
      input: [{ role: 'user', content_type: 'text/plain', content: '/all off' }],
    })
    assert.equal(textDenied.status, 'failed')
    assert.match(textDenied.error, /read-only/i)

    const statusOk = await createAcpRun({
      agent_name: 'fleet-diagnostics',
      mode: 'sync',
      input: [{ role: 'user', content_type: 'text/plain', content: '/status' }],
    })
    assert.equal(statusOk.status, 'completed')
  })

  await t.test('Telegram pairing code locks out after 5 invalid attempts', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_bot_token', '')").run()
    const pair = generatePairingCode()
    const wrong = pair.code === '000000' ? '111111' : '000000'

    for (let i = 1; i <= 4; i++) {
      const res = await handleTelegramUpdate({
        update_id: 100 + i,
        message: { chat: { id: 888001 }, text: `/pair ${wrong}` },
      })
      assert.equal(res.paired, false)
      assert.notEqual(res.locked, true)
    }

    const fifth = await handleTelegramUpdate({
      update_id: 105,
      message: { chat: { id: 888001 }, text: `/pair ${wrong}` },
    })
    assert.equal(fifth.locked, true)

    // Even the correct code must fail once locked out
    const afterLock = await handleTelegramUpdate({
      update_id: 106,
      message: { chat: { id: 888001 }, text: `/pair ${pair.code}` },
    })
    assert.equal(afterLock.paired, false)
  })

  await t.test('DDP stream routes reject non-IPv4, public unregistered IP, and >4096 pixels', async () => {
    for (const url of ['/api/audio/stream-ddp', '/api/matrix/stream-ddp']) {
      const nonIp = await fastify.inject({
        method: 'POST',
        url,
        payload: { target_ip: 'evil.example.com', pixels: [[255, 0, 0]] },
      })
      assert.equal(nonIp.statusCode, 400)

      const publicIp = await fastify.inject({
        method: 'POST',
        url,
        payload: { target_ip: '8.8.8.8', pixels: [[255, 0, 0]] },
      })
      assert.equal(publicIp.statusCode, 400)

      const tooMany = await fastify.inject({
        method: 'POST',
        url,
        payload: { target_ip: '127.0.0.1', pixels: Array(4097).fill([1, 2, 3]) },
      })
      assert.equal(tooMany.statusCode, 400)
    }
  })

  await t.test('POST /api/devices/scan, spatial anchor unlink, spotify CSRF state, and system logs limit clamp', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '1')").run()
    const scanRes = await fastify.inject({ method: 'POST', url: '/api/devices/scan' })
    assert.equal(scanRes.statusCode, 200)
    assert.equal(JSON.parse(scanRes.body).ok, true)
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '0')").run()

    // Anchor device_id: null explicitly unlinks
    const unlinkRes = await fastify.inject({
      method: 'PATCH',
      url: '/api/spatial/anchors/fk-an-1',
      payload: { device_id: null },
    })
    assert.equal(unlinkRes.statusCode, 200)
    assert.equal(JSON.parse(unlinkRes.body).device_id, null)

    const missingRoom = await fastify.inject({
      method: 'PATCH',
      url: '/api/spatial/rooms/does-not-exist',
      payload: { name: 'Nope' },
    })
    assert.equal(missingRoom.statusCode, 404)

    // Spotify callback rejects forged/missing CSRF state
    const badSpotify = await fastify.inject({
      method: 'GET',
      url: '/api/spotify/callback?code=abc&state=forged',
    })
    assert.equal(badSpotify.statusCode, 400)

    // System logs limit NaN/negative safely handled
    const logsRes = await fastify.inject({ method: 'GET', url: '/api/system/logs?limit=notanumber' })
    assert.equal(logsRes.statusCode, 200)
  })
})
