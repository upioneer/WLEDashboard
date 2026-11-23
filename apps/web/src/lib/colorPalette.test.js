import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_QUICK_PALETTE,
  MAX_RECENT_CUSTOM_COLORS,
  normalizeHex,
  sanitizeQuickPalette,
  isDefaultQuickPalette,
  updatePaletteSlotValue,
  recordRecentCustomColor,
  isCustomColorOutsidePalette,
} from './colorPalette.js'

test('normalizeHex normalizes valid 6-digit colors and rejects invalid values', () => {
  assert.equal(normalizeHex('#2DD4BF'), '#2dd4bf')
  assert.equal(normalizeHex('  14B8A6 '), '#14b8a6')
  assert.equal(normalizeHex('#fff'), null)
  assert.equal(normalizeHex('not-hex'), null)
  assert.equal(normalizeHex(null), null)
})

test('sanitizeQuickPalette preserves valid slots and falls back per invalid slot', () => {
  const mixed = sanitizeQuickPalette(['#AABBCC', 'bad', null, '#112233'])
  assert.equal(mixed.length, 6)
  assert.equal(mixed[0], '#aabbcc')
  assert.equal(mixed[1], DEFAULT_QUICK_PALETTE[1])
  assert.equal(mixed[2], DEFAULT_QUICK_PALETTE[2])
  assert.equal(mixed[3], '#112233')
  assert.equal(mixed[4], DEFAULT_QUICK_PALETTE[4])
  assert.equal(mixed[5], DEFAULT_QUICK_PALETTE[5])
})

test('updatePaletteSlotValue and isDefaultQuickPalette track customizations cleanly', () => {
  assert.equal(isDefaultQuickPalette(DEFAULT_QUICK_PALETTE), true)
  const edited = updatePaletteSlotValue(DEFAULT_QUICK_PALETTE, 2, '#EC4899')
  assert.equal(edited[2], '#ec4899')
  assert.equal(isDefaultQuickPalette(edited), false)

  // Invalid slot index leaves list sanitized and unchanged
  assert.deepEqual(updatePaletteSlotValue(edited, 9, '#000000'), edited)
  assert.deepEqual(updatePaletteSlotValue(edited, 1, 'bad'), edited)
})

test('recordRecentCustomColor deduplicates case-insensitively and caps at MAX_RECENT_CUSTOM_COLORS', () => {
  let recent = []
  const inputs = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666']
  for (const hex of inputs) {
    recent = recordRecentCustomColor(recent, hex)
  }
  assert.equal(recent.length, MAX_RECENT_CUSTOM_COLORS)
  assert.deepEqual(recent, ['#666666', '#555555', '#444444', '#333333', '#222222'])

  // Re-recording an existing entry promotes it to index 0 without creating duplicates
  recent = recordRecentCustomColor(recent, '#333333')
  assert.equal(recent.length, MAX_RECENT_CUSTOM_COLORS)
  assert.deepEqual(recent, ['#333333', '#666666', '#555555', '#444444', '#222222'])
})

test('isCustomColorOutsidePalette identifies non-preset custom colors accurately', () => {
  assert.equal(isCustomColorOutsidePalette('#FF9329', DEFAULT_QUICK_PALETTE), false)
  assert.equal(isCustomColorOutsidePalette('#2dd4bf', DEFAULT_QUICK_PALETTE), true)
  assert.equal(isCustomColorOutsidePalette('invalid', DEFAULT_QUICK_PALETTE), false)
})
