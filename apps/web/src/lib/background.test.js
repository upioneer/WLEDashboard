import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BACKGROUND_TYPES,
  PATTERN_OPTIONS,
  BACKGROUND_PATTERNS,
  BACKGROUND_MODES,
  WALLPAPER_FIT_MODES,
  WALLPAPER_POSITIONS,
  DEFAULT_BACKGROUND,
  getBackgroundType,
  resolveBackgroundColor,
  withAlpha,
  buildWallpaperStyle,
} from './background.js'

test('pattern and mode catalogs are unique and stable', () => {
  const ids = BACKGROUND_PATTERNS.map(p => p.id)
  assert.deepEqual(ids, ['none', 'wallpaper', 'aurora', 'stripes', 'dots', 'grid', 'matrix', 'shapes', 'waves'])
  assert.deepEqual(BACKGROUND_TYPES.map(t => t.id), ['none', 'pattern', 'wallpaper'])
  assert.deepEqual(PATTERN_OPTIONS.map(p => p.id), ['aurora', 'stripes', 'dots', 'grid', 'matrix', 'shapes', 'waves'])
  assert.deepEqual(BACKGROUND_MODES.map(m => m.id), ['custom', 'device', 'group'])
  assert.deepEqual(WALLPAPER_FIT_MODES.map(m => m.id), ['cover', 'contain', 'stretch', 'center', 'tile'])
  assert.deepEqual(WALLPAPER_POSITIONS.map(p => p.id), ['center', 'top', 'bottom', 'left', 'right'])
  assert.equal(getBackgroundType({ pattern: 'none' }), 'none')
  assert.equal(getBackgroundType({ pattern: 'wallpaper' }), 'wallpaper')
  assert.equal(getBackgroundType({ pattern: 'aurora' }), 'pattern')
  assert.equal(getBackgroundType(null), 'none')
  assert.equal(DEFAULT_BACKGROUND.pattern, 'none')
  assert.equal(DEFAULT_BACKGROUND.wallpaperFit, 'cover')
  assert.equal(DEFAULT_BACKGROUND.wallpaperPosition, 'center')
})

test('custom mode returns the picked color', () => {
  assert.equal(resolveBackgroundColor({ mode: 'custom', color: '#ff0000' }), '#ff0000')
  assert.equal(resolveBackgroundColor(null), '#8b5cf6')
  assert.equal(resolveBackgroundColor({}), '#8b5cf6')
})

test('device mode tracks live output with fallback', () => {
  const devices = [
    { id: 'a', liveState: { seg: [{ col: [[0, 255, 0]] }] } },
    { id: 'b', liveState: null },
  ]
  assert.equal(
    resolveBackgroundColor({ mode: 'device', targetId: 'a', color: '#111111' }, { devices }),
    '#00ff00'
  )
  assert.equal(
    resolveBackgroundColor({ mode: 'device', targetId: 'b', color: '#111111' }, { devices }),
    '#111111'
  )
  assert.equal(
    resolveBackgroundColor({ mode: 'device', targetId: 'missing', color: '#111111' }, { devices }),
    '#111111'
  )
})

test('group mode blends member colors with fallback', () => {
  const devices = [
    { id: 'a', liveState: { seg: [{ col: [[255, 0, 0]] }] } },
    { id: 'b', liveState: { seg: [{ col: [[0, 0, 255]] }] } },
  ]
  const groups = [{ id: 'g', device_ids: ['a', 'b'] }]
  assert.equal(
    resolveBackgroundColor({ mode: 'group', targetId: 'g', color: '#111111' }, { devices, groups }),
    '#800080'
  )
  assert.equal(
    resolveBackgroundColor({ mode: 'group', targetId: 'missing', color: '#111111' }, { devices, groups }),
    '#111111'
  )
  assert.equal(
    resolveBackgroundColor({ mode: 'group', targetId: 'g', color: '#111111' }, { devices: [], groups }),
    '#111111'
  )
})

test('withAlpha formats rgba tints', () => {
  assert.equal(withAlpha('#ff0000', 0.1), 'rgba(255, 0, 0, 0.1)')
  assert.equal(withAlpha('#8b5cf6', 0.06), 'rgba(139, 92, 246, 0.06)')
})

test('buildWallpaperStyle supports all 5 fit modes and clamps opacity/blur', () => {
  const url = '/api/settings/wallpaper?v=123'
  assert.deepEqual(buildWallpaperStyle({ url: null }), {})

  const cover = buildWallpaperStyle({ url, fit: 'cover', position: 'top', opacity: 0.5, blur: 8 })
  assert.equal(cover.backgroundSize, 'cover')
  assert.equal(cover.backgroundRepeat, 'no-repeat')
  assert.equal(cover.backgroundPosition, 'top')
  assert.equal(cover.opacity, 0.5)
  assert.equal(cover.filter, 'blur(8px)')
  assert.equal(cover.transform, 'scale(1.04)')

  assert.equal(buildWallpaperStyle({ url, fit: 'contain' }).backgroundSize, 'contain')
  assert.equal(buildWallpaperStyle({ url, fit: 'stretch' }).backgroundSize, '100% 100%')
  assert.equal(buildWallpaperStyle({ url, fit: 'center' }).backgroundSize, 'auto')

  const tile = buildWallpaperStyle({ url, fit: 'tile', opacity: 2, blur: 50 })
  assert.equal(tile.backgroundRepeat, 'repeat')
  assert.equal(tile.backgroundPosition, 'top left')
  assert.equal(tile.opacity, 1)
  assert.equal(tile.filter, 'blur(24px)')
})
