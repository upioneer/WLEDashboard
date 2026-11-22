import test from 'node:test'
import assert from 'node:assert/strict'
import { STRIP_PATTERNS, renderStripPreviewFrame } from './stripPatterns.js'

test('web stripPatterns catalog includes all 12 patterns and renders RGB triplets', () => {
  assert.equal(STRIP_PATTERNS.length, 12)
  for (const p of STRIP_PATTERNS) {
    const frame = renderStripPreviewFrame(
      p.id,
      20,
      { color1: [139, 92, 246], color2: [6, 182, 212], speed: 128, direction: 1 },
      250,
    )
    assert.equal(frame.length, 20, `${p.id} length`)
    for (const px of frame) {
      assert.equal(Array.isArray(px), true, `${p.id} pixel is [r,g,b] array`)
      assert.equal(px.length, 3, `${p.id} pixel has 3 channels`)
      for (const ch of px) {
        assert.ok(Number.isInteger(ch) && ch >= 0 && ch <= 255, `${p.id} channel in 0..255`)
      }
    }
  }
  const grad = renderStripPreviewFrame('gradient', 3, { color1: [100, 0, 200], color2: [0, 200, 100] }, 0)
  assert.deepEqual(grad[0], [100, 0, 200])
  assert.deepEqual(grad[2], [0, 200, 100])
})
