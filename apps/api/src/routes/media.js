import { z } from 'zod'
import {
  getMediaStatus,
  getCurrentArtwork,
  getCurrentMediaState,
  ingestWebhookNowPlaying,
  clearWebhookNowPlaying,
  syncMediaNow,
  fetchHaMediaPlayers,
  refreshCurrentTrackAnalysis,
} from '../services/mediaSyncService.js'
import { testMusicAssistantConnection } from '../services/musicAssistantService.js'
import {
  getAllLatencyOffsets,
  getAnalyzerCapabilities,
  getLibraryScanStatus,
  getTrackAnalysis,
  listTrackAnalyses,
  deleteTrackAnalysis,
  saveManualTrackOverride,
  resolveTrackIntelligence,
  analyzeUploadedAudioBuffer,
  startLocalLibraryScan,
  setPlayerLatencyOffset,
  nudgePlayerLatency,
} from '../services/trackAnalysisService.js'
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
  isrc: z.string().max(32).optional(),
  duration_ms: z.number().nonnegative().optional(),
  elapsed_ms: z.number().nonnegative().optional(),
})

const HaTestSchema = z.object({
  url: z.string().optional(),
  token: z.string().optional(),
})

const MaTestSchema = z.object({
  url: z.string().optional(),
  token: z.string().optional(),
})

const LatencySchema = z.object({
  player_id: z.string().min(1).max(200),
  offset_ms: z.number().finite().min(-5000).max(5000).optional(),
  delta_ms: z.number().finite().min(-5000).max(5000).optional(),
})

const AnalysisLookupSchema = z.object({
  artist: z.string().max(300).optional(),
  title: z.string().max(300).optional(),
  album: z.string().max(300).optional(),
  isrc: z.string().max(32).optional(),
  track_id: z.string().max(200).optional(),
  duration_ms: z.number().positive().optional(),
})

const AnalysisOverrideSchema = z.object({
  artist: z.string().max(300).optional(),
  title: z.string().max(300).optional(),
  album: z.string().max(300).optional().nullable(),
  isrc: z.string().max(32).optional().nullable(),
  duration_ms: z.number().positive().optional(),
  bpm: z.number().min(20).max(300).nullable().optional(),
  beat_offset_ms: z.number().min(-10000).max(10000).optional(),
  beats_per_bar: z.number().int().min(1).max(16).optional(),
  musical_key: z.string().max(32).nullable().optional(),
  camelot: z.string().max(8).nullable().optional(),
  mode: z.enum(['major', 'minor']).nullable().optional(),
  energy: z.number().min(0).max(1).optional(),
})

const ScanSchema = z.object({
  dir: z.string().max(1024).optional(),
})

const WhitelistValidateSchema = z.object({
  whitelist: z.string().default(''),
})

