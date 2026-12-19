import dns from 'node:dns'
import { getDb } from '../db/database.js'

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '::',
  '::0',
  'metadata.google.internal',
  'metadata',
  'instance-data',
])

const IMAGE_MAGIC_SIGNATURES = [
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff],       // JPEG
  [0x47, 0x49, 0x46, 0x38], // GIF
  [0x52, 0x49, 0x46, 0x46], // WEBP / RIFF
]

function readSetting(key) {
  try {
    const db = getDb()
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? row.value : null
  } catch {
    return null
  }
}

export function isAdvancedModeEnabled() {
  const val = readSetting('advanced_mode')
  return val === 'true' || val === '1'
}

function normalizeHost(hostname) {
  let h = String(hostname || '').trim().toLowerCase()
  if (h.startsWith('[') && h.endsWith(']')) {
    h = h.slice(1, -1)
  }
  return h.replace(/\.+$/, '')
}

function isIpv4Literal(host) {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const nums = []
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n < 0 || n > 255) return null
    nums.push(n)
  }
  return nums
}

function isNumericEncodedMetadataIp(host) {
  // Block single-integer / hex encodings of 169.254.169.254 or 127.0.0.1 / 0.0.0.0
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    const n = Number(host)
    if (!Number.isFinite(n)) return false
    const a = (n >>> 24) & 255
    const b = (n >>> 16) & 255
    if (a === 169 && b === 254) return true
    if (a === 0 || a === 127) return true
  }
  return false
}

function decodeMappedIpv4(host) {
  if (!host.startsWith('::ffff:')) return null
  const mapped = host.slice(7)
  const dotted = isIpv4Literal(mapped)
  if (dotted) return dotted
  const hexParts = mapped.split(':')
  if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/i.test(hexParts[0]) && /^[0-9a-f]{1,4}$/i.test(hexParts[1])) {
    const hi = parseInt(hexParts[0], 16)
    const lo = parseInt(hexParts[1], 16)
    return [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]
  }
  return null
}

function isIpLiteral(host) {
  const h = normalizeHost(host)
  return Boolean(isIpv4Literal(h) || h.includes(':'))
}

export function isBlockedMetadataOrUnspecified(hostname) {
  const host = normalizeHost(hostname)
  if (!host) return true
  if (BLOCKED_METADATA_HOSTS.has(host)) return true
  if (isNumericEncodedMetadataIp(host)) return true

  const ipv4 = isIpv4Literal(host) || decodeMappedIpv4(host)
  if (ipv4) {
    const [a, b] = ipv4
    if (a === 0) return true
    if (a === 169 && b === 254) return true
  }

  // Link-local IPv6 fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true
  return false
}

export function isPrivateOrLocalHost(hostname) {
  const host = normalizeHost(hostname)
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true
  }

  const ipv4 = isIpv4Literal(host) || decodeMappedIpv4(host)
  if (ipv4) {
    const [a, b] = ipv4
    if (a === 127 || a === 10 || a === 0) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 100 && b >= 64 && b <= 127) return true // Carrier-grade NAT (Tailscale, etc.)
    if (a === 169 && b === 254) return true
  }

  if (host === '::1' || host === '::' || /^(fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
    return true
  }
  return false
}

