/**
 * Pure optical strip layout calculator driven by physical LED density (LEDs/m).
 *
 * Lower densities (e.g. 30/m) render fewer, distinctly separated diodes with
 * wide PCB gaps. Higher densities (60/m, 96/m, 144/m) tighten pitch and add
 * optical bleed between diodes. Densities >= 160/m (COB strips) render as a
 * seamless continuous diffused light bar with zero gaps.
 */

export const DEFAULT_LED_DENSITY = 60
export const MIN_LED_DENSITY = 10
export const MAX_LED_DENSITY = 720
export const COB_DENSITY_THRESHOLD = 160

export function normalizeLedDensity(rawDensity) {
  const n = Number(rawDensity)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LED_DENSITY
  return Math.max(MIN_LED_DENSITY, Math.min(MAX_LED_DENSITY, Math.round(n)))
}

export function computeOpticalLayout(ledDensity, { isHero = false, width = 280 } = {}) {
  const density = normalizeLedDensity(ledDensity)

  if (density >= COB_DENSITY_THRESHOLD) {
    return {
      mode: 'seamless',
      density,
      dots: 0,
      cell: width,
      gap: 0,
      ledWidth: width,
      glowFactor: 1,
      radius: 2,
    }
  }

  const baseSpanMeters = isHero ? 0.85 : 0.46
  const minDots = isHero ? 14 : 8
  const maxDots = isHero ? 110 : 64
  const dots = Math.max(minDots, Math.min(maxDots, Math.round(density * baseSpanMeters)))

  const t = Math.max(0, Math.min(1, (density - 30) / (144 - 30)))
  const gapRatio = density < 30
    ? Math.min(0.46, 0.38 + ((30 - density) / 20) * 0.08)
    : 0.38 - t * 0.28

  const cell = width / dots
  const gap = Math.min(cell * gapRatio, Math.max(0.5, cell - 1.5))
  const ledWidth = Math.max(1.5, cell - gap)
  const glowFactor = Number((0.06 + t * 0.48).toFixed(3))
  const radius = Math.min(1.5, ledWidth / 4)

  return {
    mode: 'discrete',
    density,
    dots,
    cell,
    gap,
    ledWidth,
    glowFactor,
    radius,
  }
}
