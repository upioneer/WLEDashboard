import test from 'node:test'
import assert from 'node:assert/strict'
import { computeOpticalLayout, normalizeLedDensity, DEFAULT_LED_DENSITY } from './opticalDensity.js'

test('normalizeLedDensity falls back to 60 for invalid inputs and clamps extremes', () => {
  assert.equal(normalizeLedDensity(undefined), DEFAULT_LED_DENSITY)
  assert.equal(normalizeLedDensity(null), DEFAULT_LED_DENSITY)
  assert.equal(normalizeLedDensity(0), DEFAULT_LED_DENSITY)
  assert.equal(normalizeLedDensity(-30), DEFAULT_LED_DENSITY)
  assert.equal(normalizeLedDensity('invalid'), DEFAULT_LED_DENSITY)
  assert.equal(normalizeLedDensity(5), 10)
  assert.equal(normalizeLedDensity(1000), 720)
  assert.equal(normalizeLedDensity(60), 60)
})

test('computeOpticalLayout distinguishes 30/m, 60/m, 96/m, and 144/m monotonically', () => {
  for (const [isHero, width] of [[false, 280], [true, 520]]) {
    const l30 = computeOpticalLayout(30, { isHero, width })
    const l60 = computeOpticalLayout(60, { isHero, width })
    const l96 = computeOpticalLayout(96, { isHero, width })
    const l144 = computeOpticalLayout(144, { isHero, width })

    assert.equal(l30.mode, 'discrete')
    assert.equal(l60.mode, 'discrete')
    assert.equal(l96.mode, 'discrete')
    assert.equal(l144.mode, 'discrete')

    assert.ok(l30.dots < l60.dots, '60/m must show more diodes than 30/m')
    assert.ok(l60.dots < l96.dots, '96/m must show more diodes than 60/m')
    assert.ok(l96.dots < l144.dots, '144/m must show more diodes than 96/m')

    assert.ok(l30.gap > l60.gap, '30/m must have wider gap than 60/m')
    assert.ok(l30.glowFactor < l60.glowFactor, '60/m must bleed more glow than 30/m')
    assert.ok(l60.glowFactor < l144.glowFactor, '144/m must bleed more glow than 60/m')
  }
})

test('computeOpticalLayout switches to seamless COB mode at >= 160/m', () => {
  for (const density of [160, 300, 480, 720]) {
    const layout = computeOpticalLayout(density, { isHero: false, width: 280 })
    assert.equal(layout.mode, 'seamless')
    assert.equal(layout.gap, 0)
    assert.equal(layout.ledWidth, 280)
    assert.equal(layout.glowFactor, 1)
  }
})
