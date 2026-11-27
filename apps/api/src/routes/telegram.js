import { z } from 'zod'
import { getDb } from '../db/database.js'
import {
  getTelegramStatus,
  startTelegramBot,
  stopTelegramBot,
  testTelegramConnection,
  broadcastTelegramNotification,
  generatePairingCode,
  approveChatId,
  removeChatId,
  setTelegramAmbiguousMode,
  sendTelegramOnboarding,
} from '../services/telegramService.js'

const ConfigureTelegramSchema = z.object({
  enabled: z.boolean().optional(),
  bot_token: z.string().optional(),
  allowed_chat_ids: z.string().optional(),
  ambiguous_mode: z.enum(['confirm', 'auto']).optional(),
})

const TestSchema = z.object({
  bot_token: z.string().optional(),
})

const SendTestSchema = z.object({
  chat_id: z.string().optional(),
  message: z.string().min(1).max(1000).optional(),
})

const ApproveChatSchema = z.object({
  chat_id: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
})

export async function telegramRoutes(fastify) {
  fastify.get('/telegram/status', async () => {
    return getTelegramStatus()
  })

  fastify.post('/telegram/configure', async (req, reply) => {
    const parsed = ConfigureTelegramSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }

    const db = getDb()
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    db.transaction(() => {
      if (parsed.data.enabled !== undefined) {
        upsert.run('telegram_enabled', parsed.data.enabled ? '1' : '0')
      }
      if (parsed.data.bot_token !== undefined) {
        upsert.run('telegram_bot_token', parsed.data.bot_token.trim())
      }
      if (parsed.data.allowed_chat_ids !== undefined) {
        upsert.run('telegram_allowed_chat_ids', parsed.data.allowed_chat_ids.trim())
      }
    })()

    if (parsed.data.ambiguous_mode !== undefined) {
      setTelegramAmbiguousMode(parsed.data.ambiguous_mode)
    }

    if (getTelegramStatus().enabled && getTelegramStatus().tokenConfigured) {
      startTelegramBot()
    } else {
      stopTelegramBot()
    }
    return getTelegramStatus()
  })

  fastify.post('/telegram/test', async (req, reply) => {
    const parsed = TestSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Invalid request body' })
    }
    const result = await testTelegramConnection(parsed.data.bot_token ?? null)
    if (!result.ok) {
      return reply.code(400).send(result)
    }
    return result
  })

  fastify.post('/telegram/send-test', async (req, reply) => {
    const parsed = SendTestSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Invalid message payload' })
    }
    const msg = parsed.data.message || 'WLEDashboard Telegram chat integration test successful.'
    try {
      const result = await broadcastTelegramNotification(msg, parsed.data.chat_id || null)
      if (!result.ok) {
        return reply.code(400).send(result)
      }
      return result
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err.message })
    }
  })

  fastify.post('/telegram/pairing-code', async () => {
    return generatePairingCode()
  })

  fastify.post('/telegram/chats/approve', async (req, reply) => {
    const parsed = ApproveChatSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid chat_id' })
    }
    try {
      approveChatId(parsed.data.chat_id)
      const status = getTelegramStatus()
      if (status.enabled && status.tokenConfigured) {
        sendTelegramOnboarding(parsed.data.chat_id, { isManualApprove: true }).catch(() => {})
      }
      return status
    } catch (err) {
      return reply.code(400).send({ error: err.message })
    }
  })

  fastify.delete('/telegram/chats/:chatId', async (req) => {
    removeChatId(req.params.chatId)
    return getTelegramStatus()
  })
}
