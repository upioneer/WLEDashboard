import { useEffect, useRef, useState } from 'react'
import { hexToRgb } from '../../lib/colors.js'
import { computeOpticalLayout } from '../../lib/opticalDensity.js'
import {
  allocateSegmentPixels,
  createEffectSimState,
  isEffectAnimated,
  stepEffectFrame,
} from '../../lib/effectSimulator.js'

const FRAME_INTERVAL_MS = 32
const STATIC_SNAPSHOT_STEPS = 24
const STATIC_SNAPSHOT_DT_MS = 32
const DEFAULT_BLACK = [0, 0, 0]

function clampByte(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(255, Math.round(n)))
}

function normalizeRgbTuple(col, fallback) {
  if (Array.isArray(col) && col.length >= 3) {
    return [clampByte(col[0]), clampByte(col[1]), clampByte(col[2])]
  }
  if (typeof col === 'string' && col.length > 0) {
    return hexToRgb(col)
  }
  return fallback
}

function drawRoundedBar(ctx, x, y, width, height, radius) {
  if (typeof ctx.roundRect === 'function' && radius >= 0.75) {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, radius)
    ctx.fill()
  } else {
    ctx.fillRect(x, y, width, height)
  }
}

function traceRoundedBarPath(ctx, x, y, width, height, radius) {
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function' && radius >= 0.75) {
    ctx.roundRect(x, y, width, height, radius)
  } else {
    ctx.rect(x, y, width, height)
  }
}

function buildEffectiveSegmentSpecs({
  segmentSpecs,
  segments,
  dominantColor,
  effectIndex,
  effectName,
  paletteId,
  speed,
  intensity,
}) {
  const fallbackPrimary = hexToRgb(dominantColor || '#ff8844')

  if (Array.isArray(segmentSpecs) && segmentSpecs.length > 0) {
    return segmentSpecs.map((spec) => {
      const cols = Array.isArray(spec.colors) ? spec.colors : []
      return {
        start: spec.start,
        stop: spec.stop,
        on: spec.on !== false,
        bri: Number.isFinite(Number(spec.bri)) ? Number(spec.bri) : 255,
        effectIndex: Number(spec.effectIndex ?? 0),
        effectName: spec.effectName || '',
        paletteId: Number(spec.paletteId ?? 0),
        speed: Number.isFinite(Number(spec.speed)) ? Number(spec.speed) : 128,
        intensity: Number.isFinite(Number(spec.intensity)) ? Number(spec.intensity) : 128,
        primaryRgb: normalizeRgbTuple(cols[0], fallbackPrimary),
        secondaryRgb: normalizeRgbTuple(cols[1], DEFAULT_BLACK),
        tertiaryRgb: normalizeRgbTuple(cols[2], DEFAULT_BLACK),
      }
    })
  }

  if (Array.isArray(segments) && segments.length > 1) {
    return segments.map((seg) => ({
      start: seg?.start,
      stop: seg?.stop,
      on: true,
      bri: 255,
      effectIndex: Number(effectIndex ?? 0),
      effectName: effectName || '',
      paletteId: Number(paletteId ?? 0),
      speed: Number.isFinite(Number(speed)) ? Number(speed) : 128,
      intensity: Number.isFinite(Number(intensity)) ? Number(intensity) : 128,
      primaryRgb: normalizeRgbTuple(seg?.color || seg, fallbackPrimary),
      secondaryRgb: DEFAULT_BLACK,
      tertiaryRgb: DEFAULT_BLACK,
    }))
  }

  return [{
    start: undefined,
    stop: undefined,
    on: true,
    bri: 255,
    effectIndex: Number(effectIndex ?? 0),
    effectName: effectName || '',
    paletteId: Number(paletteId ?? 0),
    speed: Number.isFinite(Number(speed)) ? Number(speed) : 128,
    intensity: Number.isFinite(Number(intensity)) ? Number(intensity) : 128,
    primaryRgb: fallbackPrimary,
    secondaryRgb: DEFAULT_BLACK,
    tertiaryRgb: DEFAULT_BLACK,
  }]
}

function getOrCreateSimState(stateMap, key, pixelCount) {
  const existing = stateMap.get(key)
  if (existing && existing.pixelCount === pixelCount) {
    return existing
  }
  const created = createEffectSimState(pixelCount)
  stateMap.set(key, created)
  return created
}

