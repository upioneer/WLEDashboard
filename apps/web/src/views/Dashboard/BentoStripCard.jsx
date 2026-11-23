import { useEffect, useRef } from 'react'
import { useStripStore } from '../../stores/stripStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { renderStripPreviewFrame } from '../../lib/stripPatterns.js'
import styles from './Dashboard.module.css'

const QUICK_PATTERNS = ['comet', 'gradient', 'rainbow', 'fire']
const SEGMENT_ACCENTS = ['#38bdf8', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#6366f1']

export function BentoStripCard({ strip }) {
  const playStrip = useStripStore((s) => s.playStrip)
  const stopStrip = useStripStore((s) => s.stopStrip)
  const devices = useDeviceStore((s) => s.devices)
  const cardColorAccents = useUIStore((s) => s.cardColorAccents)
  const showLiveCanvases = useUIStore((s) => s.showLiveCanvases)
  const addToast = useUIStore((s) => s.addToast)

  const canvasRef = useRef(null)
  const stripActive = Boolean(strip?.playing)
  const activePattern = strip?.last_play?.pattern || 'comet'
  const members = Array.isArray(strip?.members) ? strip.members : []
  const totalLeds = strip?.total_leds || members.reduce((sum, m) => sum + (Number(m.length) || 0), 0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const sampleCount = 60
    const w = canvas.width
    const h = canvas.height
    const cellW = w / sampleCount

    const rawParams = strip?.last_play?.params || {}
    const params = {
      color1: Array.isArray(rawParams.color1) ? rawParams.color1 : [56, 189, 248],
      color2: Array.isArray(rawParams.color2) ? rawParams.color2 : [15, 23, 42],
      speed: Number(rawParams.speed) || 128,
      direction: rawParams.direction === -1 ? -1 : 1,
    }

    const drawFrame = (elapsedMs) => {
      ctx.clearRect(0, 0, w, h)
      if (!stripActive) {
        ctx.fillStyle = '#151821'
        for (let i = 0; i < sampleCount; i++) {
          ctx.fillRect(i * cellW + 1.5, 2, Math.max(2, cellW - 3), h - 4)
        }
        return
      }

      if (!showLiveCanvases) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.25)'
        for (let i = 0; i < sampleCount; i++) {
          ctx.fillRect(i * cellW + 1.5, 2, Math.max(2, cellW - 3), h - 4)
        }
        return
      }

      const frame = renderStripPreviewFrame(activePattern, sampleCount, params, elapsedMs)
      for (let i = 0; i < sampleCount; i++) {
        const [r, g, b] = frame[i] || [0, 0, 0]
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
        ctx.fillRect(i * cellW + 1.5, 2, Math.max(2, cellW - 3), h - 4)
      }
    }

    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (!stripActive || !showLiveCanvases || reducedMotion) {
      drawFrame(0)
      return undefined
    }

    let rafId = null
    let lastDraw = 0
    const startTs = performance.now()
    const tick = (now) => {
      if (now - lastDraw >= 32 || lastDraw === 0) {
        lastDraw = now
        drawFrame(now - startTs)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [stripActive, activePattern, strip?.last_play, showLiveCanvases])

  if (!strip) return null

  const handleTogglePlay = async () => {
    try {
      if (stripActive) {
        await stopStrip(strip.id)
        addToast({ message: `Stopped Virtual Strip "${strip.name}"`, type: 'info' })
      } else {
        const last = strip.last_play || {}
        await playStrip(strip.id, {
          pattern: last.pattern || 'comet',
          params: {
            color1: last.params?.color1 || [56, 189, 248],
            color2: last.params?.color2 || [15, 23, 42],
            speed: last.params?.speed ?? 128,
            direction: last.params?.direction === -1 ? -1 : 1,
          },
        })
      }
    } catch (err) {
      addToast({ message: err.message || 'Failed to update Virtual Strip', type: 'error' })
    }
  }

  const handlePatternPick = async (pat) => {
    const last = strip.last_play || {}
    try {
      await playStrip(strip.id, {
        pattern: pat,
        params: {
          color1: last.params?.color1 || [56, 189, 248],
          color2: last.params?.color2 || [15, 23, 42],
          speed: last.params?.speed ?? 128,
          direction: last.params?.direction === -1 ? -1 : 1,
        },
      })
    } catch (err) {
      addToast({ message: err.message || 'Failed to play Virtual Strip pattern', type: 'error' })
    }
  }

  const cardBorder = cardColorAccents && stripActive ? 'rgba(56, 189, 248, 0.34)' : undefined
  const ambientBg = cardColorAccents && stripActive
    ? 'radial-gradient(circle at 78% 12%, rgba(56, 189, 248, 0.55), transparent 65%)'
    : 'none'

  return (
    <article
      className={[styles.bentoCard, styles.span6].join(' ')}
      style={{ borderColor: cardBorder }}
      data-bento-strip={strip.id}
    >
      {cardColorAccents && stripActive && (
        <div className={styles.bentoAmbient} style={{ background: ambientBg }} aria-hidden="true" />
      )}

      <div className={styles.bentoHead}>
        <div>
          <div className={styles.bentoKicker}>
            Virtual Strip • {totalLeds} LEDs • {members.length} {members.length === 1 ? 'Controller' : 'Controllers'}
          </div>
          <div className={styles.bentoTitleRow}>
            <span className={[styles.bentoDot, stripActive ? styles.bentoDotOn : styles.bentoDotStandby].join(' ')} />
            <h2 className={styles.bentoTitle}>{strip.name}</h2>
          </div>
        </div>

        <div className={styles.bentoHeadActions}>
          <span
            className={[
              styles.bentoStatusChip,
              stripActive ? (cardColorAccents ? styles.bentoStatusChipCyan : styles.bentoStatusChipActive) : '',
            ].filter(Boolean).join(' ')}
          >
            {stripActive ? 'DDP 30 FPS' : 'Stopped'}
          </span>
          <button
            type="button"
            className={styles.miniActionBtn}
            onClick={handleTogglePlay}
          >
            {stripActive ? 'Stop' : 'Play'}
          </button>
        </div>
      </div>

      <div className={styles.opticalWellHero}>
        <canvas ref={canvasRef} width={520} height={26} />
      </div>

      {members.length > 0 && (
        <div className={styles.stitchLabels}>
          {members.map((m, idx) => {
            const devName = devices.find((d) => d.id === m.device_id)?.name || 'Controller'
            const segColor = cardColorAccents && stripActive
              ? SEGMENT_ACCENTS[idx % SEGMENT_ACCENTS.length]
              : stripActive ? '#475569' : '#262b38'
            return (
              <div
                key={`${m.device_id}-${idx}`}
                className={styles.stitchSeg}
                style={{
                  flex: Math.max(1, Number(m.length) || 1),
                  borderTop: `2px solid ${segColor}`,
                }}
                title={`${devName} (${m.length} LEDs${m.reverse ? ', Reversed' : ''})`}
              >
                {devName}{m.reverse ? ' (REV)' : ''} ({m.length})
              </div>
            )
          })}
        </div>
      )}

      <div className={styles.bentoFoot}>
        <div className={styles.patternBtns}>
          {QUICK_PATTERNS.map((pat) => {
            const selected = activePattern === pat
            return (
              <button
                key={pat}
                type="button"
                className={[
                  styles.patternBtn,
                  selected && (stripActive ? styles.patternBtnActive : styles.patternBtnMuted),
                ].filter(Boolean).join(' ')}
                onClick={() => handlePatternPick(pat)}
              >
                {pat}
              </button>
            )
          })}
        </div>
        <span className={styles.bentoFootNote}>Auto-preempts on manual pick</span>
      </div>
    </article>
  )
}
