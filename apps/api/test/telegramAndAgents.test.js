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
    assert.ok(getTelegramStatus().allowedChatIds.includes('777001'))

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
})