function sampleFramePixels(allocations, simStates, dtMs, useSnapshot) {
  const output = []
  const usedKeys = new Set()

  for (let idx = 0; idx < allocations.length; idx++) {
    const { segment, count } = allocations[idx]
    const segOn = segment.on !== false && segment.bri > 0
    const segBriNorm = segOn ? Math.max(0.05, Math.min(1, segment.bri / 255)) : 0
    const segAnimated = segOn && isEffectAnimated(segment.effectName, segment.effectIndex)

    if (!segOn) {
      for (let i = 0; i < count; i++) {
        output.push([0, 0, 0, 0])
      }
      continue
    }

    if (!segAnimated) {
      const [r, g, b] = segment.primaryRgb
      for (let i = 0; i < count; i++) {
        output.push([r, g, b, segBriNorm])
      }
      continue
    }

    const config = {
      effectName: segment.effectName,
      effectIndex: segment.effectIndex,
      paletteId: segment.paletteId,
      speed: segment.speed,
      intensity: segment.intensity,
      primaryRgb: segment.primaryRgb,
      secondaryRgb: segment.secondaryRgb,
      tertiaryRgb: segment.tertiaryRgb,
    }

    let pixels
    if (useSnapshot) {
      const snapState = createEffectSimState(count)
      for (let s = 0; s < STATIC_SNAPSHOT_STEPS; s++) {
        pixels = stepEffectFrame(snapState, config, STATIC_SNAPSHOT_DT_MS)
      }
    } else {
      const key = `${idx}:${count}`
      usedKeys.add(key)
      const simState = getOrCreateSimState(simStates, key, count)
      pixels = stepEffectFrame(simState, config, dtMs)
    }

    for (let i = 0; i < count; i++) {
      const [r, g, b, a] = pixels[i]
      output.push([r, g, b, a * segBriNorm])
    }
  }

  if (!useSnapshot) {
    for (const key of simStates.keys()) {
      if (!usedKeys.has(key)) simStates.delete(key)
    }
  }

  return output
}

