import { useState, useEffect, useRef } from 'react'
import { useUIStore } from '../../stores/uiStore.js'
import styles from './Slider.module.css'

/**
 * Brightness/value slider.
 * The track fill reacts to the current value (neutral slate in Corporate Clean
 * mode, or live device color when card color accents are enabled).
 * On release, the parent commits the value to the API (with debounce).
 */
export function Slider({
  value = 0,
  onChange,
  onCommit,
  color = null,
  neutral,
  min = 0,
  max = 100,
  step = 1,
  label,
  id,
  disabled = false,
}) {
  const cardColorAccents = useUIStore((s) => s.cardColorAccents)
  const useNeutral = neutral !== undefined ? neutral : !cardColorAccents

  const [internalVal, setInternalVal] = useState(value)
  const isDraggingRef = useRef(false)

  useEffect(() => {
    if (!isDraggingRef.current) {
      setInternalVal(value)
    }
  }, [value])

  const displayVal = isDraggingRef.current ? internalVal : value
  const pct = Math.round(((displayVal - min) / (max - min)) * 100)

  const fillColor = useNeutral ? '#94a3b8' : (color || 'var(--accent-amber)')

  const trackStyle = {
    background: disabled
      ? 'var(--surface-input)'
      : `linear-gradient(to right, ${fillColor} 0%, ${fillColor} ${pct}%, var(--surface-overlay) ${pct}%)`,
  }

  const thumbGlow = !useNeutral && !disabled && color && pct > 0
    ? { boxShadow: `0 0 ${6 + pct * 0.12}px 2px ${color}66` }
    : {}

  const handlePointerDown = () => {
    if (disabled) return
    isDraggingRef.current = true
  }

  const handleChange = (e) => {
    if (disabled) return
    const val = Number(e.target.value)
    isDraggingRef.current = true
    setInternalVal(val)
    onChange?.(val)
  }

  const commitValue = (rawVal) => {
    if (disabled || !isDraggingRef.current) return
    const val = Number(rawVal)
    isDraggingRef.current = false
    setInternalVal(val)
    onCommit?.(val)
  }

  const handlePointerUp = (e) => {
    commitValue(e.target.value)
  }

  const handlePointerCancel = (e) => {
    commitValue(e.target.value)
  }

  const handleBlur = (e) => {
    commitValue(e.target.value)
  }

  const handleKeyUp = (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      commitValue(e.target.value)
    }
  }

  return (
    <div
      className={[styles.wrapper, disabled && styles.disabled].filter(Boolean).join(' ')}
      aria-disabled={disabled}
    >
      {label && (
        <div className={styles.header}>
          <label htmlFor={id} className={[styles.label, disabled && styles.labelDisabled].filter(Boolean).join(' ')}>{label}</label>
          <span className={styles.value}>{pct}%</span>
        </div>
      )}
      <div className={styles.track} style={trackStyle}>
        <div
          className={styles.thumbOverlay}
          style={{
            left: `${pct}%`,
            backgroundColor: disabled
              ? 'var(--text-tertiary)'
              : useNeutral
                ? '#f1f5f9'
                : color && pct > 0 ? color : 'var(--text-primary)',
            boxShadow: thumbGlow.boxShadow ?? 'var(--shadow-1)',
            opacity: disabled ? 0.4 : 1,
          }}
        />
        <input
          type="range"
          id={id}
          min={min}
          max={max}
          step={step}
          value={displayVal}
          disabled={disabled}
          onChange={handleChange}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onBlur={handleBlur}
          onKeyUp={handleKeyUp}
          className={styles.input}
          aria-valuenow={displayVal}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-label={label}
        />
      </div>
    </div>
  )
}
