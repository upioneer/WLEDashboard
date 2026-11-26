import crypto from 'crypto'
import { getDb } from '../db/database.js'
import { executeAgentCommand, buildFleetStatusReport } from './agentCommandService.js'
import { logEvent } from './loggerService.js'

const MAX_PENDING_CHATS = 20
const PAIRING_TTL_MS = 10 * 60 * 1000

const pendingChats = new Map()
let activePairingCode = null // { code, expiresAt }
let pollTimer = null
let pollAbort = null
let lastUpdateOffset = 0
let botRunning = false
let botUsername = null
let lastError = null
let errorBackoffMs = 3000

function getSetting(key, fallback = '') {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? row.value : fallback
  } catch {
    return fallback
  }
}

function setSetting(key, value) {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value ?? ''))
}

export function redactBotToken(text, token) {
  const str = String(text || '')
  const t = String(token || getSetting('telegram_bot_token', '')).trim()
  if (!t) return str
  return str.split(t).join('[REDACTED_TOKEN]')
}

export function parseAllowedChatIds(raw = getSetting('telegram_allowed_chat_ids', '')) {
  return String(raw || '')
    .split(/[\r\n,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s))
}

function saveAllowedChatIds(ids) {
  const unique = [...new Set(ids.map((id) => String(id).trim()).filter((s) => /^-?\d+$/.test(s)))]
  setSetting('telegram_allowed_chat_ids', unique.join(', '))
  return unique
}

export function generatePairingCode() {
  const code = String(crypto.randomInt(100000, 999999))
  const expiresAt = Date.now() + PAIRING_TTL_MS
  activePairingCode = { code, expiresAt }
  return {
    code,
    expires_at: new Date(expiresAt).toISOString(),
  }
}

export function approveChatId(chatId) {
  const cleanId = String(chatId || '').trim()
  if (!/^-?\d+$/.test(cleanId)) {
    throw new Error('Chat ID must be a valid numeric Telegram ID.')
  }
  const existing = parseAllowedChatIds()
  const updated = saveAllowedChatIds([...existing, cleanId])
  pendingChats.delete(cleanId)
  logEvent('info', 'telegram', `Approved Telegram chat ID ${cleanId}`)
  return updated
}

export function removeChatId(chatId) {
  const cleanId = String(chatId || '').trim()
  pendingChats.delete(cleanId)
  const existing = parseAllowedChatIds()
  return saveAllowedChatIds(existing.filter((id) => id !== cleanId))
}

function recordPendingChat(from, chatId, previewText) {
  const key = String(chatId)
  if (!pendingChats.has(key) && pendingChats.size >= MAX_PENDING_CHATS) {
    const oldest = pendingChats.keys().next().value
    if (oldest !== undefined) pendingChats.delete(oldest)
  }
  pendingChats.set(key, {
    chat_id: key,
    username: from?.username || null,
    first_name: from?.first_name || null,
    last_message: String(previewText || '').slice(0, 80),
    requested_at: new Date().toISOString(),
  })
}

async function callTelegramApi(token, method, payload = undefined, { fetchImpl = globalThis.fetch, signal } = {}) {
  const cleanToken = String(token || '').trim()
  if (!cleanToken) {
    throw new Error('Telegram bot token is not configured.')
  }
  const url = `https://api.telegram.org/bot${cleanToken}/${method}`
  try {
    const res = await fetchImpl(url, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: signal || AbortSignal.timeout(payload?.timeout ? (payload.timeout + 10) * 1000 : 10000),
    })
    const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))
    if (!res.ok || !data?.ok) {
      throw new Error(redactBotToken(data?.description || `Telegram HTTP ${res.status}`, cleanToken))
    }
    return data.result
  } catch (err) {
    throw new Error(redactBotToken(err.message || 'Telegram request failed', cleanToken))
  }
}