export async function mediaRoutes(fastify) {
  fastify.get('/media/status', async () => {
    return {
      ...getMediaStatus(),
      latencyOffsets: getAllLatencyOffsets(),
    }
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

  // ─── Phase 1: Music Assistant ──────────────────────────────────────────────

  fastify.get('/media/ma/players', async (req, reply) => {
    const result = await testMusicAssistantConnection()
    if (!result.ok) {
      const code = result.blockedBySecurityPolicy ? 403 : 400
      return reply.code(code).send(result)
    }
    return { ...result, latencyOffsets: getAllLatencyOffsets() }
  })

  fastify.post('/media/ma/test', async (req, reply) => {
    const parsed = MaTestSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Invalid request payload' })
    }
    const result = await testMusicAssistantConnection(parsed.data)
    if (!result.ok) {
      const code = result.blockedBySecurityPolicy ? 403 : 400
      return reply.code(code).send(result)
    }
    return { ...result, latencyOffsets: getAllLatencyOffsets() }
  })

  fastify.patch('/media/latency', async (req, reply) => {
    const parsed = LatencySchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }
    const { player_id, offset_ms, delta_ms } = parsed.data
    const result = delta_ms !== undefined
      ? nudgePlayerLatency(player_id, delta_ms)
      : setPlayerLatencyOffset(player_id, offset_ms ?? 0)
    refreshCurrentTrackAnalysis()
    return { ok: true, ...result }
  })

  // ─── Phase 2: Track Intelligence & Crate Analyzer ──────────────────────────

  fastify.get('/media/analysis', async (req) => {
    const search = String(req.query?.search || '')
    const limit = parseInt(req.query?.limit ?? '50', 10)
    const offset = parseInt(req.query?.offset ?? '0', 10)
    const [list, capabilities] = await Promise.all([
      Promise.resolve(listTrackAnalyses({ search, limit, offset })),
      getAnalyzerCapabilities(),
    ])
    return { ...list, capabilities }
  })

  fastify.get('/media/analysis/current', async () => {
    const state = getCurrentMediaState()
    if (!state?.is_playing) {
      return { playing: false, analysis: null }
    }
    const analysis = state.analysis || getTrackAnalysis({
      isrc: state.isrc,
      artist: state.artist_name,
      title: state.track_name,
    })
    return {
      playing: true,
      track_name: state.track_name,
      artist_name: state.artist_name,
      elapsed_ms: state.elapsed_ms,
      duration_ms: state.duration_ms,
      latency_offset_ms: state.latency_offset_ms || 0,
      analysis: analysis || null,
    }
  })

  fastify.post('/media/analysis/lookup', async (req, reply) => {
    const parsed = AnalysisLookupSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }
    const analysis = await resolveTrackIntelligence(parsed.data)
    refreshCurrentTrackAnalysis()
    return { ok: Boolean(analysis), analysis: analysis || null }
  })

  fastify.put('/media/analysis/:trackKey', async (req, reply) => {
    const trackKey = decodeURIComponent(req.params.trackKey || '')
    if (!trackKey) {
      return reply.code(400).send({ error: 'trackKey is required' })
    }
    const parsed = AnalysisOverrideSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }
    const analysis = saveManualTrackOverride(trackKey, parsed.data)
    refreshCurrentTrackAnalysis()
    return { ok: true, analysis }
  })

  fastify.delete('/media/analysis/:trackKey', async (req, reply) => {
    const trackKey = decodeURIComponent(req.params.trackKey || '')
    if (!trackKey) {
      return reply.code(400).send({ error: 'trackKey is required' })
    }
    const deleted = deleteTrackAnalysis(trackKey)
    refreshCurrentTrackAnalysis()
    if (!deleted) {
      return reply.code(404).send({ error: 'Track analysis not found' })
    }
    return { ok: true }
  })

  fastify.post('/media/analysis/upload', async (req, reply) => {
    let fileBuf = null
    let filename = 'upload.wav'
    const fields = {}

    try {
      const parts = req.parts()
      for await (const part of parts) {
        if (part.type === 'file') {
          fileBuf = await part.toBuffer()
          filename = part.filename || filename
        } else {
          fields[part.fieldname] = String(part.value ?? '').trim()
        }
      }
    } catch (err) {
      return reply.code(400).send({ error: `Failed to read uploaded audio: ${err.message}` })
    }

    if (!fileBuf || fileBuf.length === 0) {
      return reply.code(400).send({ error: 'No audio file uploaded' })
    }

    try {
      const analysis = await analyzeUploadedAudioBuffer(fileBuf, filename, {
        artist: fields.artist || '',
        title: fields.title || '',
        album: fields.album || '',
        isrc: fields.isrc || '',
      })
      refreshCurrentTrackAnalysis()
      return { ok: true, analysis }
    } catch (err) {
      return reply.code(400).send({ error: err.message })
    }
  })

  fastify.post('/media/analysis/scan', async (req, reply) => {
    const parsed = ScanSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }
    try {
      const result = await startLocalLibraryScan(parsed.data.dir)
      return { ok: true, ...result }
    } catch (err) {
      return reply.code(400).send({ error: err.message })
    }
  })

  fastify.get('/media/analysis/scan/status', async () => {
    return getLibraryScanStatus()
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
