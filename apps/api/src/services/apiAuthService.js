import crypto from 'crypto'
import { getDb } from '../db/database.js'

export function getOrCreateApiToken() {
  const db = getDb()
  let token = db.prepare("SELECT value FROM settings WHERE key = 'api_token'").get()?.value
  if (!token) {
    token = 'wled_' + crypto.randomBytes(24).toString('hex')
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('api_token', token)
  }
  return token
}

export function extractBearerOrApiKey(req) {
  const auth = req.headers?.authorization || req.headers?.Authorization
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim()
  }
  const apiKey = req.headers?.['x-api-key'] || req.headers?.['X-API-Key']
  if (typeof apiKey === 'string' && apiKey.trim()) {
    return apiKey.trim()
  }
  const queryToken = req.query?.token
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim()
  }
  return ''
}

export function timingSafeTokenEqual(provided, expected) {
  if (!provided || !expected) return false
  const a = Buffer.from(String(provided), 'utf8')
  const b = Buffer.from(String(expected), 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function verifyApiTokenRequest(req) {
  const expected = getOrCreateApiToken()
  const provided = extractBearerOrApiKey(req)
  return timingSafeTokenEqual(provided, expected)
}

export function isAgentAuthRequired() {
  try {
    const val = getDb().prepare("SELECT value FROM settings WHERE key = 'agent_api_require_auth'").get()?.value
    return val === '1' || val === 'true'
  } catch {
    return false
  }
}
