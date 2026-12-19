import crypto from 'crypto'
import { getSpotifyAuthUrl, handleSpotifyCallback, disconnectSpotify, getSpotifyStatus } from '../services/spotifyService.js'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const MAX_OAUTH_STATES = 50
const pendingOAuthStates = new Map() // state -> { redirectUri, expiresAt }

function storeOAuthState(redirectUri) {
  const now = Date.now()
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (now > v.expiresAt) pendingOAuthStates.delete(k)
  }
  if (pendingOAuthStates.size >= MAX_OAUTH_STATES) {
    const oldest = pendingOAuthStates.keys().next().value
    if (oldest !== undefined) pendingOAuthStates.delete(oldest)
  }
  const state = crypto.randomBytes(24).toString('hex')
  pendingOAuthStates.set(state, { redirectUri, expiresAt: now + OAUTH_STATE_TTL_MS })
  return state
}

function consumeOAuthState(state) {
  if (!state || typeof state !== 'string') return null
  const entry = pendingOAuthStates.get(state)
  if (!entry) return null
  pendingOAuthStates.delete(state)
  if (Date.now() > entry.expiresAt) return null
  return entry
}

export async function spotifyRoutes(fastify) {
  fastify.get('/spotify/login', async (req, reply) => {
    let redirectUri = req.query.redirect_uri

    if (!redirectUri && req.headers.referer) {
      try {
        const refUrl = new URL(req.headers.referer)
        redirectUri = `${refUrl.origin}/api/spotify/callback`
      } catch {}
    }

    if (!redirectUri) {
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http'
      const host = req.headers['x-forwarded-host'] || req.headers.host
      redirectUri = `${protocol}://${host}/api/spotify/callback`
    }

    const stateNonce = storeOAuthState(redirectUri)
    const authUrl = getSpotifyAuthUrl(redirectUri, stateNonce)
    if (!authUrl) {
      pendingOAuthStates.delete(stateNonce)
      reply.code(500).send({ error: 'Spotify Client ID/Secret not configured. Please save them in Settings.' })
      return
    }
    reply.redirect(authUrl)
  })

  fastify.get('/spotify/callback', async (req, reply) => {
    const { code, error, state } = req.query
    if (error) {
      reply.code(400).send({ error: 'Spotify authorization failed' })
      return
    }
    
    if (!code) {
      reply.code(400).send({ error: 'No authorization code provided' })
      return
    }

    const stored = consumeOAuthState(state)
    if (!stored) {
      reply.code(400).send({ error: 'Invalid or expired OAuth state parameter' })
      return
    }

    try {
      await handleSpotifyCallback(code, stored.redirectUri)
      // Redirect back to frontend settings or dashboard
      const baseRedirect = process.env.FRONTEND_ORIGIN || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173')
      reply.redirect(`${baseRedirect}/settings`)
    } catch (err) {
      req.log.error('Spotify callback error:', err)
      reply.code(500).send({ error: 'Failed to exchange authorization code' })
    }
  })

  fastify.delete('/spotify/disconnect', async (req, reply) => {
    disconnectSpotify()
    reply.send({ success: true })
  })

  fastify.get('/spotify/status', async (req, reply) => {
    const status = getSpotifyStatus()
    reply.send(status)
  })
}
