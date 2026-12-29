/**
 * Pure, DOM-free WLED effect and palette simulation engine.
 * Shared by Studio's PixelStripCanvas and Dashboard's DeviceOpticalBar.
 */

export const WLED_DEFAULT_EFFECT_NAMES = [
  'Solid',
  'Blink',
  'Breathe',
  'Wipe',
  'Wipe Random',
  'Random Colors',
  'Sweep',
  'Dynamic',
  'Colorloop',
  'Rainbow',
  'Scan',
  'Dual Scan',
  'Fade',
  'Theater',
  'Theater Rainbow',
  'Running',
  'Saw',
  'Twinkle',
  'Dissolve',
  'Sparkle',
  'Sparkle Dark',
  'Sparkle+',
  'Strobe',
  'Strobe Rainbow',
  'Mega Strobe',
  'Blink Rainbow',
  'Android',
  'Chase',
  'Chase Random',
  'Chase Rainbow',
  'Chase Flash',
  'Chase Flash Random',
  'Chase Rainbow Flash',
  'Chase Blackout',
  'Chaser Flash',
  'Fireworks',
  'Fireworks Random',
  'Merry Christmas',
  'Fire 2012',
  'Flicker',
  'Pacifica',
  'Candle',
  'Lightning',
  'ICU',
  'Multi Comet',
  'Dual Scanner',
  'Stream',
  'Glitter',
  'Sunrise',
  'Colorwaves',
]

export const WLED_DEFAULT_PALETTES = [
  { id: 0, name: 'Default / Current' },
  { id: 1, name: 'Random Cycle' },
  { id: 2, name: 'Primary Color' },
  { id: 3, name: 'Based on Primary' },
  { id: 4, name: 'Set Colors' },
  { id: 5, name: 'Based on Set' },
  { id: 6, name: 'Party' },
  { id: 7, name: 'Cloud' },
  { id: 8, name: 'Lava' },
  { id: 9, name: 'Ocean' },
  { id: 10, name: 'Forest' },
  { id: 11, name: 'Rainbow' },
  { id: 12, name: 'Rainbow Bands' },
  { id: 13, name: 'Sunset' },
  { id: 14, name: 'Rivendell' },
  { id: 15, name: 'Breeze' },
  { id: 16, name: 'Ocean Breeze' },
  { id: 17, name: 'Atlantic' },
  { id: 18, name: 'Cyberpunk' },
  { id: 19, name: 'Amber Glow' },
]

const CANONICAL_EFFECT_LOOKUP = new Map(
  WLED_DEFAULT_EFFECT_NAMES.map((name) => [name.toLowerCase(), name])
)

const EFFECT_ALIASES = new Map([
  ['rainbow cycle', 'Rainbow'],
  ['fire flicker', 'Flicker'],
  ['candle multi', 'Candle'],
  ['theater chase', 'Theater'],
  ['theater chase rainbow', 'Theater Rainbow'],
  ['scanner', 'Scan'],
  ['scanner dual', 'Dual Scan'],
  ['chase 2', 'Chase'],
  ['chase 3', 'Chase'],
  ['comet', 'Chase'],
  ['meteor', 'Chase'],
  ['meteor smooth', 'Chase'],
  ['fireworks 1d', 'Fireworks'],
  ['fireworks starburst', 'Fireworks'],
  ['twinkleup', 'Twinkle'],
  ['twinklefox', 'Twinkle'],
  ['twinklecat', 'Twinkle'],
  ['running 2', 'Running'],
  ['running dual', 'Running'],
  ['wipe rev', 'Wipe'],
  ['flow', 'Colorwaves'],
  ['plasma', 'Colorwaves'],
  ['aurora', 'Colorwaves'],
  ['lake', 'Colorwaves'],
])

const EFFECT_INDEX_PLACEHOLDER_RE = /^Effect \d+$/i

export function normalizeEffectName(effectName, effectIndex = 0) {
  const trimmed = typeof effectName === 'string' ? effectName.trim() : ''
  const idx = Number(effectIndex)
  const fallback = Number.isInteger(idx) && idx >= 0 && idx < WLED_DEFAULT_EFFECT_NAMES.length
    ? WLED_DEFAULT_EFFECT_NAMES[idx]
    : (idx === 0 ? 'Solid' : '')

  if (!trimmed || EFFECT_INDEX_PLACEHOLDER_RE.test(trimmed)) {
    return fallback || 'Solid'
  }

  const key = trimmed.toLowerCase()
  if (CANONICAL_EFFECT_LOOKUP.has(key)) {
    return CANONICAL_EFFECT_LOOKUP.get(key)
  }
  if (EFFECT_ALIASES.has(key)) {
    return EFFECT_ALIASES.get(key)
  }
  return trimmed
}

