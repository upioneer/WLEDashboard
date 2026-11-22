import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {
  nextCommandSeq,
  isStaleResponse,
  resetCommandSeq,
  fetchWithTimeout,
  snapshotToCommand,
  buildPreviewPayload,
  buildSolidColorPayload,
  buildEffectPayload,
  mergeLiveState,
} from './commands.js'

test('command sequences detect stale responses per device', () => {
  resetCommandSeq()
  const first = nextCommandSeq('dev-a')
  const second = nextCommandSeq('dev-a')
  assert.equal(second, first + 1)
  assert.equal(isStaleResponse('dev-a', first), true)
  assert.equal(isStaleResponse('dev-a', second), false)
  // Other devices track independently
  assert.equal(isStaleResponse('dev-b', first), false)
  resetCommandSeq('dev-a')
  assert.equal(isStaleResponse('dev-a', first), false)
})

test('fetchWithTimeout resolves fast responses normally', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const res = await fetchWithTimeout(`http://127.0.0.1:${server.address().port}/`, {}, 2000)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
  } finally {
    server.close()
  }
})

test('fetchWithTimeout aborts hung responses', async () => {
  const server = http.createServer(() => {
    // Never responds
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await assert.rejects(
      fetchWithTimeout(`http://127.0.0.1:${server.address().port}/`, {}, 30),
      (err) => err?.name === 'AbortError',
    )
  } finally {
    server.close()
  }
})

test('snapshotToCommand keeps restorable keys and strips metadata', () => {
  const cmd = snapshotToCommand({
    on: true,
    bri: 128,
    seg: [{ id: 0, fx: 42, col: [[255, 0, 0]] }],
    info: { ver: '0.14.0' },
    _ts: 123,
    _misses: 0,
  })
  assert.deepEqual(cmd, {
    on: true,
    bri: 128,
    seg: [{ id: 0, fx: 42, col: [[255, 0, 0]] }],
  })
})

test('snapshotToCommand clones segments and rejects empty snapshots', () => {
  const seg = [{ id: 0, fx: 1 }]
  const cmd = snapshotToCommand({ seg })
  assert.notEqual(cmd.seg, seg)
  assert.deepEqual(cmd.seg, seg)

  assert.equal(snapshotToCommand(null), null)
  assert.equal(snapshotToCommand({}), null)
  assert.equal(snapshotToCommand({ info: {}, _ts: 1 }), null)
  assert.equal(snapshotToCommand([]), null)
})

test('buildPreviewPayload maps effect, params, palette, and color', () => {
  assert.deepEqual(
    buildPreviewPayload({ effectId: 42, speed: 200, intensity: 100, paletteId: 6, color: '#ff0000' }),
    { on: true, seg: [{ fx: 42, sx: 200, ix: 100, pal: 6, col: [[255, 0, 0]] }] }
  )
})

test('buildPreviewPayload falls back to safe defaults', () => {
  assert.deepEqual(
    buildPreviewPayload(),
    { on: true, seg: [{ fx: 0, sx: 128, ix: 128, pal: 0, col: [[255, 255, 255]] }] }
  )
})

test('buildPreviewPayload tags the stable effect name when provided', () => {
  const withName = buildPreviewPayload({ effectId: 41, effectName: 'Candle' })
  assert.equal(withName.seg[0].fx, 41)
  assert.equal(withName.seg[0].fxName, 'Candle')
  const withoutName = buildPreviewPayload({ effectId: 41 })
  assert.equal('fxName' in withoutName.seg[0], false)
})

test('buildSolidColorPayload overrides effect, palette, and playlist across single or multi-segment strips', () => {
  assert.deepEqual(buildSolidColorPayload('#00ff88'), {
    on: true,
    pl: -1,
    seg: [{ id: 0, fx: 0, fxName: 'Solid', pal: 0, col: [[0, 255, 136]] }],
  })

  const multi = buildSolidColorPayload('#ff0000', {
    existingSegments: [{ id: 0 }, { id: 1 }],
    brightness: 200,
  })
  assert.equal(multi.bri, 200)
  assert.equal(multi.pl, -1)
  assert.equal(multi.seg.length, 2)
  assert.equal(multi.seg[1].id, 1)
  assert.equal(multi.seg[1].fx, 0)
  assert.equal(multi.seg[1].pal, 0)

  const singleSeg = buildSolidColorPayload('#0000ff', { segmentId: 2 })
  assert.deepEqual(singleSeg.seg, [{ id: 2, fx: 0, fxName: 'Solid', pal: 0, col: [[0, 0, 255]] }])
})

test('buildEffectPayload stops playlists and tags effect name', () => {
  const payload = buildEffectPayload({ effectId: 9, effectName: 'Rainbow', speed: 180, intensity: 200, color: '#ff0000' })
  assert.equal(payload.on, true)
  assert.equal(payload.pl, -1)
  assert.deepEqual(payload.seg[0], { id: 0, fx: 9, fxName: 'Rainbow', sx: 180, ix: 200, pal: 0, col: [[255, 0, 0]] })
})

test('mergeLiveState preserves untouched segments and untouched segment properties', () => {
  const existing = {
    on: true,
    bri: 200,
    seg: [
      { id: 0, start: 0, stop: 30, fx: 9, sx: 128, col: [[255, 0, 0]] },
      { id: 1, start: 30, stop: 60, fx: 0, sx: 100, col: [[0, 255, 0]] },
    ],
  }
  const merged = mergeLiveState(existing, { seg: [{ id: 1, col: [[0, 0, 255]] }] })
  assert.equal(merged.seg.length, 2)
  assert.equal(merged.seg[0].fx, 9)
  assert.deepEqual(merged.seg[0].col, [[255, 0, 0]])
  assert.equal(merged.seg[1].start, 30)
  assert.deepEqual(merged.seg[1].col, [[0, 0, 255]])
})
