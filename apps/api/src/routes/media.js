import { z } from 'zod'
import {
  getMediaStatus,
  getCurrentArtwork,
  ingestWebhookNowPlaying,
  clearWebhookNowPlaying,
  syncMediaNow,
  fetchHaMediaPlayers,
} from '../services/mediaSyncService.js'
import { parseHttpWhitelist, isAdvancedModeEnabled } from '../services/urlSecurityService.js'
import { verifyApiTokenRequest } from '../services/apiAuthService.js'

const NowPlayingSchema = z.object({
  is_playing: z.boolean(),
  title: z.string().max(300).optional(),
  track_name: z.string().max(300).optional(),
  artist: z.string().max(300).optional(),
  artist_name: z.string().max(300).optional(),
  album: z.string().max(300).optional(),
  album_name: z.string().max(300).optional(),
  album_art_url: z.string().max(2048).optional().nullable(),
  album_art: z.string().max(2048).optional().nullable(),
  album_art_data: z.string().max(1_500_000).optional().nullable(),
  source: z.string().max(64).optional(),
  device_name: z.string().max(128).optional(),
  track_id: z.string().max(200).optional(),
})

const HaTestSchema = z.object({
  url: z.string().optional(),
  token: z.string().optional(),
})

const WhitelistValidateSchema = z.object({
  whitelist: z.string().default(''),
})

export async function mediaRoutes(fastify) {
  fastify.get('/media/status', async () => {
    return getMediaStatus()
  })

  fastify.post('/media/now-playing', async (req, reply) => {
    if (!verifyApiTokenRequest(req)) {
      return reply.code(401).send({ error: 'Invalid or missing API token. Provide Authorization: Bearer <token> or X-API-Key header.' })
    }

    const parsed = NowPlayingSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }

    try {
      const state = await ingestWebhookNowPlaying(parsed.data)
      return { ok: true, state }
    } catch (err) {
      const status = err?.code === 'URL_POLICY_BLOCKED' ? 403 : 400
      return reply.code(status).send({ error: err.message })
    }
  })

  fastify.delete('/media/now-playing', async () => {
    const state = await clearWebhookNowPlaying()
    return { ok: true, state }
  })

  fastify.post('/media/sync-now', async () => {
    const state = await syncMediaNow()
    return { ok: true, state }
  })

  fastify.get('/media/ha/entities', async (req, reply) => {
    const result = await fetchHaMediaPlayers()
    if (!result.ok) {
      const code = result.blockedBySecurityPolicy ? 403 : 400
      return reply.code(code).send(result)
    }
    return result
  })

  fastify.post('/media/ha/test', async (req, reply) => {
    const parsed = HaTestSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Invalid request payload' })
    }
    const result = await fetchHaMediaPlayers(parsed.data)
    if (!result.ok) {
      const code = result.blockedBySecurityPolicy ? 403 : 400
      return reply.code(code).send(result)
    }
    return result
  })

  fastify.get('/media/artwork/current', async (req, reply) => {
    const art = getCurrentArtwork()
    if (!art || !art.buffer) {
      return reply.code(404).send({ error: 'No cached media artwork available' })
    }
    reply.header('Content-Type', art.contentType || 'image/jpeg')
    reply.header('Cache-Control', 'no-store')
    return reply.send(art.buffer)
  })

  fastify.post('/media/whitelist/validate', async (req, reply) => {
    const parsed = WhitelistValidateSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid whitelist payload' })
    }
    const { valid, invalid } = parseHttpWhitelist(parsed.data.whitelist)
    return {
      valid,
      invalid,
      advancedMode: isAdvancedModeEnabled(),
    }
  })
}
