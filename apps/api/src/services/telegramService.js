import crypto from 'crypto'
import { getDb } from '../db/database.js'
import {
  executeAgentCommand,
  buildFleetStatusReport,
  applyPayloadToTarget,
  applyResolvedTargets,
} from './agentCommandService.js'
import { logEvent } from './loggerService.js'

const MAX_PENDING_CHATS = 20
const PAIRING_TTL_MS = 10 * 60 * 1000
const MAX_PAIRING_ATTEMPTS = 5
const MAX_PENDING_DISAMBIGUATIONS = 50
const DISAMBIGUATION_TTL_MS = 5 * 60 * 1000

const pendingChats = new Map()
const pendingDisambiguations = new Map()
let activePairingCode = null // { code, expiresAt, attempts }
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

export function getTelegramAmbiguousMode() {
  return getSetting('telegram_ambiguous_mode', 'confirm') === 'auto' ? 'auto' : 'confirm'
}

export function setTelegramAmbiguousMode(mode) {
  const normalized = String(mode || '').trim().toLowerCase() === 'auto' ? 'auto' : 'confirm'
  setSetting('telegram_ambiguous_mode', normalized)
  logEvent('info', 'telegram', `Set Telegram ambiguous match mode to ${normalized}`)
  return normalized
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
  activePairingCode = { code, expiresAt, attempts: 0 }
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

function storePendingDisambiguation(chatIdStr, result) {
  if (pendingDisambiguations.size >= MAX_PENDING_DISAMBIGUATIONS) {
    const oldest = pendingDisambiguations.keys().next().value
    if (oldest !== undefined) pendingDisambiguations.delete(oldest)
  }
  const actId = crypto.randomBytes(4).toString('hex')
  pendingDisambiguations.set(actId, {
    chatId: chatIdStr,
    query: result.query || '',
    payload: result.payload || {},
    stripPattern: result.stripPattern || null,
    stripParams: result.stripParams || {},
    actionSummary: result.actionSummary || 'Update',
    candidates: (result.candidates || []).map((c) => ({
      kind: c.kind,
      id: c.id,
      label: c.label,
    })),
    expiresAt: Date.now() + DISAMBIGUATION_TTL_MS,
  })
  return actId
}

function buildDisambiguationKeyboard(actId, candidates, { includeAllButton = true } = {}) {
  const rows = candidates.slice(0, 8).map((c, idx) => ([{
    text: `${c.label}${c.kind !== 'device' ? ` [${c.kind}]` : ''}`,
    callback_data: `tgact:${actId}:${idx}`,
  }]))

  if (includeAllButton && candidates.length > 1) {
    rows.push([{
      text: `All ${candidates.length} Matching`,
      callback_data: `tgact:${actId}:all`,
    }])
  }
  rows.push([{
    text: 'Cancel',
    callback_data: `tgact:${actId}:cancel`,
  }])

  return { inline_keyboard: rows }
}

function buildModeKeyboard() {
  const current = getTelegramAmbiguousMode()
  return {
    inline_keyboard: [
      [{
        text: `${current === 'confirm' ? '[Active] ' : ''}Ask First (Recommended)`,
        callback_data: 'tgmode:confirm',
      }],
      [{
        text: `${current === 'auto' ? '[Active] ' : ''}Fast Auto-Match`,
        callback_data: 'tgmode:auto',
      }],
      [{
        text: 'Open Quick Menu',
        callback_data: '/menu',
      }],
    ],
  }
}

function buildOnboardingPrompt(chatIdStr, { isManualApprove = false } = {}) {
  const modeLabel = getTelegramAmbiguousMode() === 'auto'
    ? 'Fast Auto-Match'
    : 'Ask First (Recommended)'
  return [
    isManualApprove
      ? `Access approved. Chat ID ${chatIdStr} is now authorized for WLEDashboard.`
      : `Pairing successful. Chat ID ${chatIdStr} is now authorized for WLEDashboard.`,
    '',
    `Choose how partial or multi-match commands (like "turn off office") should behave (currently ${modeLabel}):`,
    '- Ask First (Recommended): Prompts with tap buttons so you can pick a single device, apply to all matches, or cancel.',
    '- Fast Auto-Match: Immediately applies the command to every matching device.',
    '',
    'You can switch anytime with /mode, /help for commands, or /menu for quick controls.',
  ].join('\n')
}

export async function sendTelegramOnboarding(chatId, { fetchImpl = globalThis.fetch, token: tokenOverride, isManualApprove = false } = {}) {
  const token = (tokenOverride ?? getSetting('telegram_bot_token', '')).trim()
  const replyText = buildOnboardingPrompt(String(chatId), { isManualApprove })
  if (!token) {
    return { sent: false, replyText }
  }
  await sendTelegramMessage(String(chatId), replyText, {
    fetchImpl,
    token,
    replyMarkup: buildModeKeyboard(),
  })
  return { sent: true, replyText }
}

async function callTelegramApi(token, method, payload = undefined, { fetchImpl = globalThis.fetch, signal } = {}) {
  const cleanToken = String(token || '').trim()
  if (!cleanToken) {
    throw new Error('Telegram bot token is not configured.')
  }
  const url = `https://api.telegram.org/bot${cleanToken}/${method}`
  try {
    const timeoutMs = payload?.timeout ? (payload.timeout + 10) * 1000 : 10000
    const combinedSignal = signal
      ? (typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : signal)
      : AbortSignal.timeout(timeoutMs)
    const res = await fetchImpl(url, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: combinedSignal,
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
  const modeLabel = getTelegramAmbiguousMode() === 'auto' ? 'Fast Auto-Match' : 'Ask First'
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
      [
        { text: `Match Mode: ${modeLabel}`, callback_data: '/mode' },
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
    if (activePairingCode && Date.now() <= activePairingCode.expiresAt) {
      const a = Buffer.from(providedCode, 'utf8')
      const b = Buffer.from(String(activePairingCode.code), 'utf8')
      const matches = a.length === b.length && crypto.timingSafeEqual(a, b)
      if (matches) {
        approveChatId(chatIdStr)
        activePairingCode = null
        const { replyText } = await sendTelegramOnboarding(chatIdStr, { fetchImpl, token })
        return { handled: true, authorized: true, paired: true, onboarding: true, replyText }
      }
      activePairingCode.attempts = (activePairingCode.attempts || 0) + 1
      if (activePairingCode.attempts >= MAX_PAIRING_ATTEMPTS) {
        activePairingCode = null
        const lockedReply = 'Too many invalid pairing attempts. The pairing code has been invalidated. Generate a new code in WLEDashboard Settings > Telegram Mobile Chat.'
        if (token) await sendTelegramMessage(chatIdStr, lockedReply, { fetchImpl, token })
        return { handled: true, authorized: false, paired: false, locked: true, replyText: lockedReply }
      }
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

  // Inline callback: mode preference selection
  const modeCbMatch = /^tgmode:(confirm|auto)$/i.exec(text)
  if (modeCbMatch) {
    const mode = setTelegramAmbiguousMode(modeCbMatch[1])
    const modeLabel = mode === 'auto' ? 'Fast Auto-Match' : 'Ask First (Recommended)'
    const replyText = `Partial-match mode set to: ${modeLabel}.\n${
      mode === 'auto'
        ? 'Multi-match commands (like "turn off office") will immediately control every matching target.'
        : 'Multi-match commands (like "turn off office") will ask with tap buttons before acting.'
    }\nYou can switch anytime with /mode.`
    if (token) {
      await sendTelegramMessage(chatIdStr, replyText, { fetchImpl, token })
    }
    return { handled: true, authorized: true, mode, replyText }
  }

  // Inline callback: disambiguation tap action
  const actCbMatch = /^tgact:([a-f0-9]+):([0-9]+|all|cancel)$/i.exec(text)
  if (actCbMatch) {
    const actId = actCbMatch[1]
    const choice = actCbMatch[2]
    const pending = pendingDisambiguations.get(actId)
    if (!pending || Date.now() > pending.expiresAt) {
      pendingDisambiguations.delete(actId)
      const expiredText = 'That selection expired. Please send your command again.'
      if (token) await sendTelegramMessage(chatIdStr, expiredText, { fetchImpl, token })
      return { handled: true, authorized: true, expired: true, replyText: expiredText }
    }
    if (pending.chatId !== chatIdStr) {
      const wrongChatText = 'This selection belongs to another Telegram chat.'
      if (token) await sendTelegramMessage(chatIdStr, wrongChatText, { fetchImpl, token })
      return { handled: true, authorized: true, replyText: wrongChatText }
    }

    pendingDisambiguations.delete(actId)

    if (choice === 'cancel') {
      const cancelledText = 'Action cancelled.'
      if (token) await sendTelegramMessage(chatIdStr, cancelledText, { fetchImpl, token })
      return { handled: true, authorized: true, cancelled: true, replyText: cancelledText }
    }

    let actionResult
    if (choice === 'all') {
      actionResult = await applyResolvedTargets(pending.candidates, pending.payload, {
        stripPattern: pending.stripPattern,
        stripParams: pending.stripParams,
        actionSummary: pending.actionSummary,
      })
    } else {
      const idx = parseInt(choice, 10)
      const chosen = pending.candidates[idx]
      if (!chosen) {
        const invalidChoiceText = 'Selection option was not valid. Please send your command again.'
        if (token) await sendTelegramMessage(chatIdStr, invalidChoiceText, { fetchImpl, token })
        return { handled: true, authorized: true, replyText: invalidChoiceText }
      }
      const single = await applyPayloadToTarget(chosen, pending.payload, {
        stripPattern: pending.stripPattern,
        stripParams: pending.stripParams,
      })
      actionResult = {
        ok: single.ok,
        message: single.ok
          ? `Updated ${single.summary}: ${pending.actionSummary}.`
          : `Failed to reach ${single.summary}.`,
      }
    }

    if (token) {
      await sendTelegramMessage(chatIdStr, actionResult.message, { fetchImpl, token })
    }
    return { handled: true, authorized: true, result: actionResult, replyText: actionResult.message }
  }

  // /mode [confirm|ask|auto|fast|toggle]
  const modeSlashMatch = /^\/mode(?:@[a-z0-9_]+)?(?:\s+(confirm|ask|auto|fast|toggle))?$/i.exec(text)
  if (modeSlashMatch) {
    const arg = (modeSlashMatch[1] || '').toLowerCase()
    if (!arg) {
      const current = getTelegramAmbiguousMode()
      const modeLabel = current === 'auto' ? 'Fast Auto-Match' : 'Ask First (Recommended)'
      const replyText = [
        `Current partial-match mode: ${modeLabel}.`,
        '- Ask First (Recommended): Shows tap buttons when multiple targets match.',
        '- Fast Auto-Match: Immediately applies commands to every matching target.',
        '',
        'Tap a button below or send /mode confirm or /mode auto.',
      ].join('\n')
      if (token) {
        await sendTelegramMessage(chatIdStr, replyText, {
          fetchImpl,
          token,
          replyMarkup: buildModeKeyboard(),
        })
      }
      return { handled: true, authorized: true, mode: current, replyText }
    }

    let nextMode
    if (arg === 'toggle') {
      nextMode = getTelegramAmbiguousMode() === 'auto' ? 'confirm' : 'auto'
    } else if (arg === 'auto' || arg === 'fast') {
      nextMode = 'auto'
    } else {
      nextMode = 'confirm'
    }
    const saved = setTelegramAmbiguousMode(nextMode)
    const modeLabel = saved === 'auto' ? 'Fast Auto-Match' : 'Ask First (Recommended)'
    const replyText = `Switched partial-match mode to: ${modeLabel}.`
    if (token) await sendTelegramMessage(chatIdStr, replyText, { fetchImpl, token })
    return { handled: true, authorized: true, mode: saved, replyText }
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
    const res = await executeAgentCommand('/help', { ambiguousMode: getTelegramAmbiguousMode() })
    if (token) {
      await sendTelegramMessage(chatIdStr, res.message, {
        fetchImpl,
        token,
        replyMarkup: buildMenuKeyboard(),
      })
    }
    return { handled: true, authorized: true, result: res, replyText: res.message }
  }

  const ambiguousMode = getTelegramAmbiguousMode()
  const result = await executeAgentCommand(text, { ambiguousMode })

  if (
    (result.action === 'disambiguate' || result.action === 'ambiguous_suggestions') &&
    Array.isArray(result.candidates) &&
    result.candidates.length > 0
  ) {
    const actId = storePendingDisambiguation(chatIdStr, result)
    const replyMarkup = buildDisambiguationKeyboard(actId, result.candidates, {
      includeAllButton: result.action === 'disambiguate',
    })
    if (token) {
      await sendTelegramMessage(chatIdStr, result.message, { fetchImpl, token, replyMarkup })
    }
    return { handled: true, authorized: true, result, disambiguateId: actId, replyMarkup, replyText: result.message }
  }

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
      let offsetChanged = false
      for (const upd of updates) {
        if (typeof upd.update_id === 'number' && upd.update_id > lastUpdateOffset) {
          lastUpdateOffset = upd.update_id
          offsetChanged = true
        }
        await handleTelegramUpdate(upd).catch((err) => {
          logEvent('warn', 'telegram', `Failed to process update: ${redactBotToken(err.message, token)}`)
        })
      }
      if (offsetChanged) {
        try { setSetting('telegram_last_update_offset', String(lastUpdateOffset)) } catch {}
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
  const savedOffset = parseInt(getSetting('telegram_last_update_offset', '0'), 10)
  if (Number.isFinite(savedOffset) && savedOffset > lastUpdateOffset) {
    lastUpdateOffset = savedOffset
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
    ambiguousMode: getTelegramAmbiguousMode(),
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
  pendingDisambiguations.clear()
  activePairingCode = null
  lastUpdateOffset = 0
  try { setSetting('telegram_last_update_offset', '0') } catch {}
  botUsername = null
  lastError = null
}
