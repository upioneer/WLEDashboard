import crypto from 'crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { z } from 'zod'
import { getDb, DATA_DIR } from '../db/database.js'
import { restartAllPolling } from '../services/deviceService.js'
import { rescanDiscovery, isDiscoveryRunning } from '../services/discoveryService.js'
import { syncMusicAssistantConnection } from '../services/musicAssistantService.js'

const MAX_WALLPAPER_BYTES = 10 * 1024 * 1024
const SAFE_WALLPAPER_NAME_RE = /^wallpaper\.(png|jpg|gif|webp)$/

function detectWallpaperImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: '.png', mime: 'image/png' }
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' }
  }
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: '.gif', mime: 'image/gif' }
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { ext: '.webp', mime: 'image/webp' }
  }
  return null
}

async function removeExistingWallpaperFiles(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ui_wallpaper_file'").get()
  const candidates = new Set(['wallpaper.png', 'wallpaper.jpg', 'wallpaper.gif', 'wallpaper.webp'])
  if (row?.value && SAFE_WALLPAPER_NAME_RE.test(row.value)) {
    candidates.add(row.value)
  }
  for (const name of candidates) {
    await fs.unlink(path.join(DATA_DIR, name)).catch(() => {})
  }
}

export async function settingsRoutes(fastify) {
  fastify.get('/settings', async () => {
    const rows = getDb().prepare('SELECT key, value FROM settings').all()
    const settings = Object.fromEntries(rows.map(r => [r.key, r.value]))
    
    // Auto-generate an API token if one does not exist yet
    if (!settings.api_token) {
      const generated = 'wled_' + crypto.randomBytes(24).toString('hex')
      getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('api_token', generated)
      settings.api_token = generated
    }
    
    return settings
  })

  // Regenerate long-lived API token
  fastify.post('/settings/api-token/regenerate', async () => {
    const newToken = 'wled_' + crypto.randomBytes(24).toString('hex')
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('api_token', newToken)
    return { api_token: newToken }
  })

  // Custom Background Wallpaper Upload / Serve / Delete
  fastify.post('/settings/wallpaper', async (req, reply) => {
    let fileBuf = null
    try {
      const part = await req.file()
      if (!part) {
        return reply.code(400).send({ error: 'No image file provided' })
      }
      fileBuf = await part.toBuffer()
    } catch (err) {
      return reply.code(400).send({ error: `Failed to read uploaded file: ${err.message}` })
    }

    if (!fileBuf || fileBuf.length === 0) {
      return reply.code(400).send({ error: 'Uploaded file is empty' })
    }
    if (fileBuf.length > MAX_WALLPAPER_BYTES) {
      return reply.code(400).send({ error: 'Wallpaper image must be 10 MB or smaller' })
    }

    const detected = detectWallpaperImageType(fileBuf)
    if (!detected) {
      return reply.code(400).send({ error: 'Unsupported image format. Upload a PNG, JPEG, WEBP, or GIF file.' })
    }

    const db = getDb()
    await fs.mkdir(DATA_DIR, { recursive: true })
    await removeExistingWallpaperFiles(db)

    const filename = `wallpaper${detected.ext}`
    const fullPath = path.join(DATA_DIR, filename)
    await fs.writeFile(fullPath, fileBuf)

    const version = String(Date.now())
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    db.transaction(() => {
      upsert.run('ui_wallpaper_file', filename)
      upsert.run('ui_wallpaper_mime', detected.mime)
      upsert.run('ui_wallpaper_version', version)
    })()

    return {
      ok: true,
      url: `/api/settings/wallpaper?v=${version}`,
      mime: detected.mime,
      size: fileBuf.length,
      version,
    }
  })

  fastify.get('/settings/wallpaper', async (req, reply) => {
    const db = getDb()
    const fileRow = db.prepare("SELECT value FROM settings WHERE key = 'ui_wallpaper_file'").get()
    const mimeRow = db.prepare("SELECT value FROM settings WHERE key = 'ui_wallpaper_mime'").get()
    const filename = fileRow?.value || ''

    if (!filename || !SAFE_WALLPAPER_NAME_RE.test(filename)) {
      return reply.code(404).send({ error: 'No wallpaper uploaded' })
    }

    try {
      const data = await fs.readFile(path.join(DATA_DIR, filename))
      reply.header('Content-Type', mimeRow?.value || 'application/octet-stream')
      reply.header('Cache-Control', req.query?.v ? 'public, max-age=31536000, immutable' : 'no-cache')
      return reply.send(data)
    } catch {
      return reply.code(404).send({ error: 'Wallpaper file not found' })
    }
  })

  fastify.delete('/settings/wallpaper', async () => {
    const db = getDb()
    await removeExistingWallpaperFiles(db)
    db.transaction(() => {
      db.prepare("DELETE FROM settings WHERE key IN ('ui_wallpaper_file', 'ui_wallpaper_mime', 'ui_wallpaper_version')").run()
    })()
    return { ok: true }
  })

  const PatchSchema = z.record(z.string().min(1), z.union([z.string(), z.number(), z.boolean(), z.null()]))

  fastify.patch('/settings', async (req, reply) => {
    const parsed = PatchSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() })
    const db = getDb()
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    db.transaction(() => {
      for (const [key, value] of Object.entries(parsed.data)) {
        const valToStore = value === null ? '' : String(value)
        stmt.run(key, valToStore)
      }
    })()

    if ('poll_interval_ms' in parsed.data) {
      restartAllPolling({ onlyIfActive: true })
    }
    if ('mdns_scan_interval_ms' in parsed.data && isDiscoveryRunning()) {
      rescanDiscovery()
    }
    if (Object.keys(parsed.data).some((k) => k.startsWith('media_ma_'))) {
      syncMusicAssistantConnection()
    }

    return { ok: true }
  })
}