export async function testTelegramConnection(overrideToken = null, fetchImpl = globalThis.fetch) {
  const token = (overrideToken ?? getSetting('telegram_bot_token', '')).trim()
  if (!token) {
    return { ok: false, error: 'Telegram bot token is empty.' }
  }
  try {
    const me = await callTelegramApi(token, 'getMe', undefined, { fetchImpl })
    botUsername = me?.username || null
    lastError = null
    return {
      ok: true,
      bot: {
        id: me.id,
        username: me.username,
        first_name: me.first_name,
      },
    }
  } catch (err) {
    const msg = redactBotToken(err.message, token)
    lastError = msg
    return { ok: false, error: msg }
  }
}

export async function sendTelegramMessage(chatId, text, options = {}) {
  const { replyMarkup = null, fetchImpl = globalThis.fetch, token: tokenOverride } = options
  const token = (tokenOverride ?? getSetting('telegram_bot_token', '')).trim()
  if (!token) {
    throw new Error('Telegram bot token is not configured.')
  }
  const payload = {
    chat_id: String(chatId),
    text: String(text || '').slice(0, 4000),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  }
  return callTelegramApi(token, 'sendMessage', payload, { fetchImpl })
}

export async function broadcastTelegramNotification(message, specificChatId = null, fetchImpl = globalThis.fetch) {
  const allowed = parseAllowedChatIds()
  const targets = specificChatId
    ? (allowed.includes(String(specificChatId)) ? [String(specificChatId)] : [])
    : allowed

  if (targets.length === 0) {
    return { ok: false, sent: 0, error: 'No approved Telegram chat IDs configured.' }
  }

  const results = await Promise.allSettled(
    targets.map((id) => sendTelegramMessage(id, message, { fetchImpl })),
  )
  const sent = results.filter((r) => r.status === 'fulfilled').length
  return {
    ok: sent > 0,
    sent,
    total: targets.length,
  }
}

function buildMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: 'All On', callback_data: '/all on' },
        { text: 'All Off', callback_data: '/all off' },
      ],
      [
        { text: 'Fleet Status', callback_data: '/status' },
        { text: 'Now Playing', callback_data: '/media' },
        { text: 'Weather', callback_data: '/weather' },
      ],
    ],
  }
}

export async function handleTelegramUpdate(update, { fetchImpl = globalThis.fetch } = {}) {
  const token = getSetting('telegram_bot_token', '').trim()
  const cb = update?.callback_query
  const msg = cb ? cb.message : update?.message
  const chatId = msg?.chat?.id ?? cb?.from?.id
  if (chatId === undefined || chatId === null) {
    return { handled: false }
  }

  const chatIdStr = String(chatId)
  const text = String(cb ? (cb.data || '') : (msg?.text || '')).trim()
  const from = cb ? cb.from : msg?.from

  if (cb && token) {
    callTelegramApi(token, 'answerCallbackQuery', { callback_query_id: cb.id }, { fetchImpl }).catch(() => {})
  }

  // Handle /pair <code> before allowlist rejection
  const pairMatch = /^\/pair(?:@[a-z0-9_]+)?\s+(\d{6})$/i.exec(text)
  if (pairMatch) {
    const providedCode = pairMatch[1]
    if (activePairingCode && Date.now() <= activePairingCode.expiresAt && providedCode === activePairingCode.code) {
      approveChatId(chatIdStr)
      activePairingCode = null
      const replyText = `Pairing successful. Chat ID ${chatIdStr} is now authorized for WLEDashboard.\nSend /help or /menu to control your lights.`
      if (token) await sendTelegramMessage(chatIdStr, replyText, { fetchImpl, token })
      return { handled: true, authorized: true, paired: true, replyText }
    }
    const invalidReply = 'Invalid or expired pairing code. Generate a new 6-digit code in WLEDashboard Settings > Telegram Mobile Chat.'
    if (token) await sendTelegramMessage(chatIdStr, invalidReply, { fetchImpl, token })
    return { handled: true, authorized: false, paired: false, replyText: invalidReply }
  }

  const allowedIds = parseAllowedChatIds()
  if (!allowedIds.includes(chatIdStr)) {
    recordPendingChat(from, chatIdStr, text)
    const pendingReply = [
      'Access pending approval.',
      `Your Telegram Chat ID: ${chatIdStr}`,
      'Send /pair <6-digit-code> or approve this Chat ID in WLEDashboard Settings > Telegram Mobile Chat.',
    ].join('\n')
    if (token) await sendTelegramMessage(chatIdStr, pendingReply, { fetchImpl, token })
    return { handled: true, authorized: false, pending: true, replyText: pendingReply }
  }

  if (/^\/menu(?:@[a-z0-9_]+)?$/i.test(text)) {
    const replyText = `${buildFleetStatusReport()}\n\nSelect a quick control below or send a command.`
    if (token) {
      await sendTelegramMessage(chatIdStr, replyText, {
        fetchImpl,
        token,
        replyMarkup: buildMenuKeyboard(),
      })
    }
    return { handled: true, authorized: true, menu: true, replyText }
  }

  if (/^\/start(?:@[a-z0-9_]+)?$/i.test(text)) {
    const res = await executeAgentCommand('/help')
    if (token) {
      await sendTelegramMessage(chatIdStr, res.message, {
        fetchImpl,
        token,
        replyMarkup: buildMenuKeyboard(),
      })
    }
    return { handled: true, authorized: true, result: res, replyText: res.message }
  }

  const result = await executeAgentCommand(text)
  if (token) {
    await sendTelegramMessage(chatIdStr, result.message, { fetchImpl, token })
  }
  return { handled: true, authorized: true, result, replyText: result.message }
}

