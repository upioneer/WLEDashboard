import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useUIStore } from '../../stores/uiStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { useStudioStore } from '../../stores/studioStore.js'
import { useSpatialStore } from '../../stores/spatialStore.js'
import { GUIDES, GUIDE_CATEGORIES } from '../../views/Guides/guidesData.js'
import { buildCommandCatalog } from '../../lib/commandPalette.js'
import styles from './CommandPalette.module.css'

export function CommandPalette() {
  const navigate = useNavigate()
  const inputRef = useRef(null)

  const open = useUIStore((s) => s.commandPaletteOpen)
  const prefill = useUIStore((s) => s.commandPalettePrefill)
  const openCommandPalette = useUIStore((s) => s.openCommandPalette)
  const closeCommandPalette = useUIStore((s) => s.closeCommandPalette)
  const includeKb = useUIStore((s) => s.commandPaletteIncludeKb)
  const toggleIncludeKb = useUIStore((s) => s.toggleCommandPaletteIncludeKb)
  const cardColorAccents = useUIStore((s) => s.cardColorAccents)
  const toggleCardColorAccents = useUIStore((s) => s.toggleCardColorAccents)
  const resetQuickColorPalette = useUIStore((s) => s.resetQuickColorPalette)
  const advancedMode = useUIStore((s) => s.advancedMode)
  const addToast = useUIStore((s) => s.addToast)

  const devices = useDeviceStore((s) => s.devices)
  const sendCommand = useDeviceStore((s) => s.sendCommand)
  const strips = useStripStore((s) => s.strips)
  const playStrip = useStripStore((s) => s.playStrip)
  const stopStrip = useStripStore((s) => s.stopStrip)
  const timelines = useStudioStore((s) => s.animations)
  const playTimeline = useStudioStore((s) => s.playTimeline)
  const stopTimeline = useStudioStore((s) => s.stopTimeline)
  const hierarchy = useSpatialStore((s) => s.hierarchy)

  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)

  const deviceRoomMap = useMemo(() => {
    const map = {}
    hierarchy.forEach((d) => {
      d.floors?.forEach((f) => {
        f.rooms?.forEach((r) => {
          r.anchors?.forEach((a) => {
            if (a.device_id) map[a.device_id] = r.name
          })
        })
      })
    })
    return map
  }, [hierarchy])

  // Sync query & focus input when modal opens
  useEffect(() => {
    if (!open) return
    setQuery(prefill || '')
    setSelectedIdx(0)
    const timer = setTimeout(() => {
      inputRef.current?.focus()
    }, 10)
    return () => clearTimeout(timer)
  }, [open, prefill])

  // Global Ctrl+K / Cmd+K shortcut listener
  useEffect(() => {
    const onGlobalKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (useUIStore.getState().commandPaletteOpen) {
          closeCommandPalette()
        } else {
          openCommandPalette('')
        }
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [openCommandPalette, closeCommandPalette])

  const groups = useMemo(() => {
    return buildCommandCatalog({
      query,
      includeKb,
      devices,
      deviceRoomMap,
      strips,
      timelines,
      guides: GUIDES,
      guideCategories: GUIDE_CATEGORIES,
      advancedMode,
      cardColorAccents,
    })
  }, [query, includeKb, devices, deviceRoomMap, strips, timelines, advancedMode, cardColorAccents])

  const flatItems = useMemo(() => {
    return groups.flatMap((g) => g.items)
  }, [groups])

  useEffect(() => {
    if (selectedIdx >= flatItems.length) {
      setSelectedIdx(0)
    }
  }, [flatItems.length, selectedIdx])

  const executeItem = useCallback(async (item) => {
    if (!item) return
    closeCommandPalette()

    if (item.kind === 'navigate') {
      navigate(item.path)
      return
    }

    if (item.kind === 'guide') {
      navigate(`/guides?topic=${encodeURIComponent(item.guideId)}`)
      return
    }

    if (item.kind === 'toggleCardAccents') {
      const next = !useUIStore.getState().cardColorAccents
      toggleCardColorAccents()
      addToast({
        message: next
          ? 'Enabled card ambient gradient & color perimeter ring'
          : 'Corporate Clean mode enabled: neutral card surfaces & borders',
        type: 'info',
      })
      return
    }

    if (item.kind === 'resetQuickPalette') {
      resetQuickColorPalette()
      addToast({ message: 'Quick card color palette reset to defaults', type: 'info' })
      return
    }

    if (item.kind === 'masterPower') {
      const onlineDevs = devices.filter((d) => d.is_online === 1)
      if (!item.turnOn) {
        const playingStrips = strips.filter((s) => s.playing)
        await Promise.allSettled([
          ...playingStrips.map((s) => stopStrip(s.id)),
          stopTimeline().catch(() => {}),
          ...onlineDevs.map((d) => sendCommand(d.id, { on: false })),
        ])
        addToast({
          message: `Turned off ${onlineDevs.length} online ${onlineDevs.length === 1 ? 'device' : 'devices'}${playingStrips.length ? ' and active streams' : ''}`,
          type: 'success',
        })
      } else {
        await Promise.allSettled(onlineDevs.map((d) => {
          const bri = d.liveState?.bri ?? 0
          if (bri < 13) return sendCommand(d.id, { on: true, bri: 128, seg: [{ id: 0, bri: 128 }] })
          return sendCommand(d.id, { on: true })
        }))
        addToast({
          message: `Turned on ${onlineDevs.length} online ${onlineDevs.length === 1 ? 'device' : 'devices'}`,
          type: 'success',
        })
      }
      return
    }

    if (item.kind === 'device') {
      const dev = devices.find((d) => d.id === item.deviceId)
      if (!dev) return
      if (dev.is_online !== 1) {
        addToast({ message: `"${dev.name}" is unreachable`, type: 'error' })
        return
      }
      const nextOn = !(dev.liveState?.on ?? false)
      const bri = dev.liveState?.bri ?? 0
      if (nextOn && bri < 13) {
        await sendCommand(dev.id, { on: true, bri: 128, seg: [{ id: 0, bri: 128 }] })
      } else {
        await sendCommand(dev.id, { on: nextOn })
      }
      addToast({ message: `${dev.name}: ${nextOn ? 'ON' : 'OFF'}`, type: 'info' })
      return
    }

    if (item.kind === 'toggleStrip') {
      const st = strips.find((s) => s.id === item.stripId)
      if (!st) return
      if (st.playing) {
        await stopStrip(st.id)
        addToast({ message: `Stopped Virtual Strip "${st.name}"`, type: 'info' })
      } else {
        const last = st.last_play || {}
        await playStrip(st.id, {
          pattern: last.pattern || 'comet',
          params: {
            color1: last.params?.color1 || [56, 189, 248],
            color2: last.params?.color2 || [15, 23, 42],
            speed: last.params?.speed ?? 128,
            direction: last.params?.direction === -1 ? -1 : 1,
          },
        })
        addToast({ message: `Playing Virtual Strip "${st.name}"`, type: 'success' })
      }
      return
    }

    if (item.kind === 'playTimeline') {
      const target = devices.find((d) => d.is_online === 1) || devices[0]
      if (!target) {
        navigate('/studio')
        return
      }
      try {
        await playTimeline(item.timelineId, {
          target_type: 'device',
          target_id: target.id,
          loop: false,
        })
        addToast({ message: `Started Studio timeline on ${target.name}`, type: 'success' })
      } catch {
        navigate('/studio')
      }
    }
  }, [
    closeCommandPalette,
    navigate,
    toggleCardColorAccents,
    resetQuickColorPalette,
    addToast,
    devices,
    strips,
    stopStrip,
    playStrip,
    sendCommand,
    playTimeline,
    stopTimeline,
  ])

  const handleModalKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeCommandPalette()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (flatItems.length > 0) setSelectedIdx((prev) => (prev + 1) % flatItems.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (flatItems.length > 0) setSelectedIdx((prev) => (prev - 1 + flatItems.length) % flatItems.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      executeItem(flatItems[selectedIdx])
    }
  }

  if (!open) return null

  let runningIndex = 0

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeCommandPalette()
      }}
      onKeyDown={handleModalKeyDown}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label="Global Command Palette"
      >
        <div className={styles.searchBar}>
          <span className={styles.searchIcon} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
          <input
            ref={inputRef}
            type="text"
            className={styles.searchInput}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIdx(0)
            }}
            placeholder="Jump to device, run action, play strip, or type ? to search Guides..."
            aria-label="Search commands, devices, and guides"
            autoComplete="off"
          />
          <span className={styles.kbd}>ESC</span>
        </div>

        <div className={styles.scopeRow}>
          <span className={styles.scopeHint}>
            Tip: Type <strong>?</strong> prefix to search Guides &amp; Docs directly
          </span>
          <button
            type="button"
            className={[styles.kbPill, includeKb && styles.kbPillOn].filter(Boolean).join(' ')}
            onClick={toggleIncludeKb}
            title="Toggle whether Guides & Docs appear in Ctrl+K search results"
          >
            <span className={styles.kbDot} aria-hidden="true" />
            <span>{includeKb ? 'KB Search: Included' : 'KB Search: Excluded'}</span>
          </button>
        </div>

        <div className={styles.results}>
          {groups.length === 0 ? (
            <div className={styles.empty}>
              No matching commands, devices{includeKb ? ', or guides' : ''}.
            </div>
          ) : (
            groups.map((grp) => (
              <div key={grp.label}>
                <div className={styles.groupLabel}>{grp.label}</div>
                {grp.items.map((item) => {
                  const idx = runningIndex++
                  const isSelected = idx === selectedIdx
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={[styles.row, isSelected && styles.rowSelected].filter(Boolean).join(' ')}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => executeItem(item)}
                    >
                      <div className={styles.rowMain}>
                        {item.dotColor && (
                          <span
                            className={styles.dot}
                            style={{ backgroundColor: item.dotColor }}
                            aria-hidden="true"
                          />
                        )}
                        <div className={styles.rowText}>
                          <div className={styles.rowTitle}>{item.title}</div>
                          <div className={styles.rowSub}>{item.sub}</div>
                        </div>
                      </div>
                      <span
                        className={[styles.badge, item.isDocs && styles.badgeDocs].filter(Boolean).join(' ')}
                      >
                        {item.badge}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className={styles.footer}>
          <span>Up/Down to navigate • Enter to execute • Manual actions preempt streams</span>
          <span>{flatItems.length} {flatItems.length === 1 ? 'result' : 'results'}</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