export function isEffectAnimated(effectName, effectIndex = 0) {
  const normalized = normalizeEffectName(effectName, effectIndex)
  return !(normalized === 'Solid' && Number(effectIndex ?? 0) === 0)
}

function isNonBlackRgb(rgb) {
  return Array.isArray(rgb) && rgb.length >= 3 && (rgb[0] > 0 || rgb[1] > 0 || rgb[2] > 0)
}

function clampByte(v) {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(255, Math.round(v)))
}

function clampAlpha(v) {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

function lerpColor(c1, c2, t) {
  const clampT = Math.max(0, Math.min(1, t))
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * clampT),
    Math.round(c1[1] + (c2[1] - c1[1]) * clampT),
    Math.round(c1[2] + (c2[2] - c1[2]) * clampT),
  ]
}

function hueToRgb(p, q, t) {
  let tempT = t
  if (tempT < 0) tempT += 1
  if (tempT > 1) tempT -= 1
  if (tempT < 1 / 6) return p + (q - p) * 6 * tempT
  if (tempT < 1 / 2) return q
  if (tempT < 2 / 3) return p + (q - p) * (2 / 3 - tempT) * 6
  return p
}

export function hslToRgb(h, s, l) {
  const normH = ((h % 1) + 1) % 1
  let r, g, b
  if (s === 0) {
    r = g = b = l
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    r = hueToRgb(p, q, normH + 1 / 3)
    g = hueToRgb(p, q, normH)
    b = hueToRgb(p, q, normH - 1 / 3)
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)]
}

export function samplePalette(
  paletteId,
  pos,
  primaryRgb = [255, 136, 68],
  secondaryRgb = [0, 0, 0],
  tertiaryRgb = [0, 0, 0]
) {
  const p = ((pos % 1) + 1) % 1
  const palId = Number(paletteId) || 0

  switch (palId) {
    case 1: { // Random Cycle
      return hslToRgb(p, 0.9, 0.55)
    }
    case 3: { // Based on Primary
      const target = isNonBlackRgb(secondaryRgb)
        ? secondaryRgb
        : [Math.round(primaryRgb[0] * 0.25), Math.round(primaryRgb[1] * 0.25), Math.round(primaryRgb[2] * 0.25)]
      const wave = p < 0.5 ? p * 2 : (1 - p) * 2
      return lerpColor(primaryRgb, target, wave)
    }
    case 4: // Set Colors
    case 5: { // Based on Set
      const stops = [primaryRgb]
      if (isNonBlackRgb(secondaryRgb)) stops.push(secondaryRgb)
      if (isNonBlackRgb(tertiaryRgb)) stops.push(tertiaryRgb)
      if (stops.length === 1) return primaryRgb
      const scaled = p * stops.length
      const idx = Math.min(stops.length - 1, Math.floor(scaled))
      const next = (idx + 1) % stops.length
      return lerpColor(stops[idx], stops[next], scaled - idx)
    }
    case 6: { // Party
      return hslToRgb(p, 1.0, 0.55)
    }
    case 7: { // Cloud
      if (p < 0.5) return lerpColor([255, 255, 255], [130, 200, 255], p * 2)
      return lerpColor([130, 200, 255], [40, 120, 220], (p - 0.5) * 2)
    }
    case 8: { // Lava
      if (p < 0.33) return lerpColor([25, 0, 0], [220, 20, 0], p / 0.33)
      if (p < 0.66) return lerpColor([220, 20, 0], [255, 120, 0], (p - 0.33) / 0.33)
      return lerpColor([255, 120, 0], [255, 240, 50], (p - 0.66) / 0.34)
    }
    case 9: { // Ocean
      if (p < 0.4) return lerpColor([5, 15, 60], [10, 80, 180], p / 0.4)
      if (p < 0.8) return lerpColor([10, 80, 180], [0, 220, 220], (p - 0.4) / 0.4)
      return lerpColor([0, 220, 220], [230, 255, 255], (p - 0.8) / 0.2)
    }
    case 10: { // Forest
      if (p < 0.5) return lerpColor([10, 50, 15], [30, 160, 45], p * 2)
      return lerpColor([30, 160, 45], [160, 230, 50], (p - 0.5) * 2)
    }
    case 11: // Rainbow
    case 12: { // Rainbow Bands
      return hslToRgb(p, 0.95, 0.55)
    }
    case 13: { // Sunset
      if (p < 0.33) return lerpColor([60, 10, 90], [200, 20, 110], p / 0.33)
      if (p < 0.66) return lerpColor([200, 20, 110], [255, 90, 20], (p - 0.33) / 0.33)
      return lerpColor([255, 90, 20], [255, 200, 40], (p - 0.66) / 0.34)
    }
    case 14: { // Rivendell
      if (p < 0.5) return lerpColor([28, 72, 46], [58, 128, 108], p * 2)
      return lerpColor([58, 128, 108], [198, 166, 92], (p - 0.5) * 2)
    }
    case 15: { // Breeze
      if (p < 0.5) return lerpColor([32, 138, 168], [88, 208, 214], p * 2)
      return lerpColor([88, 208, 214], [206, 245, 250], (p - 0.5) * 2)
    }
    case 16: { // Ocean Breeze
      if (p < 0.5) return lerpColor([10, 56, 132], [18, 166, 198], p * 2)
      return lerpColor([18, 166, 198], [205, 248, 245], (p - 0.5) * 2)
    }
    case 17: { // Atlantic
      if (p < 0.5) return lerpColor([8, 26, 78], [28, 112, 166], p * 2)
      return lerpColor([28, 112, 166], [176, 224, 240], (p - 0.5) * 2)
    }
    case 18: { // Cyberpunk
      if (p < 0.5) return lerpColor([255, 0, 128], [140, 0, 255], p * 2)
      return lerpColor([140, 0, 255], [0, 240, 255], (p - 0.5) * 2)
    }
    case 19: { // Amber Glow
      if (p < 0.5) return lerpColor([180, 50, 0], [255, 140, 0], p * 2)
      return lerpColor([255, 140, 0], [255, 220, 80], (p - 0.5) * 2)
    }
    default:
      return primaryRgb
  }
}

