import { useEffect, useRef } from 'react'
import { useStudioStore } from '../../stores/studioStore.js'
import { createEffectSimState, stepEffectFrame } from '../../lib/effectSimulator.js'
import styles from './PixelStripCanvas.module.css'

const PIXEL_COUNT = 60

export function PixelStripCanvas() {
  const canvasRef = useRef(null)
  const activeEffectName = useStudioStore(s => s.selectedEffectName) ?? 'Solid'
  const selectedPaletteId = useStudioStore(s => s.selectedPaletteId)
  const speed = useStudioStore(s => s.speed)
  const intensity = useStudioStore(s => s.intensity)
  const previewColor = useStudioStore(s => s.previewColor)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let animId = null
    let lastTs = 0

    let baseR = 139, baseG = 92, baseB = 246
    if (previewColor && previewColor.startsWith('#') && previewColor.length === 7) {
      baseR = parseInt(previewColor.slice(1, 3), 16)
      baseG = parseInt(previewColor.slice(3, 5), 16)
      baseB = parseInt(previewColor.slice(5, 7), 16)
    }

    const simState = createEffectSimState(PIXEL_COUNT)
    const simConfig = {
      effectName: activeEffectName,
      paletteId: selectedPaletteId,
      speed,
      intensity,
      primaryRgb: [baseR, baseG, baseB],
    }

    const render = (ts) => {
      const dtMs = lastTs === 0 ? 16.67 : Math.min(64, Math.max(4, ts - lastTs))
      lastTs = ts

      const pixels = stepEffectFrame(simState, simConfig, dtMs)

      const width = canvas.width
      const height = canvas.height
      ctx.clearRect(0, 0, width, height)

      // Background strip bar track
      ctx.fillStyle = '#12141f'
      ctx.beginPath()
      ctx.roundRect(0, 0, width, height, 8)
      ctx.fill()

      const pixelW = (width - 20) / PIXEL_COUNT
      const pixelH = height - 12
      const startX = 10

      for (let i = 0; i < PIXEL_COUNT; i++) {
        const [r, g, b, alpha] = pixels[i]
        const px = startX + i * pixelW
        const py = 6

        // Draw LED pixel glow
        if (alpha > 0.15) {
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.3})`
          ctx.beginPath()
          ctx.arc(px + pixelW / 2, height / 2, pixelW * 1.2, 0, Math.PI * 2)
          ctx.fill()
        }

        // Draw LED pixel core
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`
        ctx.beginPath()
        ctx.roundRect(px + 1, py, pixelW - 2, pixelH, 2)
        ctx.fill()
      }

      animId = requestAnimationFrame(render)
    }

    animId = requestAnimationFrame(render)

    return () => {
      if (animId) cancelAnimationFrame(animId)
    }
  }, [activeEffectName, selectedPaletteId, speed, intensity, previewColor])

  return (
    <div className={styles.canvasCard}>
      <div className={styles.canvasHeader}>
        <div className={styles.statusGroup}>
          <span className={styles.liveDot} />
          <span className={styles.canvasTitle}>Live 60-Pixel LED Strip Simulator</span>
        </div>
        <div className={styles.badgeGroup}>
          <span className={styles.effectBadge}>{activeEffectName}</span>
          <span className={styles.paramBadge}>Speed: {speed}</span>
          <span className={styles.paramBadge}>Intensity: {intensity}</span>
        </div>
      </div>
      <div className={styles.canvasWrapper}>
        <canvas ref={canvasRef} width={860} height={42} className={styles.canvasElement} />
      </div>
    </div>
  )
}
