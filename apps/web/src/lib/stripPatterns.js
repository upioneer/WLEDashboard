// Virtual strip pattern catalog and deterministic client-side preview
// renderer. Mirrors STRIP_PATTERNS in apps/api/src/services/stripPatterns.js.

export const STRIP_PATTERNS = [
  { id: 'solid', label: 'Solid', usesColor2: false },
  { id: 'chase', label: 'Chase', usesColor2: true },
  { id: 'wipe', label: 'Wipe', usesColor2: true },
  { id: 'rainbow', label: 'Rainbow', usesColor2: false },
  { id: 'gradient', label: 'Gradient', usesColor2: true },
  { id: 'theater', label: 'Theater Chase', usesColor2: true },
  { id: 'breathe', label: 'Breathe', usesColor2: true },
  { id: 'comet', label: 'Comet', usesColor2: true },
  { id: 'scanner', label: 'Scanner', usesColor2: true },
  { id: 'sparkle', label: 'Sparkle', usesColor2: true },
  { id: 'fire', label: 'Fire', usesColor2: false },
  { id: 'twinkle', label: 'Twinkle', usesColor2: true },
]

const CHASE_TAIL = 8

function clampByte(n) {
  const v = Math.round(n)
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function normColor(c, fallback) {
  if (Array.isArray(c) && c.length >= 3) return [clampByte(c[0]), clampByte(c[1]), clampByte(c[2])]
  return [...fallback]
}

function mix(c1, c2, t) {
  const k = Math.max(0, Math.min(1, t))
  return [
    clampByte(c1[0] + (c2[0] - c1[0]) * k),
    clampByte(c1[1] + (c2[1] - c1[1]) * k),
    clampByte(c1[2] + (c2[2] - c1[2]) * k),
  ]
}

function hsvToRgb(h, s, v) {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) { r = c; g = x }
  else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x }
  else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c }
  else { r = c; b = x }
  return [clampByte((r + m) * 255), clampByte((g + m) * 255), clampByte((b + m) * 255)]
}

function hashUnit(a, b) {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123
  return x - Math.floor(x)
}

function pixelsPerSecond(speed) {
  const s = Math.max(0, Math.min(255, Number(speed) || 0))
  return 4 + (s / 255) * 60
}

