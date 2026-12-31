import { extractDominantColor, blendColors, hexToRgb } from './colors.js'

export const BACKGROUND_TYPES = [
  { id: 'none', label: 'None' },
  { id: 'pattern', label: 'Pattern' },
  { id: 'wallpaper', label: 'Wallpaper' },
]

export const PATTERN_OPTIONS = [
  { id: 'aurora', label: 'Aurora' },
  { id: 'stripes', label: 'Diagonal stripes' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'matrix', label: 'Matrix rain' },
  { id: 'shapes', label: 'Shapes' },
  { id: 'waves', label: 'Waves' },
]

export const BACKGROUND_PATTERNS = [
  { id: 'none', label: 'None' },
  { id: 'wallpaper', label: 'Custom wallpaper' },
  ...PATTERN_OPTIONS,
]

export function getBackgroundType(background) {
  const pattern = background?.pattern
  if (!pattern || pattern === 'none') return 'none'
  if (pattern === 'wallpaper') return 'wallpaper'
  return 'pattern'
}

export const BACKGROUND_MODES = [
  { id: 'custom', label: 'Custom color' },
  { id: 'device', label: 'Follow a device' },
  { id: 'group', label: 'Follow a group' },
]

export const WALLPAPER_FIT_MODES = [
  { id: 'cover', label: 'Fill' },
  { id: 'contain', label: 'Fit' },
  { id: 'stretch', label: 'Stretch' },
  { id: 'center', label: 'Center' },
  { id: 'tile', label: 'Tile' },
]

export const WALLPAPER_POSITIONS = [
  { id: 'center', label: 'Center' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
]

export const DEFAULT_BACKGROUND = {
  pattern: 'none',
  mode: 'custom',
  color: '#8b5cf6',
  targetId: null,
  wallpaperUrl: null,
  wallpaperFit: 'cover',
  wallpaperPosition: 'center',
  wallpaperOpacity: 0.35,
  wallpaperBlur: 0,
}

/**
 * Resolve the pattern tint. Custom mode uses the picked color; device and
 * group modes track live light output and fall back to the picked color
 * while the target is missing or dark.
 */
export function resolveBackgroundColor(prefs, { devices = [], groups = [] } = {}) {
  const fallback = typeof prefs?.color === 'string' && prefs.color ? prefs.color : DEFAULT_BACKGROUND.color
  if (prefs?.mode === 'device' && prefs?.targetId) {
    const dev = (devices ?? []).find(d => d.id === prefs.targetId)
    return extractDominantColor(dev?.liveState) ?? fallback
  }
  if (prefs?.mode === 'group' && prefs?.targetId) {
    const grp = (groups ?? []).find(g => g.id === prefs.targetId)
    const memberColors = (grp?.device_ids ?? [])
      .map(id => (devices ?? []).find(d => d.id === id))
      .map(d => extractDominantColor(d?.liveState))
      .filter(Boolean)
    return blendColors(memberColors) ?? fallback
  }
  return fallback
}

export function withAlpha(hex, alpha) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function buildWallpaperStyle({
  url,
  fit = 'cover',
  position = 'center',
  opacity = 0.35,
  blur = 0,
} = {}) {
  if (!url) return {}
  const clampedOpacity = Number.isFinite(Number(opacity))
    ? Math.max(0.05, Math.min(1, Number(opacity)))
    : 0.35
  const clampedBlur = Number.isFinite(Number(blur))
    ? Math.max(0, Math.min(24, Number(blur)))
    : 0

  let backgroundSize = 'cover'
  let backgroundRepeat = 'no-repeat'
  let backgroundPosition = position || 'center'

  switch (fit) {
    case 'contain':
      backgroundSize = 'contain'
      break
    case 'stretch':
      backgroundSize = '100% 100%'
      backgroundPosition = 'center'
      break
    case 'center':
      backgroundSize = 'auto'
      break
    case 'tile':
      backgroundSize = 'auto'
      backgroundRepeat = 'repeat'
      backgroundPosition = 'top left'
      break
    case 'cover':
    default:
      backgroundSize = 'cover'
      break
  }

  return {
    backgroundImage: `url("${String(url).replace(/"/g, '\\"')}")`,
    backgroundSize,
    backgroundRepeat,
    backgroundPosition,
    opacity: clampedOpacity,
    filter: clampedBlur > 0 ? `blur(${clampedBlur}px)` : 'none',
    transform: clampedBlur > 0 ? 'scale(1.04)' : 'none',
  }
}
