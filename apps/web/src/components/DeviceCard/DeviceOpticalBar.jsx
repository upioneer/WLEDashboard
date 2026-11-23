import { useEffect, useRef } from 'react'
import { hexToRgb } from '../../lib/colors.js'

function parseSegmentsRgb(segments, fallbackColor) {
  if (Array.isArray(segments) && segments.length > 1) {
    return segments.map((seg) => hexToRgb(seg.color || seg || fallbackColor || '#ffffff'))
  }
  return [hexToRgb(fallbackColor || '#ffffff')]
}

/**
 * Recessed optical LED strip bar for Bento Device Cards.
 * Strictly follows device power & brightness: unlit cells draw dark #151821
 * whenever off or at 0% brightness.
 */
export function DeviceOpticalBar({
  isOnline,
  isOn,
  briPct = 0,
  dominantColor = '#ff8844',
  segments = [],
  effectIndex = 0,
  isHero = false,
  showLiveCanvases = true,
  wellClassName = '',
  offlineBarClassName = '',
}) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!isOnline) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dots = isHero ? 48 : 26
    const w = canvas.width
    const h = canvas.height
    const cell = w / dots
    const active = Boolean(isOn && briPct > 0)
    const alpha = Math.max(0.2, Math.min(1, briPct / 100))
    const segColors = parseSegmentsRgb(segments, dominantColor)
    const isAnimatedEffect = Number(effectIndex) > 0
    const isRainbowLike = Number(effectIndex) === 8 || Number(effectIndex) === 9

    const drawFrame = (ts) => {
      ctx.clearRect(0, 0, w, h)
      const t = ts * 0.0022
      for (let i = 0; i < dots; i++) {
        if (!active) {
          ctx.fillStyle = '#151821'
        } else if (!showLiveCanvases || !isAnimatedEffect) {
          const segIdx = Math.min(segColors.length - 1, Math.floor((i / dots) * segColors.length))
          const [r, g, b] = segColors[segIdx]
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`
        } else if (isRainbowLike) {
          const hue = ((i * 7 + t * 48) % 360 + 360) % 360
          ctx.fillStyle = `hsla(${hue}, 88%, 58%, ${alpha})`
        } else {
          const segIdx = Math.min(segColors.length - 1, Math.floor((i / dots) * segColors.length))
          const [r, g, b] = segColors[segIdx]
          const mod = 0.65 + 0.35 * Math.sin(i * 0.45 - t * 3.6)
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.max(0.18, alpha * mod)})`
        }
        ctx.fillRect(i * cell + 1.5, 2, Math.max(2, cell - 3), h - 4)
      }
    }

    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (!active || !showLiveCanvases || !isAnimatedEffect || reducedMotion) {
      drawFrame(0)
      return undefined
    }

    let rafId = null
    let lastDraw = 0
    const tick = (now) => {
      if (now - lastDraw >= 32 || lastDraw === 0) {
        lastDraw = now
        drawFrame(now)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [isOnline, isOn, briPct, dominantColor, segments, effectIndex, isHero, showLiveCanvases])

  if (!isOnline) {
    return <div className={offlineBarClassName} aria-hidden="true" />
  }

  return (
    <div className={wellClassName} aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={isHero ? 520 : 280}
        height={isHero ? 26 : 22}
      />
    </div>
  )
}
