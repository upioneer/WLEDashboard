import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useUIStore } from '../../stores/uiStore.js'
import {
  normalizeHex,
  isDefaultQuickPalette,
  isCustomColorOutsidePalette,
} from '../../lib/colorPalette.js'
import styles from './ColorPickerCompact.module.css'

export function ColorPickerCompact({
  color,
  value,
  disabled = false,
  targetName = 'Device',
  onChange,
  onCommit,
}) {
  const quickColorPalette = useUIStore((s) => s.quickColorPalette)
  const recentCustomColors = useUIStore((s) => s.recentCustomColors)
  const setQuickColorSlot = useUIStore((s) => s.setQuickColorSlot)
  const resetQuickColorPalette = useUIStore((s) => s.resetQuickColorPalette)
  const addRecentCustomColor = useUIStore((s) => s.addRecentCustomColor)
  const addToast = useUIStore((s) => s.addToast)

  const activeHex = normalizeHex(color || value) || '#ff8844'
  const [popOpen, setPopOpen] = useState(false)
  const [focusedSlot, setFocusedSlot] = useState(null)
  const [hexDraft, setHexDraft] = useState(activeHex.toUpperCase())
  const [pos, setPos] = useState({ left: 0, top: 0 })

  const moreBtnRef = useRef(null)
  const popoverRef = useRef(null)

  useEffect(() => {
    setHexDraft(activeHex.toUpperCase())
  }, [activeHex])

  const openPopoverAt = useCallback((anchorEl, slotIdx = null) => {
    if (disabled) return
    const rect = anchorEl?.getBoundingClientRect() || { left: 260, bottom: 260, top: 240 }
    const popW = 274
    const popH = 300
    const left = Math.min(window.innerWidth - popW - 12, Math.max(12, rect.left))
    const top = rect.bottom + 8 + popH > window.innerHeight - 10
      ? Math.max(12, rect.top - popH - 8)
      : rect.bottom + 8

    setPos({ left, top })
    setFocusedSlot(slotIdx)
    setPopOpen(true)
  }, [disabled])

  useEffect(() => {
    if (!popOpen) return

    const onPointerDown = (e) => {
      const pop = popoverRef.current
      const path = typeof e.composedPath === 'function' ? e.composedPath() : []
      if (pop && (path.includes(pop) || pop.contains(e.target))) return
      if (moreBtnRef.current && moreBtnRef.current.contains(e.target)) return
      setPopOpen(false)
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') setPopOpen(false)
    }

    const onDismiss = () => setPopOpen(false)

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onDismiss, true)
    window.addEventListener('resize', onDismiss)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('resize', onDismiss)
    }
  }, [popOpen])

  const commitDeviceColor = useCallback((hex, recordAsCustom = false) => {
    if (disabled) return
    const clean = normalizeHex(hex)
    if (!clean) return
    setHexDraft(clean.toUpperCase())
    onChange?.(clean)
    onCommit?.(clean)
    if (recordAsCustom) {
      addRecentCustomColor(clean)
    }
  }, [disabled, onChange, onCommit, addRecentCustomColor])

  const handleApplyHex = useCallback(() => {
    const clean = normalizeHex(hexDraft)
    if (!clean) {
      addToast({ message: 'Enter a valid 6-digit hex color (e.g. #14B8A6)', type: 'error' })
      return
    }
    commitDeviceColor(clean, true)
  }, [hexDraft, addToast, commitDeviceColor])

  const handleSlotEdit = useCallback((slotIdx, newHex) => {
    const clean = normalizeHex(newHex)
    if (!clean) return
    setQuickColorSlot(slotIdx, clean)
    addToast({ message: `Updated quick slot ${slotIdx + 1} to ${clean.toUpperCase()}`, type: 'info', duration: 2000 })
  }, [setQuickColorSlot, addToast])

  const handleResetPalette = useCallback(() => {
    resetQuickColorPalette()
    setFocusedSlot(null)
    addToast({ message: 'Quick color palette reset to defaults', type: 'info', duration: 2200 })
  }, [resetQuickColorPalette, addToast])

  const isCustomActive = isCustomColorOutsidePalette(activeHex, quickColorPalette)
  const paletteIsDefault = isDefaultQuickPalette(quickColorPalette)

  return (
    <div
      className={[styles.wrapper, disabled && styles.disabled].filter(Boolean).join(' ')}
      aria-label="Color picker"
      aria-disabled={disabled}
    >
      <div className={styles.presetsRow}>
        {quickColorPalette.map((preset, idx) => (
          <button
            key={`${idx}-${preset}`}
            type="button"
            disabled={disabled}
            className={[
              styles.presetSwatch,
              activeHex === preset && styles.presetActive,
            ].filter(Boolean).join(' ')}
            style={{ backgroundColor: preset }}
            onClick={(e) => {
              e.stopPropagation()
              commitDeviceColor(preset, false)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              openPopoverAt(e.currentTarget, idx)
            }}
            aria-label={`Select color ${preset}`}
            title={`Apply ${preset.toUpperCase()} (Right-click to edit slot ${idx + 1})`}
          />
        ))}

        <button
          ref={moreBtnRef}
          type="button"
          disabled={disabled}
          className={[styles.moreBtn, isCustomActive && !disabled && styles.moreBtnCustom].filter(Boolean).join(' ')}
          onClick={(e) => {
            e.stopPropagation()
            if (popOpen) setPopOpen(false)
            else openPopoverAt(e.currentTarget, null)
          }}
          aria-label={`Custom color and edit palette for ${targetName}`}
          aria-expanded={popOpen}
          title="Custom color, recent colors & edit quick palette"
        >
          {isCustomActive && !disabled ? (
            <span className={styles.customDot} style={{ backgroundColor: activeHex }} aria-hidden="true" />
          ) : '+'}
        </button>
      </div>

      <span className={styles.activeHexHint}>{activeHex.toUpperCase()}</span>

      {popOpen && createPortal(
        <div
          ref={popoverRef}
          className={styles.popover}
          style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
          role="dialog"
          aria-label={`${targetName} Color and Quick Palette Editor`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles.popHead}>
            <span className={styles.popTitle}>{targetName} • Color &amp; Palette</span>
            <button
              type="button"
              className={styles.popClose}
              onClick={() => setPopOpen(false)}
              aria-label="Close color editor"
            >
              x
            </button>
          </div>

          <div className={styles.popSection}>
            <div className={styles.popLabelRow}>
              <span className={styles.popLabel}>Custom Color</span>
              <span className={styles.popMeta}>Applies solid</span>
            </div>
            <div className={styles.pickerRow}>
              <label className={styles.nativeWrap} style={{ backgroundColor: activeHex }} title="Pick custom color">
                <input
                  type="color"
                  value={activeHex}
                  onChange={(e) => commitDeviceColor(e.target.value, true)}
                  aria-label="Custom color picker"
                />
              </label>
              <input
                type="text"
                className={styles.hexInput}
                maxLength={7}
                value={hexDraft}
                onChange={(e) => setHexDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleApplyHex()
                  }
                }}
                aria-label="Custom hex color"
              />
              <button type="button" className={styles.applyBtn} onClick={handleApplyHex}>
                Apply
              </button>
            </div>
          </div>

          <div className={styles.popSection}>
            <div className={styles.popLabelRow}>
              <span className={styles.popLabel}>Recent Custom Colors</span>
              <span className={styles.popMeta}>Shared</span>
            </div>
            {recentCustomColors.length > 0 ? (
              <div className={styles.swatchGrid}>
                {recentCustomColors.map((recentHex) => (
                  <button
                    key={recentHex}
                    type="button"
                    className={[
                      styles.recentSwatch,
                      activeHex === recentHex && styles.presetActive,
                    ].filter(Boolean).join(' ')}
                    style={{ backgroundColor: recentHex }}
                    onClick={() => commitDeviceColor(recentHex, true)}
                    title={`Apply recent custom ${recentHex.toUpperCase()}`}
                    aria-label={`Apply recent custom color ${recentHex}`}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.hintText}>
                Pick a custom color above to reuse it across any card.
              </div>
            )}
          </div>

          <div className={[styles.popSection, styles.popSectionDivider].join(' ')}>
            <div className={styles.popLabelRow}>
              <span className={styles.popLabel}>Quick Palette (6 Slots)</span>
              <button
                type="button"
                className={styles.resetLink}
                disabled={paletteIsDefault}
                onClick={handleResetPalette}
              >
                Reset Palette
              </button>
            </div>
            <div className={styles.swatchGrid}>
              {quickColorPalette.map((slotHex, idx) => (
                <label
                  key={idx}
                  className={[styles.slotItem, focusedSlot === idx && styles.slotFocused].filter(Boolean).join(' ')}
                  style={{ backgroundColor: slotHex }}
                  title={`Click to customize slot ${idx + 1} (${slotHex.toUpperCase()})`}
                >
                  <input
                    type="color"
                    value={slotHex}
                    onChange={(e) => handleSlotEdit(idx, e.target.value)}
                    aria-label={`Edit quick palette slot ${idx + 1}`}
                  />
                </label>
              ))}
            </div>
            <div className={styles.hintText}>
              {focusedSlot !== null ? (
                <>
                  Slot {focusedSlot + 1} selected. Pick a color or{' '}
                  <button
                    type="button"
                    className={styles.inlineAction}
                    onClick={() => handleSlotEdit(focusedSlot, activeHex)}
                  >
                    set slot {focusedSlot + 1} to {activeHex.toUpperCase()}
                  </button>.
                </>
              ) : (
                'Click any slot to customize it across all cards, or right-click a card swatch.'
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