export function renderStripPreviewFrame(pattern, count, params = {}, elapsedMs = 0) {
  const n = Math.max(0, Math.floor(count) || 0)
  const color1 = normColor(params.color1, [255, 255, 255])
  const color2 = normColor(params.color2, [0, 0, 0])
  const dir = params.direction === -1 ? -1 : 1
  const pps = pixelsPerSecond(params.speed)
  const traveled = pps * (elapsedMs / 1000) * dir

  const frame = new Array(n)
  switch (pattern) {
    case 'chase': {
      const head = ((Math.round(traveled) % n) + n) % n
      for (let i = 0; i < n; i++) {
        const dist = (head - i + n) % n
        frame[i] = dist <= CHASE_TAIL ? mix(color2, color1, 1 - dist / (CHASE_TAIL + 1)) : [...color2]
      }
      return frame
    }
    case 'wipe': {
      const period = n * 2
      const p = ((traveled % period) + period) % period
      const fill = p < n ? p / n : 1 - (p - n) / n
      for (let i = 0; i < n; i++) {
        frame[i] = i / n <= fill ? [...color1] : [...color2]
      }
      return frame
    }
    case 'rainbow': {
      for (let i = 0; i < n; i++) {
        const hue = (((i / Math.max(1, n)) * 360 + traveled * 4) % 360 + 360) % 360
        frame[i] = hsvToRgb(hue, 1, 1)
      }
      return frame
    }
    case 'gradient': {
      for (let i = 0; i < n; i++) {
        frame[i] = mix(color1, color2, n <= 1 ? 0 : i / (n - 1))
      }
      return frame
    }
    case 'theater': {
      const offset = ((Math.floor(traveled / 4) % 3) + 3) % 3
      for (let i = 0; i < n; i++) {
        frame[i] = (i + offset) % 3 === 0 ? [...color1] : [...color2]
      }
      return frame
    }
    case 'breathe': {
      const rate = 0.4 + ((Math.max(0, Math.min(255, Number(params.speed) || 128))) / 255) * 2.2
      const wave = (Math.sin((elapsedMs / 1000) * rate * Math.PI) + 1) / 2
      const level = 0.08 + 0.92 * Math.pow(wave, 1.6)
      const c = mix(color2, color1, level)
      for (let i = 0; i < n; i++) frame[i] = [...c]
      return frame
    }
    case 'comet': {
      const tailLen = Math.max(6, Math.min(28, Math.round(n * 0.25)))
      const head = ((traveled % Math.max(1, n)) + Math.max(1, n)) % Math.max(1, n)
      for (let i = 0; i < n; i++) {
        const dist = dir === 1
          ? ((head - i) % n + n) % n
          : ((i - head) % n + n) % n
        if (dist < 1.2) frame[i] = mix(color1, [255, 255, 255], 0.45)
        else if (dist <= tailLen) frame[i] = mix(color2, color1, Math.pow(1 - dist / tailLen, 2.2))
        else frame[i] = [...color2]
      }
      return frame
    }
    case 'scanner': {
      const span = Math.max(1, n - 1)
      const phase = ((elapsedMs / 1000) * (pps / Math.max(8, n)) * Math.PI * 2) * dir
      const pos = ((Math.sin(phase) + 1) / 2) * span
      const width = Math.max(2, Math.min(10, n * 0.1))
      for (let i = 0; i < n; i++) {
        const d = Math.abs(i - pos)
        frame[i] = d < width ? mix(color2, color1, Math.pow(1 - d / width, 1.8)) : [...color2]
      }
      return frame
    }
    case 'sparkle': {
      const tick = Math.floor((elapsedMs / 1000) * (4 + (pps / 64) * 14))
      for (let i = 0; i < n; i++) {
        const r = hashUnit(i, tick)
        if (r > 0.92) frame[i] = [255, 255, 255]
        else if (r > 0.84) frame[i] = mix(color1, [255, 255, 255], 0.4)
        else frame[i] = mix(color2, color1, 0.25)
      }
      return frame
    }
    case 'fire': {
      const t = (elapsedMs / 1000) * (2.5 + (pps / 64) * 5) * dir
      for (let i = 0; i < n; i++) {
        const pos = i / Math.max(1, n - 1)
        const flicker = Math.sin(i * 0.45 - t * 2.1) * 0.28 + Math.cos(i * 0.85 + t * 1.4) * 0.2 + hashUnit(i, Math.floor(t * 4)) * 0.18
        const heat = Math.max(0, Math.min(1, 0.55 + flicker - pos * 0.22))
        if (heat < 0.35) frame[i] = mix([18, 0, 0], [210, 28, 0], heat / 0.35)
        else if (heat < 0.72) frame[i] = mix([210, 28, 0], [255, 130, 10], (heat - 0.35) / 0.37)
        else frame[i] = mix([255, 130, 10], [255, 235, 140], (heat - 0.72) / 0.28)
      }
      return frame
    }
    case 'twinkle': {
      const t = (elapsedMs / 1000) * (1.2 + (pps / 64) * 3.5)
      for (let i = 0; i < n; i++) {
        const phase = hashUnit(i, 7) * Math.PI * 2
        const speedMul = 0.6 + hashUnit(i, 19) * 1.2
        const v = (Math.sin(t * speedMul + phase) + 1) / 2
        const lit = v > 0.55 ? Math.pow((v - 0.55) / 0.45, 1.5) : 0
        frame[i] = mix(color2, color1, lit)
      }
      return frame
    }
    case 'solid':
    default: {
      for (let i = 0; i < n; i++) frame[i] = [...color1]
      return frame
    }
  }
}
