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

const tmpDir = makeTempDir('wled-tg-agents-test-')
process.env.DATA_DIR = tmpDir

const { getDb } = await import('../src/db/database.js')
const { telegramRoutes } = await import('../src/routes/telegram.js')
const { mcpRoutes } = await import('../src/routes/mcp.js')
const { acpRoutes } = await import('../src/routes/acp.js')
const { settingsRoutes } = await import('../src/routes/settings.js')
const {
  handleTelegramUpdate,
  generatePairingCode,
  getTelegramStatus,
  redactBotToken,
  resetTelegramStateForTests,
} = await import('../src/services/telegramService.js')
const {
  MCP_TOOL_DEFS,
  invokeMcpTool,
} = await import('../src/services/mcpService.js')
const {
  resetAcpStateForTests,
} = await import('../src/services/acpService.js')
const { getCachedState } = await import('../src/services/deviceService.js')
const { isStripPlaying, stopAllStrips } = await import('../src/services/stripPlayer.js')
const Fastify = (await import('fastify')).default

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u

test('Telegram Mobile Chat, MCP Parity & ACP Integration', async (t) => {
  const db = getDb()
  const fastify = Fastify({ logger: false })
  await fastify.register(telegramRoutes)
  await fastify.register(mcpRoutes)
  await fastify.register(acpRoutes)
  await fastify.register(settingsRoutes)

  // Activate Demo Mode so device/group/spatial mutations run cleanly in memory
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '1')").run()
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_bot_token', '123456:SECRET_TEST_BOT_TOKEN')").run()

  t.after(async () => {
    await stopAllStrips({ restore: false }).catch(() => {})
    resetTelegramStateForTests()
    resetAcpStateForTests()
    await fastify.close()
    try { getDb().close() } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('Telegram rejects unapproved chats, records pending, and authorizes via 6-digit pairing code', async () => {
    const sentMessages = []
    const mockTgFetch = async (url, init) => {
      if (url.endsWith('/sendMessage')) {
        sentMessages.push(JSON.parse(init.body))
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: sentMessages.length } }),
      }
    }

    // Unauthorized chat attempt should NOT execute lighting changes
    const unauth = await handleTelegramUpdate({
      update_id: 1,
      message: {
        chat: { id: 777001 },
        from: { username: 'mobile_owner', first_name: 'Alex' },
        text: '/all off',
      },
    }, { fetchImpl: mockTgFetch })

    assert.equal(unauth.authorized, false)
    assert.equal(unauth.pending, true)
    assert.match(unauth.replyText, /777001/)
    assert.equal(EMOJI_REGEX.test(unauth.replyText), false)
    assert.equal(getCachedState('demo-tv').on, true) // still untouched!

    const status = getTelegramStatus()
    assert.equal(status.pendingChats.length, 1)
    assert.equal(status.pendingChats[0].chat_id, '777001')
    assert.equal(JSON.stringify(status).includes('SECRET_TEST_BOT_TOKEN'), false)

    // Generate pairing code & pair chat 777001
    const pair = generatePairingCode()
    assert.match(pair.code, /^\d{6}$/)

    const paired = await handleTelegramUpdate({
      update_id: 2,
      message: {
        chat: { id: 777001 },
        from: { username: 'mobile_owner', first_name: 'Alex' },
        text: `/pair ${pair.code}`,
      },
    }, { fetchImpl: mockTgFetch })

    assert.equal(paired.authorized, true)
    assert.equal(paired.paired, true)
    assert.equal(paired.onboarding, true)
    assert.ok(getTelegramStatus().allowedChatIds.includes('777001'))
    const onboardMsg = sentMessages[sentMessages.length - 1]
    assert.ok(onboardMsg?.reply_markup?.inline_keyboard?.some((row) => row.some((btn) => btn.callback_data === 'tgmode:confirm')))
    assert.ok(onboardMsg?.reply_markup?.inline_keyboard?.some((row) => row.some((btn) => btn.callback_data === 'tgmode:auto')))

    // Authorized natural language command + /menu + /status
    const setRes = await handleTelegramUpdate({
      update_id: 3,
      message: {
        chat: { id: 777001 },
        from: { username: 'mobile_owner' },
        text: 'Set Living Room TV Bias to 45% cyan',
      },
    }, { fetchImpl: mockTgFetch })

    assert.equal(setRes.authorized, true)
    assert.equal(setRes.result.ok, true)
    assert.equal(EMOJI_REGEX.test(setRes.replyText), false)
    assert.equal(getCachedState('demo-tv').bri, Math.round(0.45 * 255))

    const menuRes = await handleTelegramUpdate({
      update_id: 4,
      message: {
        chat: { id: 777001 },
        from: { username: 'mobile_owner' },
        text: '/menu',
      },
    }, { fetchImpl: mockTgFetch })
    assert.equal(menuRes.menu, true)
    assert.equal(EMOJI_REGEX.test(JSON.stringify(sentMessages)), false)

    // Token redaction check
    const scrubbed = redactBotToken('https://api.telegram.org/bot123456:SECRET_TEST_BOT_TOKEN/getUpdates failed')
    assert.equal(scrubbed.includes('SECRET_TEST_BOT_TOKEN'), false)
  })

  await t.test('MCP catalog exposes expanded capability parity tools and executes handlers', async () => {
    const toolsRes = await fastify.inject({ method: 'GET', url: '/mcp/tools' })
    assert.equal(toolsRes.statusCode, 200)
    const { tools } = JSON.parse(toolsRes.body)
    const names = tools.map((tool) => tool.name)

    for (const required of [
      'get_devices',
      'set_state',
      'set_all_devices_power',
      'set_device_effect',
      'apply_palette',
      'apply_preset',
      'get_groups',
      'control_group',
      'get_rooms',
      'control_room',
      'get_routines',
      'execute_routine',
      'get_virtual_strips',
      'control_virtual_strip',
      'get_media_status',
      'push_media_now_playing',
      'set_media_sync_target',
      'get_weather_status',
      'trigger_weather_sync',
      'get_telegram_status',
      'send_telegram_notification',
      'chat_command',
    ]) {
      assert.ok(names.includes(required), `MCP catalog should include ${required}`)
    }
    assert.equal(MCP_TOOL_DEFS.length, names.length)

    const allOff = await invokeMcpTool('set_all_devices_power', { on: false })
    assert.notEqual(allOff.isError, true)
    assert.equal(getCachedState('demo-tv').on, false)

    const allOn = await invokeMcpTool('set_all_devices_power', { on: true, bri: 200 })
    assert.notEqual(allOn.isError, true)
    assert.equal(getCachedState('demo-tv').on, true)
    assert.equal(getCachedState('demo-tv').bri, 200)

    const tgStatus = await invokeMcpTool('get_telegram_status', {})
    const parsedTg = JSON.parse(tgStatus.content[0].text)
    assert.equal(parsedTg.tokenConfigured, true)
    assert.equal(JSON.stringify(parsedTg).includes('SECRET_TEST_BOT_TOKEN'), false)
  })

  await t.test('ACP REST/SSE endpoints handle manifests, sync & async runs, sessions, cancel, and API token gate', async () => {
    const ping = await fastify.inject({ method: 'GET', url: '/acp/ping' })
    assert.equal(ping.statusCode, 200)
    assert.equal(JSON.parse(ping.body).protocol, 'acp')

    const agentsRes = await fastify.inject({ method: 'GET', url: '/acp/agents' })
    assert.equal(agentsRes.statusCode, 200)
    const agents = JSON.parse(agentsRes.body).agents
    assert.deepEqual(
      agents.map((a) => a.name),
      ['lighting-controller', 'media-sync-agent', 'fleet-diagnostics'],
    )

    // Sync natural-language run
    const nlRunRes = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      payload: {
        agent_name: 'lighting-controller',
        session_id: 'sess-demo-1',
        mode: 'sync',
        input: [{ role: 'user', content_type: 'text/plain', content: 'Set Studio Desk Halo to 70% emerald' }],
      },
    })
    assert.equal(nlRunRes.statusCode, 200)
    const nlRun = JSON.parse(nlRunRes.body)
    assert.equal(nlRun.status, 'completed')
    assert.equal(getCachedState('demo-office').bri, Math.round(0.7 * 255))

    // Structured JSON tool call scoped per agent
    const toolRunRes = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      payload: {
        agent_name: 'media-sync-agent',
        session_id: 'sess-demo-1',
        mode: 'sync',
        input: [{
          role: 'user',
          content_type: 'application/json',
          content: { tool: 'get_media_status', arguments: {} },
        }],
      },
    })
    assert.equal(toolRunRes.statusCode, 200)
    assert.equal(JSON.parse(toolRunRes.body).status, 'completed')

    // Disallowed tool check on media-sync-agent
    const deniedRunRes = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      payload: {
        agent_name: 'media-sync-agent',
        mode: 'sync',
        input: [{
          role: 'user',
          content_type: 'application/json',
          content: { tool: 'send_telegram_notification', arguments: { message: 'nope' } },
        }],
      },
    })
    assert.equal(JSON.parse(deniedRunRes.body).status, 'failed')

    // Async run + cancel + session verification
    const asyncRes = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      payload: {
        agent_name: 'fleet-diagnostics',
        session_id: 'sess-demo-1',
        mode: 'async',
        input: [{ role: 'user', content_type: 'text/plain', content: '/status' }],
      },
    })
    assert.equal(asyncRes.statusCode, 202)
    const asyncRunId = JSON.parse(asyncRes.body).run_id
    const cancelRes = await fastify.inject({ method: 'POST', url: `/acp/runs/${asyncRunId}/cancel` })
    assert.equal(cancelRes.statusCode, 200)
    assert.equal(JSON.parse(cancelRes.body).status, 'cancelled')

    const sessRes = await fastify.inject({ method: 'GET', url: '/acp/sessions/sess-demo-1' })
    assert.equal(sessRes.statusCode, 200)
    assert.ok(JSON.parse(sessRes.body).run_ids.length >= 3)

    // Enable API token requirement for MCP & ACP
    const settingsRes = await fastify.inject({ method: 'GET', url: '/settings' })
    const apiToken = JSON.parse(settingsRes.body).api_token
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('agent_api_require_auth', '1')").run()

    const blockedRun = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      payload: { agent_name: 'fleet-diagnostics', input: ['/status'] },
    })
    assert.equal(blockedRun.statusCode, 401)

    const authedRun = await fastify.inject({
      method: 'POST',
      url: '/acp/runs',
      headers: { Authorization: `Bearer ${apiToken}` },
      payload: { agent_name: 'fleet-diagnostics', input: ['/status'] },
    })
    assert.equal(authedRun.statusCode, 200)
  })

  await t.test('Telegram /mode switching, /telegram/configure ambiguous_mode, and callback preference toggles', async () => {
    const sentMessages = []
    const mockTgFetch = async (url, init) => {
      if (url.endsWith('/sendMessage')) {
        sentMessages.push(JSON.parse(init.body))
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: sentMessages.length } }),
      }
    }

    assert.equal(getTelegramStatus().ambiguousMode, 'confirm')

    // Callback button from onboarding switches to fast auto-match
    const cbAuto = await handleTelegramUpdate({
      update_id: 10,
      callback_query: {
        id: 'cb-mode-auto',
        from: { id: 777001, username: 'mobile_owner' },
        message: { chat: { id: 777001 } },
        data: 'tgmode:auto',
      },
    }, { fetchImpl: mockTgFetch })
    assert.equal(cbAuto.mode, 'auto')
    assert.equal(getTelegramStatus().ambiguousMode, 'auto')

    // /mode toggle switches back to confirm
    const slashToggle = await handleTelegramUpdate({
      update_id: 11,
      message: { chat: { id: 777001 }, text: '/mode toggle' },
    }, { fetchImpl: mockTgFetch })
    assert.equal(slashToggle.mode, 'confirm')
    assert.equal(getTelegramStatus().ambiguousMode, 'confirm')

    // /mode status without args sends mode picker keyboard
    const slashInspect = await handleTelegramUpdate({
      update_id: 12,
      message: { chat: { id: 777001 }, text: '/mode' },
    }, { fetchImpl: mockTgFetch })
    assert.equal(slashInspect.mode, 'confirm')
    assert.ok(sentMessages[sentMessages.length - 1]?.reply_markup?.inline_keyboard?.length >= 2)

    // REST /telegram/configure persists ambiguous_mode
    const cfgRes = await fastify.inject({
      method: 'POST',
      url: '/telegram/configure',
      payload: { ambiguous_mode: 'auto' },
    })
    assert.equal(cfgRes.statusCode, 200)
    assert.equal(JSON.parse(cfgRes.body).ambiguousMode, 'auto')

    await handleTelegramUpdate({
      update_id: 13,
      message: { chat: { id: 777001 }, text: '/mode confirm' },
    }, { fetchImpl: mockTgFetch })
    assert.equal(getTelegramStatus().ambiguousMode, 'confirm')
    assert.equal(EMOJI_REGEX.test(JSON.stringify(sentMessages)), false)
  })

  await t.test('Targeted control, Virtual Strip TV Bar, Sunrise Strip name-safety, disambiguation buttons & zero fleet misfires', async () => {
    // Switch to SQLite fleet mode so exact device + strip setup matches real deployment
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '0')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_ambiguous_mode', 'confirm')").run()

    const fixtures = [
      ['dev-utility', 'Utility Closet', '127.0.1.10', 1, 60],
      ['dev-office-r', 'Office Right', '127.0.1.11', 1, 60],
      ['dev-office-l', 'Office Left', '127.0.1.12', 1, 60],
      ['dev-tv-l', 'TV Left', '127.0.1.13', 1, 30],
      ['dev-tv-r', 'TV Right', '127.0.1.14', 1, 30],
      ['dev-tv-shelf', 'TV Shelf', '127.0.1.15', 1, 40],
      ['dev-sports-bar', 'Sports Bar Shelf', '127.0.1.16', 1, 50],
      ['dev-sunrise', 'Sunrise Strip', '127.0.1.17', 1, 60],
      ['dev-sim-offline', 'Sim Wheel', '127.0.1.18', 0, 30],
    ]
    const insDev = db.prepare(`
      INSERT INTO devices (id, name, ip_address, is_online, led_count, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    fixtures.forEach(([id, name, ip, online, leds], idx) => {
      insDev.run(id, name, ip, online, leds, idx)
    })

    // Create Virtual Strip "TV Bar" spanning TV Left + TV Right
    const tvBarId = 'strip-tv-bar'
    db.prepare(`
      INSERT INTO virtual_strips (id, name, members_json, total_leds)
      VALUES (?, ?, ?, ?)
    `).run(
      tvBarId,
      'TV Bar',
      JSON.stringify([
        { device_id: 'dev-tv-l', offset: 0, length: 30, reverse: false },
        { device_id: 'dev-tv-r', offset: 0, length: 30, reverse: false },
      ]),
      60,
    )

    const wledStateCalls = []
    const tgSent = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.startsWith('https://api.telegram.org/')) {
        if (urlStr.endsWith('/sendMessage')) {
          tgSent.push(JSON.parse(init.body))
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, result: { message_id: tgSent.length } }),
        }
      }
      if (urlStr.includes('/json/state') && init.method === 'POST') {
        const u = new URL(urlStr)
        wledStateCalls.push({ host: u.hostname, body: JSON.parse(init.body) })
        return {
          ok: true,
          status: 200,
          json: async () => ({ on: true, bri: 128, seg: [{ id: 0 }] }),
        }
      }
      if (urlStr.includes('/json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            state: { on: true, bri: 128, seg: [{ id: 0 }] },
            info: { leds: { count: 60 } },
            effects: ['Solid', 'Rainbow'],
          }),
        }
      }
      throw new Error(`Unexpected fetch URL in test: ${urlStr}`)
    }

    try {
      const hostToName = new Map(fixtures.map(([, name, ip]) => [ip, name]))
      const takeRecordedNames = () => {
        const names = wledStateCalls.map((c) => hostToName.get(c.host))
        const copy = [...wledStateCalls]
        wledStateCalls.length = 0
        return { names, calls: copy }
      }

      // 1. Exact single target: "turn on Office Right" touches ONLY Office Right
      const r1 = await handleTelegramUpdate({
        update_id: 20,
        message: { chat: { id: 777001 }, text: 'turn on Office Right' },
      })
      assert.equal(r1.result.ok, true)
      const c1 = takeRecordedNames()
      assert.deepEqual(c1.names, ['Office Right'])
      assert.equal(c1.calls[0].body.on, true)

      // 2. Virtual Strip "TV Bar": rainbow play, then "turn off tv bar" stops strip & powers off ONLY TV Left + TV Right
      const r2Play = await handleTelegramUpdate({
        update_id: 21,
        message: { chat: { id: 777001 }, text: 'set TV Bar to rainbow' },
      })
      assert.equal(r2Play.result.ok, true)
      assert.equal(isStripPlaying(tvBarId), true)
      takeRecordedNames() // clear strip fallback setup writes

      const r2Off = await handleTelegramUpdate({
        update_id: 22,
        message: { chat: { id: 777001 }, text: 'turn off tv bar' },
      })
      assert.equal(r2Off.result.ok, true)
      assert.equal(isStripPlaying(tvBarId), false)
      const c2 = takeRecordedNames()
      assert.deepEqual(new Set(c2.names), new Set(['TV Left', 'TV Right']))
      assert.ok(c2.calls.every((c) => c.body.on === false))

      // 3. Name-safety: "turn off Sunrise Strip" must NOT trigger WLED effect #48 ("Sunrise")
      const r3 = await handleTelegramUpdate({
        update_id: 23,
        message: { chat: { id: 777001 }, text: 'turn off Sunrise Strip' },
      })
      assert.equal(r3.result.ok, true)
      const c3 = takeRecordedNames()
      assert.deepEqual(c3.names, ['Sunrise Strip'])
      assert.equal(c3.calls[0].body.on, false)
      assert.equal(c3.calls[0].body.seg, undefined)

      // 4. Ambiguous partial in CONFIRM mode: "turn off office" asks before acting
      const r4 = await handleTelegramUpdate({
        update_id: 24,
        message: { chat: { id: 777001 }, text: 'turn off office' },
      })
      assert.equal(r4.result.action, 'disambiguate')
      assert.ok(r4.disambiguateId)
      assert.equal(takeRecordedNames().names.length, 0) // Zero lights touched while asking!
      const buttons = r4.replyMarkup.inline_keyboard.flat()
      assert.ok(buttons.some((b) => b.text === 'Office Left'))
      assert.ok(buttons.some((b) => b.text === 'Office Right'))
      assert.ok(buttons.some((b) => b.text === 'All 2 Matching'))
      assert.ok(buttons.some((b) => b.text === 'Cancel'))

      // Tap "Office Left"
      const leftBtn = buttons.find((b) => b.text === 'Office Left')
      const r4Tap = await handleTelegramUpdate({
        update_id: 25,
        callback_query: {
          id: 'cb-pick-left',
          from: { id: 777001 },
          message: { chat: { id: 777001 } },
          data: leftBtn.callback_data,
        },
      })
      assert.equal(r4Tap.result.ok, true)
      const c4Tap = takeRecordedNames()
      assert.deepEqual(c4Tap.names, ['Office Left'])
      assert.equal(c4Tap.calls[0].body.on, false)

      // Single-use token: second tap on same button is rejected safely
      const r4Reuse = await handleTelegramUpdate({
        update_id: 26,
        callback_query: {
          id: 'cb-reuse',
          from: { id: 777001 },
          message: { chat: { id: 777001 } },
          data: leftBtn.callback_data,
        },
      })
      assert.equal(r4Reuse.expired, true)
      assert.equal(takeRecordedNames().names.length, 0)

      // Re-issue "turn off office" and tap "All 2 Matching"
      const r5 = await handleTelegramUpdate({
        update_id: 27,
        message: { chat: { id: 777001 }, text: 'turn off office' },
      })
      const allBtn = r5.replyMarkup.inline_keyboard.flat().find((b) => b.text === 'All 2 Matching')
      const r5All = await handleTelegramUpdate({
        update_id: 28,
        callback_query: {
          id: 'cb-all-office',
          from: { id: 777001 },
          message: { chat: { id: 777001 } },
          data: allBtn.callback_data,
        },
      })
      assert.equal(r5All.result.ok, true)
      assert.deepEqual(new Set(takeRecordedNames().names), new Set(['Office Left', 'Office Right']))

      // 5. Fast Auto-Match mode (/mode auto): "turn off office" controls both directly
      await handleTelegramUpdate({
        update_id: 29,
        message: { chat: { id: 777001 }, text: '/mode auto' },
      })
      const r6Auto = await handleTelegramUpdate({
        update_id: 30,
        message: { chat: { id: 777001 }, text: 'turn off office' },
      })
      assert.equal(r6Auto.result.ok, true)
      assert.equal(r6Auto.result.action, 'target_control')
      assert.deepEqual(new Set(takeRecordedNames().names), new Set(['Office Left', 'Office Right']))

      // 6. Slash multi-target /off TV Left, TV Right
      const r7Slash = await handleTelegramUpdate({
        update_id: 31,
        message: { chat: { id: 777001 }, text: '/off TV Left, TV Right' },
      })
      assert.equal(r7Slash.result.ok, true)
      assert.deepEqual(new Set(takeRecordedNames().names), new Set(['TV Left', 'TV Right']))

      // 7. Bare "turn off" & unknown "turn off nonexistent bar" refuse safely without fleet fallback
      const r8Bare = await handleTelegramUpdate({
        update_id: 32,
        message: { chat: { id: 777001 }, text: 'turn off' },
      })
      assert.equal(r8Bare.result.ok, false)
      assert.equal(r8Bare.result.action, 'missing_target')
      assert.equal(takeRecordedNames().names.length, 0)

      const r8Unknown = await handleTelegramUpdate({
        update_id: 33,
        message: { chat: { id: 777001 }, text: 'turn off nonexistent light' },
      })
      assert.equal(r8Unknown.result.ok, false)
      assert.equal(takeRecordedNames().names.length, 0)

      // 8. Alphabetical natural sort on /devices
      const r9Devices = await handleTelegramUpdate({
        update_id: 34,
        message: { chat: { id: 777001 }, text: '/devices' },
      })
      const deviceLines = r9Devices.replyText.split('\n').slice(1)
      assert.match(deviceLines[0], /Office Left/)
      assert.match(deviceLines[1], /Office Right/)

      // 9. Explicit whole-fleet /all off touches all 8 online devices
      const r10All = await handleTelegramUpdate({
        update_id: 35,
        message: { chat: { id: 777001 }, text: '/all off' },
      })
      assert.equal(r10All.result.ok, true)
      const c10 = takeRecordedNames()
      assert.equal(c10.names.length, 8)
      assert.ok(c10.calls.every((c) => c.body.on === false))
      assert.equal(EMOJI_REGEX.test(JSON.stringify(tgSent)), false)
    } finally {
      await stopAllStrips({ restore: false }).catch(() => {})
      globalThis.fetch = originalFetch
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_mode', '1')").run()
    }
  })
})
