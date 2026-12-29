import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WLED_DEFAULT_EFFECT_NAMES,
  WLED_DEFAULT_PALETTES,
  normalizeEffectName,
  isEffectAnimated,
  samplePalette,
  createEffectSimState,
  stepEffectFrame,
  allocateSegmentPixels,
} from './effectSimulator.js'

function isValidRgb(rgb) {
  return Array.isArray(rgb) && rgb.length >= 3
    && rgb.slice(0, 3).every((v) => Number.isFinite(v) && v >= 0 && v <= 255)
}

function hasSpatialVariance(pixels) {
  if (pixels.length < 2) return false
  const [r0, g0, b0, a0] = pixels[0]
  return pixels.some(([r, g, b, a]) => (
    r !== r0 || g !== g0 || b !== b0 || Math.abs(a - a0) > 0.01
  ))
}

test('normalizeEffectName handles exact, case-insensitive, aliases, placeholders, and passthrough', () => {
  assert.equal(normalizeEffectName('Rainbow'), 'Rainbow')
  assert.equal(normalizeEffectName('fire 2012'), 'Fire 2012')
  assert.equal(normalizeEffectName('Scanner'), 'Scan')
  assert.equal(normalizeEffectName('Theater Chase'), 'Theater')
  assert.equal(normalizeEffectName('Fireworks 1D'), 'Fireworks')
  assert.equal(normalizeEffectName('Fire Flicker'), 'Flicker')
  assert.equal(normalizeEffectName('Aurora'), 'Colorwaves')
  assert.equal(normalizeEffectName('Effect 9', 9), 'Rainbow')
  assert.equal(normalizeEffectName('', 38), 'Fire 2012')
  assert.equal(normalizeEffectName('Custom 2D Matrix', 140), 'Custom 2D Matrix')
  assert.equal(normalizeEffectName('', 0), 'Solid')
})

test('isEffectAnimated distinguishes Solid from animated effects', () => {
  assert.equal(isEffectAnimated('Solid', 0), false)
  assert.equal(isEffectAnimated('', 0), false)
  assert.equal(isEffectAnimated('Rainbow', 9), true)
  assert.equal(isEffectAnimated('Effect 38', 38), true)
  assert.equal(isEffectAnimated('Custom Unmapped', 150), true)
})

test('samplePalette produces valid RGB for palettes 0..19 and varies across multi-stop palettes', () => {
  for (let palId = 0; palId <= 19; palId++) {
    for (const pos of [0, 0.25, 0.5, 0.75, 0.99]) {
      const rgb = samplePalette(palId, pos, [255, 80, 40], [20, 120, 255], [40, 255, 140])
      assert.ok(isValidRgb(rgb), `palette ${palId} at ${pos} returned invalid RGB: ${rgb}`)
    }
  }

  for (const palId of [6, 8, 9, 13, 18, 4]) {
    const a = samplePalette(palId, 0.05, [255, 40, 40], [40, 255, 80], [40, 80, 255])
    const b = samplePalette(palId, 0.55, [255, 40, 40], [40, 255, 80], [40, 80, 255])
    assert.notDeepEqual(a, b, `palette ${palId} should vary across positions`)
  }
})

test('stepEffectFrame runs all 50 built-in effects and unmapped fallback safely', () => {
  const names = [...WLED_DEFAULT_EFFECT_NAMES, 'Unmapped Custom Effect']
  for (const name of names) {
    const state = createEffectSimState(24)
    const pixels = stepEffectFrame(state, {
      effectName: name,
      paletteId: 6,
      speed: 160,
      intensity: 150,
      primaryRgb: [255, 120, 40],
      secondaryRgb: [20, 80, 255],
      tertiaryRgb: [10, 240, 140],
    }, 32)
    assert.equal(pixels.length, 24)
    for (const px of pixels) {
      assert.ok(isValidRgb(px), `effect "${name}" produced invalid RGB: ${px}`)
      assert.ok(Number.isFinite(px[3]) && px[3] >= 0 && px[3] <= 1, `effect "${name}" produced invalid alpha: ${px[3]}`)
    }
  }
})

test('stepEffectFrame produces spatially varying output for pattern effects', () => {
  for (const name of ['Rainbow', 'Fire 2012', 'Pacifica', 'Theater', 'Chase', 'Android', 'Dynamic']) {
    const state = createEffectSimState(30)
    let pixels = []
    for (let s = 0; s < 5; s++) {
      pixels = stepEffectFrame(state, {
        effectName: name,
        paletteId: 9,
        speed: 140,
        intensity: 180,
        primaryRgb: [255, 100, 30],
      }, 32)
    }
    assert.ok(hasSpatialVariance(pixels), `effect "${name}" should vary spatially across pixels`)
  }
})

test('stepEffectFrame is frame-rate consistent across dtMs intervals', () => {
  const s1 = createEffectSimState(16)
  const s2 = createEffectSimState(16)
  const cfg = { effectName: 'Rainbow', speed: 128, intensity: 128 }

  stepEffectFrame(s1, cfg, 16.67)
  stepEffectFrame(s1, cfg, 16.67)
  stepEffectFrame(s2, cfg, 33.34)

  assert.ok(Math.abs(s1.frame - s2.frame) < 1e-6, `expected equal frame progress: ${s1.frame} vs ${s2.frame}`)
})

test('allocateSegmentPixels sums strictly to totalPixels across single, ranged, and even splits', () => {
  const single = allocateSegmentPixels([{ id: 0 }], 24)
  assert.equal(single.length, 1)
  assert.equal(single[0].offset, 0)
  assert.equal(single[0].count, 24)

  const ranged = allocateSegmentPixels([
    { id: 0, start: 0, stop: 30 },
    { id: 1, start: 30, stop: 90 },
    { id: 2, start: 90, stop: 120 },
  ], 40)
  assert.equal(ranged.reduce((s, e) => s + e.count, 0), 40)
  assert.equal(ranged[0].offset, 0)
  assert.equal(ranged[1].offset, ranged[0].count)
  assert.equal(ranged[2].offset, ranged[0].count + ranged[1].count)
  assert.ok(ranged[1].count > ranged[0].count, 'larger segment should receive more pixels')

  const even = allocateSegmentPixels([{ id: 0 }, { id: 1 }, { id: 2 }], 26)
  assert.equal(even.reduce((s, e) => s + e.count, 0), 26)
  assert.deepEqual(even.map((e) => e.count), [9, 9, 8])
})

test('WLED_DEFAULT_PALETTES covers built-in palette IDs 0..19', () => {
  assert.equal(WLED_DEFAULT_PALETTES.length, 20)
  for (let i = 0; i < 20; i++) {
    assert.equal(WLED_DEFAULT_PALETTES[i].id, i)
    assert.ok(typeof WLED_DEFAULT_PALETTES[i].name === 'string' && WLED_DEFAULT_PALETTES[i].name.length > 0)
  }
})