function drawOpticalFrame(ctx, w, h, params, simStates, dtMs, useSnapshot) {
  const { active, alpha, layout, allocations } = params
  ctx.clearRect(0, 0, w, h)

  const barY = 2
  const barH = h - 4

  if (layout.mode === 'seamless') {
    if (!active) {
      ctx.fillStyle = '#151821'
      drawRoundedBar(ctx, 0, barY, w, barH, layout.radius)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
      ctx.fillRect(0, barY, w, 2)
      return
    }

    const pixels = sampleFramePixels(allocations, simStates, dtMs, useSnapshot)
    const count = pixels.length

    ctx.save()
    traceRoundedBarPath(ctx, 0, barY, w, barH, layout.radius)
    ctx.clip()

    ctx.fillStyle = '#151821'
    ctx.fillRect(0, barY, w, barH)

    if (count > 0) {
      const grad = ctx.createLinearGradient(0, 0, w, 0)
      const coreGrad = ctx.createLinearGradient(0, 0, w, 0)
      const denom = Math.max(1, count - 1)

      for (let i = 0; i < count; i++) {
        const [r, g, b, pxAlpha] = pixels[i]
        const stop = count === 1 ? 0 : i / denom
        const finalAlpha = Math.max(0, Math.min(1, alpha * pxAlpha))
        grad.addColorStop(stop, `rgba(${r}, ${g}, ${b}, ${finalAlpha})`)
        coreGrad.addColorStop(stop, `rgba(255, 255, 255, ${0.22 * finalAlpha})`)
      }

      if (count === 1) {
        const [r, g, b, pxAlpha] = pixels[0]
        const finalAlpha = Math.max(0, Math.min(1, alpha * pxAlpha))
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${finalAlpha})`)
        coreGrad.addColorStop(1, `rgba(255, 255, 255, ${0.22 * finalAlpha})`)
      }

      ctx.fillStyle = grad
      ctx.fillRect(0, barY, w, barH)

      // Soft centered COB silicone luminance core masked to lit areas
      const coreH = Math.max(4, Math.round(barH * 0.35))
      const coreY = barY + Math.round((barH - coreH) / 2)
      ctx.fillStyle = coreGrad
      ctx.fillRect(0, coreY, w, coreH)
    }

    ctx.restore()
    return
  }

  const { dots, cell, gap, ledWidth, glowFactor, radius } = layout
  const pixels = active ? sampleFramePixels(allocations, simStates, dtMs, useSnapshot) : null

  // Always draw dark unlit diode bases so dark pixels in patterns stay visible
  ctx.fillStyle = '#151821'
  for (let i = 0; i < dots; i++) {
    drawRoundedBar(ctx, i * cell + gap / 2, barY, ledWidth, barH, radius)
  }

  if (!active || !pixels) {
    return
  }

  // Under-glow optical diffusion pass so higher densities bleed smoothly
  if (glowFactor > 0.1) {
    const bleedScale = alpha * glowFactor * 0.55
    for (let i = 0; i < dots; i++) {
      const [r, g, b, pxAlpha] = pixels[i]
      const bleedAlpha = Math.max(0, Math.min(1, bleedScale * pxAlpha))
      if (bleedAlpha <= 0.01) continue
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${bleedAlpha})`
      ctx.fillRect(i * cell, barY + 1, cell + 0.5, barH - 2)
    }
  }

  // Lit diode core overlay
  for (let i = 0; i < dots; i++) {
    const [r, g, b, pxAlpha] = pixels[i]
    const finalAlpha = Math.max(0, Math.min(1, alpha * pxAlpha))
    if (finalAlpha <= 0.01) continue
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${finalAlpha})`
    drawRoundedBar(ctx, i * cell + gap / 2, barY, ledWidth, barH, radius)
  }
}

/**
 * Recessed optical LED strip bar for Bento Device Cards.
 * Strictly follows device power & brightness: unlit cells draw dark #151821
 * whenever off or at 0% brightness. Visually reflects physical LED density:
 * 30/m shows distinct diodes with wider PCB gaps, higher densities tighten
 * pitch and add optical bleed, and COB densities (>= 160/m) render seamless.
 * Runs the shared WLED effect & palette simulator for non-Solid effects.
 */
export function DeviceOpticalBar({
  isOnline,
  isOn,
  briPct = 0,
  dominantColor = '#ff8844',
  segments = [],
  effectIndex = 0,
  effectName = '',
  paletteId = 0,
  speed = 128,
  intensity = 128,
  segmentSpecs = null,
  ledDensity = 60,
  isHero = false,
  showLiveCanvases = true,
  wellClassName = '',
  offlineBarClassName = '',
}) {
  const wellRef = useRef(null)
  const canvasRef = useRef(null)
  const simStatesRef = useRef(new Map())
  const paramsRef = useRef(null)
  const [isVisible, setIsVisible] = useState(true)

  const canvasW = isHero ? 520 : 280
  const canvasH = isHero ? 26 : 22
  const layout = computeOpticalLayout(ledDensity, { isHero, width: canvasW })
  const active = Boolean(isOn && briPct > 0)
  const alpha = Math.max(0.2, Math.min(1, briPct / 100))

  const effectiveSpecs = buildEffectiveSegmentSpecs({
    segmentSpecs,
    segments,
    dominantColor,
    effectIndex,
    effectName,
    paletteId,
    speed,
    intensity,
  })
  const sampleCount = layout.mode === 'seamless' ? (isHero ? 96 : 56) : layout.dots
  const allocations = allocateSegmentPixels(effectiveSpecs, sampleCount)
  const hasAnimatedSegment = active && effectiveSpecs.some(
    (spec) => spec.on !== false && spec.bri > 0 && isEffectAnimated(spec.effectName, spec.effectIndex)
  )
  const reducedMotion = typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const shouldAnimate = Boolean(isOnline && active && hasAnimatedSegment && showLiveCanvases && !reducedMotion && isVisible)

  paramsRef.current = {
    active,
    alpha,
    layout,
    allocations,
    hasAnimatedSegment,
    shouldAnimate,
  }

  // Pause RAF when scrolled offscreen so large fleets stay fast
  useEffect(() => {
    if (!isOnline) return undefined
    const el = wellRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setIsVisible(entry.isIntersecting)
      },
      { rootMargin: '80px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [isOnline])

  // Immediately repaint when non-animated state changes without resetting sim frame counters
  useEffect(() => {
    if (!isOnline) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const params = paramsRef.current
    if (!params) return

    if (!params.shouldAnimate) {
      drawOpticalFrame(ctx, canvas.width, canvas.height, params, simStatesRef.current, FRAME_INTERVAL_MS, params.hasAnimatedSegment)
    } else {
      drawOpticalFrame(ctx, canvas.width, canvas.height, params, simStatesRef.current, 16.67, false)
    }
  })

  // Manage live ~30fps RAF animation loop without restarting on slider/poll prop updates
  useEffect(() => {
    if (!shouldAnimate) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId = null
    let lastDraw = 0

    const tick = (now) => {
      if (lastDraw === 0 || now - lastDraw >= FRAME_INTERVAL_MS) {
        const dtMs = lastDraw === 0 ? FRAME_INTERVAL_MS : Math.min(64, Math.max(4, now - lastDraw))
        lastDraw = now
        const current = paramsRef.current
        if (current) {
          drawOpticalFrame(ctx, canvas.width, canvas.height, current, simStatesRef.current, dtMs, false)
        }
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [isOnline, shouldAnimate, canvasW, canvasH])

  if (!isOnline) {
    return <div className={offlineBarClassName} aria-hidden="true" />
  }

  return (
    <div ref={wellRef} className={wellClassName} aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={canvasW}
        height={canvasH}
      />
    </div>
  )
}