export function parseHttpWhitelist(raw) {
  const entries = String(raw ?? '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  const valid = []
  const seen = new Set()
  const invalid = []

  for (const entry of entries) {
    if (entry.includes('*')) {
      invalid.push({ entry, reason: 'Wildcards are not allowed in HTTP whitelist entries.' })
      continue
    }

    let parsed
    try {
      parsed = new URL(entry)
    } catch {
      invalid.push({ entry, reason: 'Invalid URL format. Expected http://host or http://host:port.' })
      continue
    }

    if (parsed.protocol !== 'http:') {
      invalid.push({
        entry,
        reason: 'Only explicit http:// origins belong in the HTTP whitelist; https:// is already permitted.',
      })
      continue
    }

    if (parsed.username || parsed.password) {
      invalid.push({ entry, reason: 'Embedded credentials are not permitted in whitelist origins.' })
      continue
    }

    if (isBlockedMetadataOrUnspecified(parsed.hostname)) {
      invalid.push({ entry, reason: 'Target host is a blocked metadata, link-local, or unspecified address.' })
      continue
    }

    const origin = parsed.origin.toLowerCase()
    if (!seen.has(origin)) {
      seen.add(origin)
      valid.push(origin)
    }
  }

  return { valid, invalid }
}

export function getConfiguredHttpWhitelist() {
  const raw = readSetting('media_http_whitelist') || ''
  return parseHttpWhitelist(raw).valid
}

export function getEffectiveHttpWhitelist() {
  if (!isAdvancedModeEnabled()) return []
  return getConfiguredHttpWhitelist()
}

export function getSecurityPolicyStatus() {
  const advancedMode = isAdvancedModeEnabled()
  const configured = getConfiguredHttpWhitelist()
  const activeWhitelist = advancedMode ? configured : []
  return {
    httpsOnly: true,
    advancedMode,
    configuredWhitelistCount: configured.length,
    configuredWhitelist: configured,
    activeWhitelist,
  }
}

export function validateOutboundUrl(rawUrl, options = {}) {
  const { allowPrivateHttps = false, extraAllowedOrigins = [] } = options
  const input = String(rawUrl ?? '').trim()
  if (!input) {
    return { ok: false, reason: 'URL cannot be empty.' }
  }

  let parsed
  try {
    parsed = new URL(input)
  } catch {
    return { ok: false, reason: 'Invalid URL format.' }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Unsupported URL scheme "${parsed.protocol}". Only HTTPS (or whitelisted HTTP) URLs are allowed.` }
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Credentials embedded in URLs are not permitted.' }
  }

  if (isBlockedMetadataOrUnspecified(parsed.hostname)) {
    return { ok: false, reason: 'Target host is a blocked metadata, link-local, or unspecified address.' }
  }

  const originLower = parsed.origin.toLowerCase()
  const normalizedExtra = extraAllowedOrigins.map((o) => String(o || '').trim().toLowerCase()).filter(Boolean)

  if (parsed.protocol === 'https:') {
    if (isPrivateOrLocalHost(parsed.hostname) && !allowPrivateHttps && !normalizedExtra.includes(originLower)) {
      return {
        ok: false,
        reason: `Private or local HTTPS host "${parsed.hostname}" is blocked for untrusted URLs.`,
      }
    }
    return { ok: true, url: parsed.toString(), origin: originLower, usedWhitelist: false }
  }

  // Plain HTTP policy: blocked by default unless explicitly permitted
  if (normalizedExtra.includes(originLower)) {
    return { ok: true, url: parsed.toString(), origin: originLower, usedWhitelist: true }
  }

  if (!isAdvancedModeEnabled()) {
    return {
      ok: false,
      reason: 'HTTP URLs are blocked by default. Enable Advanced Mode and whitelist this origin under Advanced > Outbound Media Security.',
    }
  }

  const whitelist = getConfiguredHttpWhitelist()
  if (!whitelist.includes(originLower)) {
    return {
      ok: false,
      reason: `HTTP origin ${originLower} is not in the Advanced Mode HTTP whitelist.`,
    }
  }

  return { ok: true, url: parsed.toString(), origin: originLower, usedWhitelist: true }
}

function hasImageSignature(buffer) {
  if (!buffer || buffer.length < 4) return false
  for (const sig of IMAGE_MAGIC_SIGNATURES) {
    if (sig.every((b, idx) => buffer[idx] === b)) {
      return true
    }
  }
  return false
}

export async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 6000,
    maxBytes = 5 * 1024 * 1024,
    requireImage = false,
    allowPrivateHttps = false,
    extraAllowedOrigins = [],
    maxRedirects = 3,
    fetchImpl = globalThis.fetch,
    dnsLookup = null,
  } = options

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch implementation unavailable')
  }

  let currentUrl = String(rawUrl ?? '').trim()
  let currentHeaders = { ...headers }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validateOutboundUrl(currentUrl, { allowPrivateHttps, extraAllowedOrigins })
    if (!check.ok) {
      const err = new Error(check.reason)
      err.code = 'URL_POLICY_BLOCKED'
      throw err
    }

    const parsedHop = new URL(check.url)
    const shouldCheckDns = !isIpLiteral(parsedHop.hostname) && (
      typeof dnsLookup === 'function' ||
      (fetchImpl === globalThis.fetch && !allowPrivateHttps && !check.usedWhitelist)
    )
    if (shouldCheckDns) {
      const lookupFn = typeof dnsLookup === 'function'
        ? dnsLookup
        : (host) => dns.promises.lookup(host, { all: true })
      const records = await lookupFn(parsedHop.hostname)
      const list = Array.isArray(records) ? records : [records]
      for (const rec of list) {
        const addr = typeof rec === 'string' ? rec : rec?.address
        if (!addr) continue
        if (isBlockedMetadataOrUnspecified(addr) || (!allowPrivateHttps && !check.usedWhitelist && isPrivateOrLocalHost(addr))) {
          const err = new Error(`Hostname "${parsedHop.hostname}" resolved to blocked address "${addr}".`)
          err.code = 'URL_POLICY_BLOCKED'
          throw err
        }
      }
    }

    const res = await fetchImpl(check.url, {
      method,
      headers: currentHeaders,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.('location')
      if (!location) {
        throw new Error(`Redirect response (HTTP ${res.status}) missing Location header`)
      }
      if (hop === maxRedirects) {
        throw new Error('Too many HTTP redirects')
      }

      let nextUrl
      try {
        nextUrl = new URL(location, check.url)
      } catch {
        throw new Error('Invalid redirect Location URL')
      }

      if (nextUrl.origin.toLowerCase() !== check.origin) {
        // Strip Authorization / X-API-Key when following cross-origin redirects
        const stripped = {}
        for (const [k, v] of Object.entries(currentHeaders)) {
          const kl = k.toLowerCase()
          if (kl !== 'authorization' && kl !== 'x-api-key') {
            stripped[k] = v
          }
        }
        currentHeaders = stripped
      }

      currentUrl = nextUrl.toString()
      continue
    }

    const contentLengthHeader = res.headers?.get?.('content-length')
    if (contentLengthHeader) {
      const expectedBytes = Number(contentLengthHeader)
      if (Number.isFinite(expectedBytes) && expectedBytes > maxBytes) {
        throw new Error(`Response exceeds maximum allowed size (${maxBytes} bytes)`)
      }
    }

    const contentType = (res.headers?.get?.('content-type') || '').toLowerCase().trim()
    if (requireImage && res.ok && contentType && !contentType.startsWith('image/')) {
      throw new Error(`Expected image content-type, got "${contentType}"`)
    }

    let buffer
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const chunks = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            total += value.byteLength
            if (total > maxBytes) {
              await reader.cancel().catch(() => {})
              throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes)`)
            }
            chunks.push(Buffer.from(value))
          }
        }
      } finally {
        try { reader.releaseLock?.() } catch {}
      }
      buffer = Buffer.concat(chunks, total)
    } else {
      const arrayBuf = await res.arrayBuffer()
      buffer = Buffer.from(arrayBuf)
      if (buffer.length > maxBytes) {
        throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes)`)
      }
    }

    if (requireImage && res.ok && !contentType && !hasImageSignature(buffer)) {
      throw new Error('Response is not a recognized image format')
    }

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || '',
      url: check.url,
      origin: check.origin,
      contentType: contentType || 'application/octet-stream',
      buffer,
      json() {
        return JSON.parse(buffer.toString('utf8'))
      },
      text() {
        return buffer.toString('utf8')
      },
    }
  }

  throw new Error('Too many HTTP redirects')
}