export function createEffectSimState(pixelCount) {
  const count = Math.max(1, Math.round(pixelCount))
  return {
    pixelCount: count,
    frame: 0,
    elapsedMs: 0,
    dynamicLastRoll: 0,
    dynamicHues: Array.from({ length: count }, () => Math.random() * 360),
    androidStart: 0,
    androidSize: 2,
    androidDir: 1,
    chaseAux0: Math.random() * 360,
    chaseAux1: Math.random() * 360,
    chaseLastA: 0,
    pixels: Array.from({ length: count }, () => [0, 0, 0, 1]),
  }
}

const ANDROID_MULTI_PALETTES = new Set([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])

export function stepEffectFrame(state, config = {}, dtMs = 16.67) {
  const {
    effectName = 'Solid',
    effectIndex = 0,
    paletteId = 0,
    speed = 128,
    intensity = 128,
    primaryRgb = [255, 136, 68],
    secondaryRgb = [0, 0, 0],
    tertiaryRgb = [0, 0, 0],
  } = config

  const activeEffectName = normalizeEffectName(effectName, effectIndex)
  const pixelCount = state.pixelCount
  const [baseR, baseG, baseB] = primaryRgb

  const safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 16.67
  const dtScale = Math.max(0.25, Math.min(4, safeDt / 16.67))
  const speedMult = Math.max(0.05, (speed / 128) * 0.8) * dtScale
  state.frame += speedMult
  state.elapsedMs += safeDt
  const frame = state.frame

  const intFact = Math.max(0, Math.min(1, intensity / 255))

  if (activeEffectName === 'Dynamic' && speed > 0) {
    const rollInterval = 50 + (255 - speed) * 15
    if (state.elapsedMs - state.dynamicLastRoll >= rollInterval) {
      state.dynamicLastRoll = state.elapsedMs
      for (let h = 0; h < pixelCount; h++) {
        if (Math.random() <= intFact) state.dynamicHues[h] = Math.random() * 360
      }
    }
  }

  if (activeEffectName === 'Android') {
    const maxSize = Math.max(Math.min(4, pixelCount), (intensity / 255) * pixelCount)
    const step = Math.max(0.04, (speed / 255) * 0.9) * dtScale
    state.androidStart = (state.androidStart + step) % pixelCount
    state.androidSize += state.androidDir * step * 0.4
    if (state.androidSize >= maxSize) {
      state.androidSize = maxSize
      state.androidDir = -1
    }
    if (state.androidSize <= Math.min(2, pixelCount)) {
      state.androidSize = Math.min(2, pixelCount)
      state.androidDir = 1
    }
  }

  if (activeEffectName === 'Chase Random') {
    const aNow = (frame * 0.65) % pixelCount
    if (aNow < state.chaseLastA) {
      state.chaseAux1 = state.chaseAux0
      state.chaseAux0 = Math.random() * 360
    }
    state.chaseLastA = aNow
  }

  const maxIdx = Math.max(1, pixelCount - 1)
  const scaleFactor = pixelCount / 60

  for (let i = 0; i < pixelCount; i++) {
    const [palR, palG, palB] = samplePalette(
      paletteId,
      (i / pixelCount) + (frame * 0.003),
      primaryRgb,
      secondaryRgb,
      tertiaryRgb
    )

    let r = palR
    let g = palG
    let b = palB
    let alpha = 1

    switch (activeEffectName) {
      case 'Solid': {
        alpha = 1
        break
      }
      case 'Blink': {
        const period = Math.max(6, 50 - (speed / 255) * 38)
        alpha = (frame % period) < (period * 0.5) ? 1 : 0.04
        break
      }
      case 'Breathe': {
        const brVal = (Math.sin(frame * 0.06) + 1) / 2
        alpha = 0.05 + 0.95 * Math.pow(brVal, 1.6)
        break
      }
      case 'Wipe': {
        const progress = (frame % 70) / 70
        alpha = (i / pixelCount) <= progress ? 1 : 0.05
        break
      }
      case 'Wipe Random': {
        const pass = Math.floor(frame / 70)
        const progress = (frame % 70) / 70
        const wipeHue = (pass * 77) % 360
        ;[r, g, b] = hslToRgb(wipeHue / 360, 0.95, 0.55)
        alpha = (i / pixelCount) <= progress ? 1 : 0.05
        break
      }
      case 'Random Colors': {
        const pSeed = Math.sin(i * 12.9898 + Math.floor(frame * 0.05) * 43.23)
        const rHue = Math.abs(Math.sin(pSeed) * 360)
        ;[r, g, b] = hslToRgb(rHue / 360, 0.9, 0.55)
        alpha = 0.9
        break
      }
      case 'Sweep': {
        const sweepPos = ((Math.sin(frame * 0.05) + 1) / 2) * pixelCount
        const dist = Math.abs(i - sweepPos)
        const beamWidth = Math.max(1.5, (3 + intFact * 8) * scaleFactor)
        alpha = Math.max(0.06, 1 - dist / beamWidth)
        break
      }
      case 'Dynamic': {
        ;[r, g, b] = hslToRgb(state.dynamicHues[i] / 360, 0.95, 0.55)
        alpha = 1
        break
      }
      case 'Colorloop': {
        const loopHue = (frame * 1.5) % 360
        ;[r, g, b] = hslToRgb(loopHue / 360, 0.9, 0.55)
        alpha = 1
        break
      }
      case 'Rainbow': {
        const rHue = ((i / pixelCount) * 360 + frame * 2.5) % 360
        ;[r, g, b] = hslToRgb(rHue / 360, 0.95, 0.55)
        alpha = 1
        break
      }
      case 'Scan': {
        const scanPos = ((Math.sin(frame * 0.06) + 1) / 2) * maxIdx
        const sDist = Math.abs(i - scanPos)
        const beam = Math.max(1.2, (2 + intFact * 4) * scaleFactor)
        alpha = Math.max(0.04, 1 - sDist / beam)
        break
      }
      case 'Dual Scan': {
        const pA = ((Math.sin(frame * 0.06) + 1) / 2) * maxIdx
        const pB = maxIdx - pA
        const dA = Math.abs(i - pA)
        const dB = Math.abs(i - pB)
        const beam = Math.max(1.2, 3.5 * scaleFactor)
        alpha = Math.max(0.04, Math.max(1 - dA / beam, 1 - dB / beam))
        break
      }
      case 'Fade': {
        const fVal = (Math.sin(frame * 0.04) + 1) / 2
        alpha = Math.max(0.03, fVal)
        break
      }
      case 'Theater': {
        const tStep = Math.floor(frame * 0.3) % 3
        alpha = (i + tStep) % 3 === 0 ? 1 : 0.06
        break
      }
      case 'Theater Rainbow': {
        const tStep = Math.floor(frame * 0.3) % 3
        const trHue = ((i / pixelCount) * 360 + frame * 2) % 360
        ;[r, g, b] = hslToRgb(trHue / 360, 0.95, 0.55)
        alpha = (i + tStep) % 3 === 0 ? 1 : 0.06
        break
      }
      case 'Running': {
        const waves = Math.max(1, (pixelCount * (intensity >> 2)) / 256)
        const runVal = Math.sin((i / pixelCount) * waves * Math.PI * 2 - frame * 0.15)
        alpha = 0.08 + 0.92 * ((runVal + 1) / 2)
        break
      }
      case 'Saw': {
        const sawPeriod = Math.max(4, (256 / Math.max(1, intensity >> 2)) * scaleFactor)
        const sawPos = (((i - frame * 0.5 * scaleFactor) % sawPeriod) + sawPeriod) % sawPeriod
        alpha = 0.05 + 0.95 * (sawPos / sawPeriod)
        break
      }
      case 'Twinkle': {
        const twThresh = 0.85 - intFact * 0.4
        const twPhase = Math.sin(i * 19.3 + frame * 0.15)
        alpha = twPhase > twThresh ? (twPhase - twThresh) / Math.max(0.01, 1 - twThresh) : 0.05
        break
      }
      case 'Dissolve': {
        const dHash = Math.abs(Math.sin(i * 91.3 + Math.floor(frame * 0.06) * 7.7) * 10000) % 1
        alpha = dHash > 0.4 ? (Math.sin(frame * 0.2 + i) + 1) / 2 : 0.05
        break
      }
      case 'Sparkle': {
        const spk = Math.sin(i * 47.1 + frame * 0.9)
        if (spk > (0.98 - intFact * 0.06)) {
          r = 255; g = 255; b = 255; alpha = 1
        } else {
          alpha = 0.25
        }
        break
      }
      case 'Sparkle Dark': {
        const spkDark = Math.sin(i * 47.1 + frame * 0.9)
        alpha = spkDark > (0.97 - intFact * 0.05) ? 0.05 : 1
        break
      }
      case 'Sparkle+': {
        const spkP = Math.sin(i * 23.4 + frame * 0.9)
        if (spkP > 0.9) {
          r = 255; g = 255; b = 255; alpha = 1
        } else if (spkP > 0.6) {
          alpha = 0.75
        } else {
          alpha = 0.12
        }
        break
      }
      case 'Strobe': {
        const strPer = Math.max(6, 42 - (speed / 255) * 34)
        const strOn = (frame % strPer) < 2
        alpha = strOn ? 1 : 0.02
        break
      }
      case 'Strobe Rainbow': {
        const strPer = Math.max(6, 42 - (speed / 255) * 34)
        const strOn = (frame % strPer) < 2
        const bCount = Math.floor(frame / strPer)
        const sHue = (bCount * 55) % 360
        ;[r, g, b] = hslToRgb(sHue / 360, 0.95, 0.6)
        alpha = strOn ? 1 : 0.02
        break
      }
      case 'Mega Strobe': {
        const mPhase = frame % 60
        const isBurst = (mPhase < 26) && (Math.floor(mPhase / 3) % 2 === 0)
        alpha = isBurst ? 1 : 0.02
        break
      }
      case 'Blink Rainbow': {
        const bPer = 32
        const bOn = (frame % bPer) < 16
        const bPass = Math.floor(frame / bPer)
        ;[r, g, b] = hslToRgb(((bPass * 65) % 360) / 360, 0.92, 0.55)
        alpha = bOn ? 1 : 0.04
        break
      }
      case 'Android': {
        const winEnd = state.androidStart + state.androidSize
        const inWindow = state.androidSize >= pixelCount || (winEnd <= pixelCount
          ? (i >= state.androidStart && i < winEnd)
          : (i >= state.androidStart || i < winEnd % pixelCount))
        if (inWindow) {
          r = baseR; g = baseG; b = baseB
          alpha = 1
        } else if (ANDROID_MULTI_PALETTES.has(Number(paletteId) || 0)) {
          ;[r, g, b] = samplePalette(paletteId, i / pixelCount, primaryRgb, secondaryRgb, tertiaryRgb)
          alpha = 1
        } else {
          const target = isNonBlackRgb(secondaryRgb) ? secondaryRgb : [0, 0, 0]
          ;[r, g, b] = lerpColor(primaryRgb, target, i / pixelCount)
          alpha = 1
        }
        break
      }
      case 'Chase': {
        const cHead = (frame * 0.65 * scaleFactor) % pixelCount
        const cDist = (i - cHead + pixelCount) % pixelCount
        const cLen = Math.max(2, (5 + intFact * 12) * scaleFactor)
        alpha = cDist < cLen ? Math.pow(1 - cDist / cLen, 1.8) : 0.04
        break
      }
      case 'Chase Random': {
        const cHead = (frame * 0.65) % pixelCount
        const cDist = (i - cHead + pixelCount) % pixelCount
        const cLen = Math.max(2, (5 + intFact * 12) * scaleFactor)
        if (cDist < cLen) {
          r = baseR; g = baseG; b = baseB
          alpha = Math.pow(1 - cDist / cLen, 1.5)
        } else {
          ;[r, g, b] = hslToRgb((i < cHead ? state.chaseAux0 : state.chaseAux1) / 360, 0.95, 0.55)
          alpha = 0.9
        }
        break
      }
      case 'Chase Rainbow': {
        const cHead = (frame * 0.65 * scaleFactor) % pixelCount
        const cDist = (i - cHead + pixelCount) % pixelCount
        const cLen = Math.max(2, 11 * scaleFactor)
        ;[r, g, b] = hslToRgb((((i / pixelCount) * 420) + frame * 3) / 360, 0.95, 0.55)
        alpha = cDist < cLen ? (1 - cDist / cLen) : 0.04
        break
      }
      case 'Chase Flash': {
        const cHead = (frame * 0.7 * scaleFactor) % pixelCount
        if (cHead > pixelCount - Math.max(1, 3 * scaleFactor)) {
          r = 255; g = 255; b = 255; alpha = 1
        } else {
          const cDist = (i - cHead + pixelCount) % pixelCount
          const cLen = Math.max(2, 8 * scaleFactor)
          alpha = cDist < cLen ? (1 - cDist / cLen) : 0.04
        }
        break
      }
      case 'Chase Flash Random': {
        const cHead = (frame * 0.7 * scaleFactor) % pixelCount
        const cDist = (i - cHead + pixelCount) % pixelCount
        const cLen = Math.max(2, 8 * scaleFactor)
        ;[r, g, b] = hslToRgb(((Math.floor(frame / 60) * 137) % 360) / 360, 0.9, 0.55)
        alpha = cDist < cLen ? (1 - cDist / cLen) : 0.04
        break
      }
      case 'Chase Rainbow Flash': {
        const cHead = (frame * 0.8 * scaleFactor) % pixelCount
        const cDist = (i - cHead + pixelCount) % pixelCount
        const cLen = Math.max(2, 10 * scaleFactor)
        if (Math.floor(cDist) === 0) {
          r = 255; g = 255; b = 255; alpha = 1
        } else if (cDist < cLen) {
          ;[r, g, b] = hslToRgb((((i / pixelCount) * 480) + frame * 2) / 360, 0.95, 0.55)
          alpha = 1 - cDist / cLen
        } else {
          alpha = 0.04
        }
        break
      }
      case 'Chase Blackout': {
        const bHead = (frame * 0.6 * scaleFactor) % pixelCount
        const bDist = (i - bHead + pixelCount) % pixelCount
        const bLen = Math.max(2, 7 * scaleFactor)
        alpha = bDist < bLen ? (bDist / bLen) * 0.9 : 1
        break
      }
      case 'Chaser Flash': {
        const stepSize = Math.max(3, Math.round(10 * scaleFactor))
        const chPos = (frame * 0.9) % stepSize
        alpha = (i % stepSize === Math.floor(chPos)) ? 1 : 0.05
        break
      }
      case 'Fireworks': {
        const fCycle = frame % 70
        if (fCycle < 30) {
          const rPos = (fCycle / 30) * pixelCount
          const rDist = Math.abs(i - rPos)
          const rWidth = Math.max(1.2, 3 * scaleFactor)
          alpha = rDist < rWidth ? 1 - rDist / rWidth : 0.04
        } else {
          const exCenter = pixelCount * 0.72
          const exRad = (fCycle - 30) * 0.55 * scaleFactor
          const exDist = Math.abs(i - exCenter)
          const exWidth = Math.max(1.2, 2.5 * scaleFactor)
          if (Math.abs(exDist - exRad) < exWidth) {
            r = 255; g = 210; b = 80
            alpha = Math.max(0.04, 1 - (fCycle - 30) / 40)
          } else {
            alpha = 0.04
          }
        }
        break
      }
      case 'Fireworks Random': {
        const fwCycle = frame % 55
        const pad = Math.min(Math.floor(pixelCount * 0.2), 10)
        const span = Math.max(1, pixelCount - pad * 2)
        const fwCenter = ((Math.floor(frame / 55) * 37) % span) + pad
        const fwRad = fwCycle * 0.5 * scaleFactor
        const fwDist = Math.abs(i - fwCenter)
        const fwWidth = Math.max(1.2, 2.5 * scaleFactor)
        ;[r, g, b] = hslToRgb(((Math.floor(frame / 55) * 89) % 360) / 360, 0.95, 0.6)
        alpha = Math.abs(fwDist - fwRad) < fwWidth ? Math.max(0.04, 1 - fwCycle / 55) : 0.04
        break
      }
      case 'Merry Christmas': {
        const block = Math.max(2, Math.round(4 * scaleFactor))
        const isRed = Math.floor((i + Math.floor(frame * 0.08)) / block) % 2 === 0
        if (isRed) {
          r = 240; g = 15; b = 25
        } else {
          r = 15; g = 215; b = 45
        }
        const mcTw = (Math.sin(i * 7 + frame * 0.2) + 1) / 2
        alpha = 0.35 + 0.65 * mcTw
        break
      }
      case 'Fire 2012': {
        const normPos = i / pixelCount
        const heat = Math.sin(normPos * 15 - frame * 0.15) * 60 + Math.cos(normPos * 24 + frame * 0.08) * 40 + 150
        r = Math.min(255, heat * 1.6)
        g = Math.min(255, Math.max(0, (heat - 80) * 1.8))
        b = Math.min(255, Math.max(0, (heat - 180) * 2))
        alpha = Math.max(0.15, heat / 255)
        break
      }
      case 'Flicker': {
        const normPos = i / pixelCount
        const flk = Math.sin(frame * 0.4 + normPos * 30) * 0.25 + Math.sin(frame * 0.9 + normPos * 66) * 0.25
        alpha = Math.max(0.12, Math.min(1, 0.7 + flk))
        break
      }
      case 'Pacifica': {
        const normPos = i / pixelCount
        const wave1 = Math.sin(normPos * 9 + frame * 0.04)
        const wave2 = Math.cos(normPos * 13.2 - frame * 0.06)
        const swell = (wave1 + wave2 + 2) / 4
        r = Math.round(5 + 20 * swell)
        g = Math.round(80 + 130 * swell)
        b = Math.round(180 + 75 * swell)
        alpha = 0.3 + 0.7 * swell
        break
      }
      case 'Candle': {
        const cFlick = Math.sin(frame * 0.3) * 0.1 + Math.sin(frame * 0.7) * 0.15 + Math.sin(frame * 1.3) * 0.08
        r = 255
        g = Math.round(135 + cFlick * 40)
        b = 15
        alpha = Math.max(0.2, Math.min(1, 0.8 + cFlick))
        break
      }
      case 'Lightning': {
        const lCycle = frame % 110
        const isStrike = lCycle < 18 && (Math.sin(lCycle * 2.5) > 0.2)
        if (isStrike) {
          r = 240; g = 245; b = 255; alpha = 1
        } else {
          alpha = 0.03
        }
        break
      }
      case 'ICU': {
        const eyeGap = Math.max(1, Math.min(3, Math.round(3 * scaleFactor)))
        const eyeSpan = Math.max(1, pixelCount - eyeGap - 1)
        const eyePos = ((Math.sin(frame * 0.03) + 1) / 2) * eyeSpan
        const eyeA = Math.floor(eyePos)
        const eyeB = eyeA + eyeGap
        const isEye = (i === eyeA || i === eyeB)
        const isBlink = Math.sin(frame * 0.05) > 0.88
        if (isEye && !isBlink) {
          r = 0; g = 255; b = 120; alpha = 1
        } else {
          alpha = 0.03
        }
        break
      }
      case 'Multi Comet': {
        let maxA = 0.04
        const cLen = Math.max(2, 8 * scaleFactor)
        for (let c = 0; c < 3; c++) {
          const head = (frame * 0.5 * scaleFactor + c * (pixelCount / 3)) % pixelCount
          const dist = (i - head + pixelCount) % pixelCount
          if (dist < cLen) maxA = Math.max(maxA, 1 - dist / cLen)
        }
        alpha = maxA
        break
      }
      case 'Dual Scanner': {
        const dsA = ((Math.sin(frame * 0.05) + 1) / 2) * maxIdx
        const dsB = maxIdx - dsA
        const d1 = Math.abs(i - dsA)
        const d2 = Math.abs(i - dsB)
        const beam = Math.max(1.2, 4 * scaleFactor)
        alpha = Math.max(0.04, Math.max(1 - d1 / beam, 1 - d2 / beam))
        break
      }
      case 'Stream': {
        const strPos = ((i / pixelCount) * 30 - frame * 0.4) % 6
        alpha = (strPos < 0 ? strPos + 6 : strPos) < 2.5 ? 0.95 : 0.08
        break
      }
      case 'Glitter': {
        const hasGlitter = Math.sin(i * 37.1 + frame * 0.6) > (0.95 - intFact * 0.05)
        if (hasGlitter) {
          r = 255; g = 240; b = 160; alpha = 1
        } else {
          alpha = 0.65
        }
        break
      }
      case 'Sunrise': {
        const sunProg = (Math.sin(frame * 0.02) + 1) / 2
        r = Math.round(180 + 75 * sunProg)
        g = Math.round(30 + 180 * sunProg)
        b = Math.round(10 + 120 * sunProg)
        alpha = 0.2 + 0.8 * sunProg
        break
      }
      case 'Colorwaves': {
        const normPos = i / pixelCount
        const cw1 = Math.sin(normPos * 7.2 + frame * 0.05)
        const cw2 = Math.cos(normPos * 10.8 - frame * 0.03)
        const cwHue = ((cw1 + cw2 + 2) * 90 + frame) % 360
        ;[r, g, b] = hslToRgb(cwHue / 360, 0.9, 0.55)
        alpha = 0.35 + 0.65 * ((cw1 + 1) / 2)
        break
      }
      default: {
        alpha = 0.25 + 0.75 * ((Math.sin((i / pixelCount) * Math.PI * 4 - frame * 0.1) + 1) / 2)
        break
      }
    }

    const px = state.pixels[i]
    px[0] = clampByte(r)
    px[1] = clampByte(g)
    px[2] = clampByte(b)
    px[3] = clampAlpha(alpha)
  }

  return state.pixels
}

