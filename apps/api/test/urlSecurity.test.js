import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

function makeTempDir(prefix) {
  try {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  } catch {
    const fallbackBase = path.join(process.cwd(), '.test-tmp')
    fs.mkdirSync(fallbackBase, { recursive: true })
    return fs.mkdtempSync(path.join(fallbackBase, `${prefix}-`))
  }
}

const tmpDir = makeTempDir('wled-urlsec-test-')
process.env.DATA_DIR = tmpDir

const { getDb } = await import('../src/db/database.js')
const {
  validateOutboundUrl,
  parseHttpWhitelist,
  getEffectiveHttpWhitelist,
  safeFetch,
} = await import('../src/services/urlSecurityService.js')

test('URL security policy and Advanced Mode HTTP whitelist', async (t) => {
  const db = getDb()

  t.after(() => {
    try { getDb().close() } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('allows public HTTPS URLs and blocks HTTP + metadata IPs by default', () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'false')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_http_whitelist', 'http://homeassistant.local:8123')").run()

    assert.equal(validateOutboundUrl('https://i.scdn.co/image/abc123').ok, true)
    assert.equal(validateOutboundUrl('https://itunes.apple.com/search?term=test').ok, true)

    const httpBlocked = validateOutboundUrl('http://homeassistant.local:8123/api/states')
    assert.equal(httpBlocked.ok, false)
    assert.match(httpBlocked.reason, /Advanced Mode/i)

    assert.equal(validateOutboundUrl('http://169.254.169.254/latest/meta-data/').ok, false)
    assert.equal(validateOutboundUrl('https://169.254.169.254/latest/meta-data/').ok, false)
    assert.equal(validateOutboundUrl('http://0.0.0.0:8123/').ok, false)
    assert.equal(validateOutboundUrl('ftp://example.com/art.jpg').ok, false)
    assert.equal(validateOutboundUrl('https://user:pass@example.com/art.jpg').ok, false)
  })

  await t.test('ignores whitelist when Advanced Mode is off; permits exact origin when Advanced Mode is on', () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'false')").run()
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('media_http_whitelist', 'http://192.168.1.50:8123')").run()
    assert.deepEqual(getEffectiveHttpWhitelist(), [])
    assert.equal(validateOutboundUrl('http://192.168.1.50:8123/api/states').ok, false)

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'true')").run()
    assert.deepEqual(getEffectiveHttpWhitelist(), ['http://192.168.1.50:8123'])

    const allowed = validateOutboundUrl('http://192.168.1.50:8123/api/media_player_proxy/media_player.living_room')
    assert.equal(allowed.ok, true)
    assert.equal(allowed.usedWhitelist, true)

    // Exact origin + port required
    assert.equal(validateOutboundUrl('http://192.168.1.50:9999/api/states').ok, false)
    assert.equal(validateOutboundUrl('http://192.168.1.99:8123/api/states').ok, false)
  })

  await t.test('parseHttpWhitelist rejects wildcards, credentials, non-http, and metadata targets', () => {
    const res = parseHttpWhitelist([
      'http://homeassistant.local:8123/some/path',
      'http://192.168.1.50:8123',
      'http://*.local',
      'https://example.com',
      'http://admin:secret@192.168.1.10',
      'http://169.254.169.254',
      'not-a-url',
    ].join('\n'))

    assert.deepEqual(res.valid, ['http://homeassistant.local:8123', 'http://192.168.1.50:8123'])
    assert.equal(res.invalid.length, 5)
  })

  await t.test('safeFetch blocks redirects to unwhitelisted HTTP and rejects non-image payloads when requireImage=true', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('advanced_mode', 'false')").run()

    const redirectFetch = async () => ({
      ok: false,
      status: 302,
      statusText: 'Found',
      headers: new Headers({ location: 'http://192.168.1.99:8123/secret' }),
      arrayBuffer: async () => new ArrayBuffer(0),
    })

    await assert.rejects(
      () => safeFetch('https://cdn.example.com/cover.jpg', { fetchImpl: redirectFetch }),
      (err) => err.code === 'URL_POLICY_BLOCKED',
    )

    const htmlFetch = async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers({ 'content-type': 'text/html' }),
      arrayBuffer: async () => new TextEncoder().encode('<html></html>').buffer,
    })

    await assert.rejects(
      () => safeFetch('https://cdn.example.com/cover.jpg', { requireImage: true, fetchImpl: htmlFetch }),
      /Expected image content-type/,
    )
  })
})
