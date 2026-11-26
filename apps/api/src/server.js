import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import multipart from '@fastify/multipart'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { existsSync, readFileSync } from 'fs'

const __dirname = dirname(fileURLToPath(import.meta.url))

let APP_VERSION = '0.15.0'
try {
  const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'))
  APP_VERSION = pkg.version || APP_VERSION
} catch (_) {}

import { getDb } from './db/database.js'
import { startAllPolling, subscribe } from './services/deviceService.js'
import { startDiscovery, stopDiscovery } from './services/discoveryService.js'
import { deviceRoutes } from './routes/devices.js'
import { settingsRoutes } from './routes/settings.js'
import { groupRoutes } from './routes/groups.js'
import { configRoutes } from './routes/config.js'
import { automationRoutes } from './routes/automation.js'
import { spatialRoutes } from './routes/spatial.js'
import { studioRoutes } from './routes/studio.js'
import { mqttRoutes } from './routes/mqtt.js'
import { audioRoutes } from './routes/audio.js'
import { matrixRoutes } from './routes/matrix.js'
import { stripRoutes } from './routes/strips.js'
import { resumeAutoPlay, subscribeStrips, stopAllStrips } from './services/stripPlayer.js'
import { subscribeTimelines, getTimelineStatus, stopTimeline } from './services/timelinePlayer.js'
import { mcpRoutes } from './routes/mcp.js'
import { acpRoutes } from './routes/acp.js'
import { spotifyRoutes } from './routes/spotify.js'
import { mediaRoutes } from './routes/media.js'
import { telegramRoutes } from './routes/telegram.js'
import { weatherRoutes } from './routes/weather.js'
import { systemRoutes } from './routes/system.js'
import { initMqttService } from './services/mqttService.js'
import { startAutomationScheduler, stopAutomationScheduler } from './services/automationService.js'
import { startMediaSync, stopMediaSync, subscribeToMedia, getCurrentMediaState } from './services/mediaSyncService.js'
import { startTelegramBot, stopTelegramBot } from './services/telegramService.js'
import { startWeatherPoller, subscribeToWeather, getCurrentWeatherState } from './services/weatherService.js'

// ─── Configuration ────────────────────────────────────────────────────────────

const HOST = process.env.HOST ?? '0.0.0.0'
const PORT = parseInt(process.env.PORT ?? '3001', 10)
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173'
const IS_PROD = process.env.NODE_ENV === 'production'

// ─── Server Setup ─────────────────────────────────────────────────────────────

const fastify = Fastify({
  trustProxy: true,
  logger: IS_PROD
    ? true
    : {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
        },
      },
})

await fastify.register(cors, {
  origin: [FRONTEND_ORIGIN, 'http://localhost:5173', 'http://localhost:4173'],
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
})

await fastify.register(rateLimit, {
  max: 100,
  timeWindow: '1 second',
  errorResponseBuilder: () => ({ error: 'Rate limit exceeded' }),
})

await fastify.register(websocket)

await fastify.register(multipart, {
  limits: {
    fileSize: 16 * 1024 * 1024, // 16MB limit for .bin firmware files
  }
})

// ─── Static Frontend ─────────────────────────────────────────────────────────

const possiblePaths = [
  join(__dirname, '../../web/dist'),
  join(__dirname, '../../../apps/web/dist'),
  join(__dirname, '../../../web/dist'),
  join(process.cwd(), 'apps/web/dist'),
]
const distPath = possiblePaths.find((p) => existsSync(p))
if (distPath) {
  await fastify.register(staticFiles, {
    root: distPath,
    prefix: '/',
  })
  // SPA fallback: return index.html for all non-API routes
  fastify.setNotFoundHandler((_req, reply) => {
    reply.sendFile('index.html')
  })
} else {
  fastify.log.warn('Static web frontend directory not found. Running in API-only mode.')
}

// ─── Health Check ─────────────────────────────────────────────────────────────