export function allocateSegmentPixels(segments, totalPixels) {
  const total = Math.max(1, Math.round(totalPixels))
  if (!Array.isArray(segments) || segments.length === 0) {
    return []
  }
  if (segments.length === 1) {
    return [{ segment: segments[0], offset: 0, count: total }]
  }

  const hasValidRanges = segments.every((s) => {
    const start = Number(s?.start)
    const stop = Number(s?.stop)
    return Number.isFinite(start) && Number.isFinite(stop) && stop > start
  })

  if (total < segments.length) {
    return segments.slice(0, total).map((segment, idx) => ({
      segment,
      offset: idx,
      count: 1,
    }))
  }

  let counts
  if (hasValidRanges) {
    const spans = segments.map((s) => Number(s.stop) - Number(s.start))
    const totalSpan = spans.reduce((sum, n) => sum + n, 0)
    const exact = spans.map((span) => (span / totalSpan) * total)
    counts = exact.map((val) => Math.max(1, Math.floor(val)))
    let sum = counts.reduce((acc, n) => acc + n, 0)

    if (sum < total) {
      const order = exact
        .map((val, idx) => ({ idx, rem: val - Math.floor(val) }))
        .sort((a, b) => b.rem - a.rem)
      let ptr = 0
      while (sum < total) {
        counts[order[ptr % order.length].idx] += 1
        sum += 1
        ptr += 1
      }
    } else if (sum > total) {
      const order = counts
        .map((val, idx) => ({ idx, val }))
        .sort((a, b) => b.val - a.val)
      let ptr = 0
      while (sum > total) {
        const target = order[ptr % order.length].idx
        if (counts[target] > 1) {
          counts[target] -= 1
          sum -= 1
        }
        ptr += 1
      }
    }
  } else {
    const base = Math.floor(total / segments.length)
    const remainder = total % segments.length
    counts = segments.map((_, idx) => base + (idx < remainder ? 1 : 0))
  }

  let offset = 0
  return segments.map((segment, idx) => {
    const count = counts[idx]
    const entry = { segment, offset, count }
    offset += count
    return entry
  })
}