async function pollLoopTick() {
  if (!botRunning) return
  const enabled = getSetting('telegram_enabled', '0') === '1'
  const token = getSetting('telegram_bot_token', '').trim()
  if (!enabled || !token) {
    botRunning = false
    return
  }

  pollAbort = new AbortController()
  try {
    const updates = await callTelegramApi(
      token,
      'getUpdates',
      { offset: lastUpdateOffset + 1, timeout: 25, allowed_updates: ['message', 'callback_query'] },
      { signal: pollAbort.signal },
    )
    errorBackoffMs = 3000
    lastError = null
    if (Array.isArray(updates)) {
      for (const upd of updates) {
        if (typeof upd.update_id === 'number' && upd.update_id > lastUpdateOffset) {
          lastUpdateOffset = upd.update_id
        }
        await handleTelegramUpdate(upd).catch((err) => {
          logEvent('warn', 'telegram', `Failed to process update: ${redactBotToken(err.message, token)}`)
        })
      }
    }
    if (botRunning) {
      pollTimer = setTimeout(pollLoopTick, 250)
      pollTimer.unref?.()
    }
  } catch (err) {
    if (!botRunning || err?.name === 'AbortError') return
    lastError = redactBotToken(err.message, token)
    logEvent('warn', 'telegram', `Polling error: ${lastError}`)
    pollTimer = setTimeout(pollLoopTick, errorBackoffMs)
    pollTimer.unref?.()
    errorBackoffMs = Math.min(30000, errorBackoffMs * 2)
  }
}

export function startTelegramBot() {
  stopTelegramBot()
  const enabled = getSetting('telegram_enabled', '0') === '1'
  const token = getSetting('telegram_bot_token', '').trim()
  if (!enabled || !token) {
    return false
  }
  botRunning = true
  lastError = null
  pollLoopTick().catch(() => {})
  console.log('[telegram] Telegram mobile chat bot started')
  return true
}

export function stopTelegramBot() {
  botRunning = false
  if (pollAbort) {
    try { pollAbort.abort() } catch {}
    pollAbort = null
  }
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

export function getTelegramStatus() {
  const token = getSetting('telegram_bot_token', '').trim()
  return {
    enabled: getSetting('telegram_enabled', '0') === '1',
    tokenConfigured: Boolean(token),
    running: botRunning,
    botUsername,
    allowedChatIds: parseAllowedChatIds(),
    pendingChats: [...pendingChats.values()],
    pairingCodeActive: activePairingCode && Date.now() <= activePairingCode.expiresAt
      ? { code: activePairingCode.code, expires_at: new Date(activePairingCode.expiresAt).toISOString() }
      : null,
    lastError,
  }
}

export function resetTelegramStateForTests() {
  stopTelegramBot()
  pendingChats.clear()
  activePairingCode = null
  lastUpdateOffset = 0
  botUsername = null
  lastError = null
}