fastify.get('/api/health', async () => ({
  status: 'ok',
  version: APP_VERSION,
  uptime: process.uptime(),
}))

// ─── Routes ───────────────────────────────────────────────────────────────────

await fastify.register(async (api) => {
  await api.register(deviceRoutes)
  await api.register(settingsRoutes)
  await api.register(groupRoutes)
  await api.register(configRoutes)
  await api.register(automationRoutes)
  await api.register(spatialRoutes)
  await api.register(studioRoutes)
  await api.register(mqttRoutes)
  await api.register(audioRoutes)
  await api.register(matrixRoutes)
  await api.register(stripRoutes)
  await api.register(mcpRoutes)
  await api.register(acpRoutes)
  await api.register(spotifyRoutes)
  await api.register(mediaRoutes)
  await api.register(telegramRoutes)
  await api.register(weatherRoutes)
  await api.register(systemRoutes)
}, { prefix: '/api' })

// ─── WebSocket: Live State Push ───────────────────────────────────────────────

fastify.get('/ws', { websocket: true }, (socket) => {
  console.log('[ws] Client connected')

  const currentMedia = getCurrentMediaState()
  socket.send(JSON.stringify({ type: 'media_update', state: currentMedia }))
  socket.send(JSON.stringify({ type: 'spotify_update', state: currentMedia }))

  const currentWeather = getCurrentWeatherState()
  socket.send(JSON.stringify({ type: 'weather_update', state: currentWeather }))

  socket.send(JSON.stringify({ type: 'timeline_update', status: getTimelineStatus() }))

  const unsubscribeDevices = subscribe((deviceId, state) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'state_update', deviceId, state }))
    }
  })

  const unsubscribeMedia = subscribeToMedia((state) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'media_update', state }))
      socket.send(JSON.stringify({ type: 'spotify_update', state }))
    }
  })

  const unsubscribeWeather = subscribeToWeather((state) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'weather_update', state }))
    }
  })

  const unsubscribeStrips = subscribeStrips((event) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'strip_update', ...event }))
    }
  })

  const unsubscribeTimelines = subscribeTimelines((status) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'timeline_update', status }))
    }
  })

  socket.on('close', () => {
    console.log('[ws] Client disconnected')
    unsubscribeDevices()
    unsubscribeMedia()
    unsubscribeWeather()
    unsubscribeStrips()
    unsubscribeTimelines()
  })
})

// ─── Startup ──────────────────────────────────────────────────────────────────

async function start() {
  // Initialize DB (runs migrations)
  getDb()

  // Start polling all known devices
  startAllPolling()

  // Resume virtual strips flagged for auto play
  resumeAutoPlay().catch(() => {})

  // Start mDNS discovery
  startDiscovery()

  // Initialize MQTT Home Assistant bridge
  initMqttService()

  // Start automation scheduler
  startAutomationScheduler()

  // Start multi-platform Media Sync engine (Spotify, Home Assistant, Last.fm, ListenBrainz, Webhook)
  startMediaSync().catch(() => {})

  // Start Telegram mobile chat bot (when enabled & token configured)
  startTelegramBot()

  // Start Weather poller
  startWeatherPoller()

  try {
    await fastify.listen({ port: PORT, host: HOST })
    console.log(`[server] WLEDashboard API listening on http://${HOST}:${PORT}`)
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────

process.on('SIGINT', async () => {
  console.log('\n[server] Shutting down...')
  stopDiscovery()
  stopAutomationScheduler()
  stopTelegramBot()
  await stopMediaSync().catch(() => {})
  stopTimeline()
  await stopAllStrips({ restore: false }).catch(() => {})
  await fastify.close()
  process.exit(0)
})

process.on('SIGTERM', async () => {
  stopDiscovery()
  stopAutomationScheduler()
  stopTelegramBot()
  await stopMediaSync().catch(() => {})
  stopTimeline()
  await stopAllStrips({ restore: false }).catch(() => {})
  await fastify.close()
  process.exit(0)
})

start()
