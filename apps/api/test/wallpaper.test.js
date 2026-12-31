import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wled-wallpaper-test-'))
process.env.DATA_DIR = tmpDir

const { getDb, closeDb } = await import('../src/db/database.js')
const { settingsRoutes } = await import('../src/routes/settings.js')

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)

function buildMultipart(filename, mime, content) {
  const boundary = '----wallpaperboundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return {
    boundary,
    payload: Buffer.concat([head, content, tail]),
  }
}

test('Settings wallpaper upload, serve, validation, and delete', async (t) => {
  getDb()
  const fastify = Fastify({ logger: false })
  await fastify.register(multipart, { limits: { fileSize: 16 * 1024 * 1024 } })
  await fastify.register(settingsRoutes, { prefix: '/api' })
  await fastify.ready()

  t.after(async () => {
    await fastify.close()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('returns 404 before any wallpaper is uploaded', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/settings/wallpaper' })
    assert.equal(res.statusCode, 404)
  })

  await t.test('rejects SVG / non-image payloads with 400', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const mp = buildMultipart('bad.svg', 'image/svg+xml', svg)
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper',
      headers: { 'content-type': `multipart/form-data; boundary=${mp.boundary}` },
      payload: mp.payload,
    })
    assert.equal(res.statusCode, 400)
  })

  await t.test('uploads valid PNG, serves bytes with immutable cache when versioned, and deletes cleanly', async () => {
    const mp = buildMultipart('bg.png', 'image/png', TINY_PNG)
    const up = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper',
      headers: { 'content-type': `multipart/form-data; boundary=${mp.boundary}` },
      payload: mp.payload,
    })
    assert.equal(up.statusCode, 200)
    const body = JSON.parse(up.body)
    assert.equal(body.ok, true)
    assert.equal(body.mime, 'image/png')
    assert.ok(body.url.startsWith('/api/settings/wallpaper?v='))

    const getRes = await fastify.inject({ method: 'GET', url: body.url })
    assert.equal(getRes.statusCode, 200)
    assert.equal(getRes.headers['content-type'], 'image/png')
    assert.ok(String(getRes.headers['cache-control']).includes('immutable'))
    assert.deepEqual(getRes.rawPayload, TINY_PNG)

    const del = await fastify.inject({ method: 'DELETE', url: '/api/settings/wallpaper' })
    assert.equal(del.statusCode, 200)

    const after = await fastify.inject({ method: 'GET', url: '/api/settings/wallpaper' })
    assert.equal(after.statusCode, 404)
  })
})
