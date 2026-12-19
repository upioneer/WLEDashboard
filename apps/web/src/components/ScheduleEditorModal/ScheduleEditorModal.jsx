import { useState, useEffect } from 'react'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { useStudioStore } from '../../stores/studioStore.js'
import { sortedByName, sortedByLabel } from '../../lib/sort.js'
import { hexToRgb, rgbToHex } from '../../lib/colors.js'
import { buildSolidColorPayload, buildEffectPayload } from '../../lib/commands.js'
import { useUIStore } from '../../stores/uiStore.js'
import { STRIP_PATTERNS } from '../../lib/stripPatterns.js'
import styles from './ScheduleEditorModal.module.css'

const TRIGGER_TYPES = [
  { value: 'time',    label: 'Fixed Time' },
  { value: 'sunrise', label: 'Sunrise' },
  { value: 'sunset',  label: 'Sunset' },
  { value: 'weather', label: 'Weather' },
]

const WEATHER_CONDITIONS = [
  { value: 'thunderstorm', label: 'Thunderstorm' },
  { value: 'rain',         label: 'Rain' },
  { value: 'drizzle',      label: 'Drizzle' },
  { value: 'snow',         label: 'Snow' },
  { value: 'atmosphere',   label: 'Mist / Fog' },
  { value: 'clear_day',    label: 'Clear Day' },
  { value: 'clear_night',  label: 'Clear Night' },
  { value: 'clouds',       label: 'Cloudy' },
  { value: 'extreme',      label: 'Extreme Alert' },
  { value: 'any',          label: 'Any Condition Change' },
]

const DAYS_OF_WEEK = [
  { day: 0, label: 'Sun' },
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
]

function detectDeviceActionMode(payload) {
  if (!payload || typeof payload !== 'object') return 'power'
  if (payload.ps && Number(payload.ps) > 0) return 'preset'
  const seg0 = payload.seg?.[0]
  if (seg0 && typeof seg0.fx === 'number' && seg0.fx > 0) return 'effect'
  if (seg0 && Array.isArray(seg0.col?.[0])) return 'color'
  return 'power'
}

export function ScheduleEditorModal({ schedule = null, onClose, onSave }) {
  const devices      = useDeviceStore(s => s.devices)
  const groups       = useGroupStore(s => s.groups)
  const strips       = useStripStore(s => s.strips)
  const fetchStrips  = useStripStore(s => s.fetchStrips)
  const animations   = useStudioStore(s => s.animations)
  const effects      = useStudioStore(s => s.effects)
  const fetchStudio  = useStudioStore(s => s.fetchStudioData)

  useEffect(() => {
    fetchStrips()
    if (effects.length === 0 || animations.length === 0) fetchStudio()
  }, [fetchStrips, fetchStudio, effects.length, animations.length])

  const initialPayload = schedule?.payload ?? {}
  const initialSeg0 = initialPayload?.seg?.[0] ?? {}

  const [name, setName]                   = useState(schedule?.name ?? '')
  const [triggerType, setTriggerType]     = useState(schedule?.trigger_type ?? 'time')
  const [triggerValue, setTriggerValue]   = useState(schedule?.trigger_value ?? '19:00')
  const [daysOfWeek, setDaysOfWeek]       = useState(
    Array.isArray(schedule?.days_of_week) && schedule.days_of_week.length > 0
      ? schedule.days_of_week
      : [0, 1, 2, 3, 4, 5, 6]
  )
  const [offsetMinutes, setOffsetMinutes] = useState(schedule?.offset_minutes ?? 0)
  const [targetType, setTargetType]       = useState(schedule?.target_type ?? 'device')
  const [targetId, setTargetId]           = useState(schedule?.target_id ?? (devices[0]?.id || ''))

  // Device/Group rich action state
  const [actionMode, setActionMode]       = useState(() => detectDeviceActionMode(initialPayload))
  const [actionPower, setActionPower]     = useState(initialPayload?.on ?? true)
  const [actionBri, setActionBri]         = useState(initialPayload?.bri ?? 255)
  const [actionColor, setActionColor]     = useState(
    Array.isArray(initialSeg0.col?.[0]) ? rgbToHex(...initialSeg0.col[0]) : '#ff9329'
  )
  const [actionFx, setActionFx]           = useState(initialSeg0.fx ?? 9)
  const [actionSpeed, setActionSpeed]     = useState(initialSeg0.sx ?? 128)
  const [actionIntensity, setActionIntensity] = useState(initialSeg0.ix ?? 128)
  const [actionPreset, setActionPreset]   = useState(initialPayload?.ps && initialPayload.ps > 0 ? initialPayload.ps : 1)

  // Virtual Strip action state
  const [stripAction, setStripAction]     = useState(initialPayload?.action ?? 'play')
  const [stripPattern, setStripPattern]   = useState(initialPayload?.pattern ?? 'solid')
  const [stripColor, setStripColor]       = useState(
    rgbToHex(...(initialPayload?.params?.color1 ?? [139, 92, 246])),
  )
  const [stripColor2, setStripColor2]     = useState(
    rgbToHex(...(initialPayload?.params?.color2 ?? [6, 182, 212])),
  )
  const [stripSpeed, setStripSpeed]       = useState(initialPayload?.params?.speed ?? 128)

  // Studio Timeline action state
  const [tlAction, setTlAction]           = useState(initialPayload?.action ?? 'play')
  const [tlTargetType, setTlTargetType]   = useState(initialPayload?.target_type ?? 'device')
  const [tlTargetId, setTlTargetId]       = useState(initialPayload?.target_id ?? (devices[0]?.id || ''))
  const [tlLoop, setTlLoop]               = useState(Boolean(initialPayload?.loop))

  const [enabled, setEnabled]             = useState(schedule?.enabled ?? true)
  const [saving, setSaving]               = useState(false)

  useEffect(() => {
    if (!targetId) {
      if (targetType === 'device'   && devices[0])    setTargetId(devices[0].id)
      if (targetType === 'group'    && groups[0])     setTargetId(groups[0].id)
      if (targetType === 'strip'    && strips[0])     setTargetId(strips[0].id)
      if (targetType === 'timeline' && animations[0]) setTargetId(animations[0].id)
    }
  }, [targetType, devices, groups, strips, animations, targetId])

  useEffect(() => {
    if (targetType === 'timeline' && !tlTargetId) {
      if (tlTargetType === 'device' && devices[0]) setTlTargetId(devices[0].id)
      if (tlTargetType === 'group'  && groups[0])  setTlTargetId(groups[0].id)
      if (tlTargetType === 'strip'  && strips[0])  setTlTargetId(strips[0].id)
    }
  }, [targetType, tlTargetType, tlTargetId, devices, groups, strips])

  const toggleDay = (d) => {
    setDaysOfWeek(prev => {
      if (prev.includes(d)) {
        if (prev.length <= 1) return prev
        return prev.filter(x => x !== d)
      }
      return [...prev, d].sort((a, b) => a - b)
    })
  }

  const buildPayload = () => {
    if (targetType === 'strip') {
      if (stripAction === 'stop') return { action: 'stop' }
      return {
        action: 'play',
        pattern: stripPattern,
        params: {
          color1: hexToRgb(stripColor),
          color2: hexToRgb(stripColor2),
          speed: Number(stripSpeed) || 128,
        },
      }
    }
    if (targetType === 'timeline') {
      if (tlAction === 'stop') return { action: 'stop' }
      return {
        action: 'play',
        target_type: tlTargetType,
        target_id: tlTargetId,
        loop: tlLoop,
      }
    }
    if (actionMode === 'color') {
      return buildSolidColorPayload(actionColor, { brightness: actionBri })
    }
    if (actionMode === 'effect') {
      const fxObj = effects.find(e => e.id === Number(actionFx))
      return buildEffectPayload({
        effectId: Number(actionFx),
        effectName: fxObj?.name || null,
        speed: Number(actionSpeed),
        intensity: Number(actionIntensity),
        color: actionColor,
        brightness: actionBri,
      })
    }
    if (actionMode === 'preset') {
      return { on: true, ps: Math.max(1, Math.min(250, Number(actionPreset) || 1)) }
    }
    return { on: actionPower, bri: actionBri }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim() || !targetId) return
    if (targetType === 'timeline' && tlAction !== 'stop' && !tlTargetId) return
    setSaving(true)

    const resolvedTriggerVal = triggerType === 'weather'
      ? (WEATHER_CONDITIONS.some(w => w.value === triggerValue) ? triggerValue : 'thunderstorm')
      : (triggerType === 'time'
          ? (/^\d{2}:\d{2}$/.test(triggerValue) ? triggerValue : '19:00')
          : triggerValue)

    try {
      await onSave({
        name: name.trim(),
        trigger_type: triggerType,
        trigger_value: resolvedTriggerVal,
        days_of_week: daysOfWeek,
        offset_minutes: triggerType === 'sunrise' || triggerType === 'sunset' ? Number(offsetMinutes) || 0 : 0,
        target_type: targetType,
        target_id: targetId,
        payload: buildPayload(),
        enabled,
      })
      onClose()
    } catch (err) {
      useUIStore.getState().addToast({ message: err?.message || 'Failed to save schedule', type: 'error' })
      setSaving(false)
    }
  }

  useEffect(() => {
    const handleKeyDown = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const stripPatternMeta = STRIP_PATTERNS.find(p => p.id === stripPattern)

  return (
    <div className={styles.overlay} onClick={onClose} role="dialog" aria-modal="true">
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <header className={styles.modalHeader}>
          <h2 className={styles.modalTitle}>
            {schedule ? 'Edit Schedule' : 'Create Schedule'}
          </h2>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close modal">
            <CloseIcon />
          </button>
        </header>

        <form onSubmit={handleSubmit} className={styles.form}>
          {/* Name & Enabled */}
          <div className={styles.row}>
            <label className={styles.fieldLabel}>
              <span>Schedule Name <span className={styles.required}>*</span></span>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Sunset Porch Lights"
                maxLength={64}
                className={styles.textInput}
                required
                autoFocus
              />
            </label>

            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={e => setEnabled(e.target.checked)}
                className={styles.checkbox}
              />
              Enable Schedule
            </label>
          </div>

          {/* Trigger Selection */}
          <div className={styles.fieldLabel}>
            Trigger Type
            <div className={styles.triggerSelector}>
              {TRIGGER_TYPES.map(tt => (
                <button
                  type="button"
                  key={tt.value}
                  className={[styles.triggerBtn, triggerType === tt.value && styles.triggerBtnActive].filter(Boolean).join(' ')}
                  onClick={() => {
                    setTriggerType(tt.value)
                    if (tt.value === 'weather' && !WEATHER_CONDITIONS.some(w => w.value === triggerValue)) {
                      setTriggerValue('thunderstorm')
                    } else if (tt.value === 'time' && !/^\d{2}:\d{2}$/.test(triggerValue)) {
                      setTriggerValue('19:00')
                    }
                  }}
                >
                  {tt.label}
                </button>
              ))}
            </div>
          </div>

          {triggerType === 'time' && (
            <label className={styles.fieldLabel}>
              Time (24h format)
              <input
                type="time"
                value={/^\d{2}:\d{2}$/.test(triggerValue) ? triggerValue : '19:00'}
                onChange={e => setTriggerValue(e.target.value)}
                className={styles.textInput}
                required
              />
            </label>
          )}

          {(triggerType === 'sunrise' || triggerType === 'sunset') && (
            <label className={styles.fieldLabel}>
              Solar Offset (minutes, -180 to +180)
              <div className={styles.inlineGroup}>
                <input
                  type="number"
                  min="-180"
                  max="180"
                  step="5"
                  value={offsetMinutes}
                  onChange={e => setOffsetMinutes(Math.max(-180, Math.min(180, Number(e.target.value) || 0)))}
                  className={styles.numInput}
                />
                <span className={styles.hintText}>
                  {offsetMinutes === 0
                    ? `Exact ${triggerType}`
                    : offsetMinutes < 0
                      ? `${Math.abs(offsetMinutes)} min before ${triggerType}`
                      : `${offsetMinutes} min after ${triggerType}`}
                </span>
              </div>
            </label>
          )}

          {triggerType === 'weather' && (
            <label className={styles.fieldLabel}>
              Condition Trigger
              <select
                value={WEATHER_CONDITIONS.some(w => w.value === triggerValue) ? triggerValue : 'thunderstorm'}
                onChange={e => setTriggerValue(e.target.value)}
                className={styles.selectInput}
              >
                {sortedByLabel(WEATHER_CONDITIONS).map(wc => (
                  <option key={wc.value} value={wc.value}>{wc.label}</option>
                ))}
              </select>
            </label>
          )}

          {/* Days of Week Recurrence */}
          <div className={styles.fieldLabel}>
            Active Days
            <div className={styles.dayPresetRow}>
              <button type="button" className={styles.dayPresetBtn} onClick={() => setDaysOfWeek([0, 1, 2, 3, 4, 5, 6])}>
                Every Day
              </button>
              <button type="button" className={styles.dayPresetBtn} onClick={() => setDaysOfWeek([1, 2, 3, 4, 5])}>
                Weekdays
              </button>
              <button type="button" className={styles.dayPresetBtn} onClick={() => setDaysOfWeek([0, 6])}>
                Weekends
              </button>
            </div>
            <div className={styles.daysRow}>
              {DAYS_OF_WEEK.map(d => (
                <button
                  key={d.day}
                  type="button"
                  className={[styles.dayBtn, daysOfWeek.includes(d.day) && styles.dayBtnActive].filter(Boolean).join(' ')}
                  onClick={() => toggleDay(d.day)}
                  aria-pressed={daysOfWeek.includes(d.day)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {/* Target Selection */}
          <div className={styles.row}>
            <div className={styles.fieldLabel}>
              Target Type
              <select
                value={targetType}
                onChange={e => {
                  const next = e.target.value
                  setTargetType(next)
                  if (next === 'device')   setTargetId(devices[0]?.id || '')
                  if (next === 'group')    setTargetId(groups[0]?.id || '')
                  if (next === 'strip')    setTargetId(strips[0]?.id || '')
                  if (next === 'timeline') setTargetId(animations[0]?.id || '')
                }}
                className={styles.selectInput}
              >
                <option value="device">Single Device</option>
                <option value="group">Group / Zone</option>
                <option value="strip">Virtual Strip</option>
                <option value="timeline">Studio Timeline</option>
              </select>
            </div>

            <div className={styles.fieldLabel}>
              Target
              <select
                value={targetId}
                onChange={e => setTargetId(e.target.value)}
                className={styles.selectInput}
                required
              >
                {targetType === 'device' ? (
                  sortedByName(devices).map(d => <option key={d.id} value={d.id}>{d.name} ({d.ip_address})</option>)
                ) : targetType === 'strip' ? (
                  sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name} ({s.total_leds} LEDs)</option>)
                ) : targetType === 'timeline' ? (
                  sortedByName(animations).map(a => <option key={a.id} value={a.id}>{a.name} ({a.duration_ms}ms)</option>)
                ) : (
                  sortedByName(groups).map(g => <option key={g.id} value={g.id}>{g.name} ({g.type})</option>)
                )}
              </select>
            </div>
          </div>

          {/* Action Settings */}
          <div className={styles.fieldLabel}>
            Action Configuration
            {targetType === 'strip' ? (
              <div className={styles.actionBox}>
                <div className={styles.inlineGroup}>
                  <select
                    value={stripAction}
                    onChange={e => setStripAction(e.target.value)}
                    className={styles.selectInput}
                  >
                    <option value="play">Play</option>
                    <option value="stop">Stop</option>
                  </select>
                  {stripAction !== 'stop' && (
                    <>
                      <select
                        value={stripPattern}
                        onChange={e => setStripPattern(e.target.value)}
                        className={styles.selectInput}
                      >
                        {STRIP_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                      <input
                        type="color"
                        value={stripColor}
                        onChange={e => setStripColor(e.target.value)}
                        className={styles.colorInput}
                        aria-label="Primary pattern color"
                      />
                      {stripPatternMeta?.usesColor2 && (
                        <input
                          type="color"
                          value={stripColor2}
                          onChange={e => setStripColor2(e.target.value)}
                          className={styles.colorInput}
                          aria-label="Secondary pattern color"
                        />
                      )}
                      <input
                        type="number"
                        min="0"
                        max="255"
                        value={stripSpeed}
                        onChange={e => setStripSpeed(Number(e.target.value))}
                        className={styles.numInput}
                        title="Pattern speed (0-255)"
                      />
                    </>
                  )}
                </div>
              </div>
            ) : targetType === 'timeline' ? (
              <div className={styles.actionBox}>
                <div className={styles.inlineGroup}>
                  <select
                    value={tlAction}
                    onChange={e => setTlAction(e.target.value)}
                    className={styles.selectInput}
                  >
                    <option value="play">Play Timeline</option>
                    <option value="stop">Stop Timeline</option>
                  </select>
                  {tlAction !== 'stop' && (
                    <>
                      <select
                        value={tlTargetType}
                        onChange={e => {
                          const nt = e.target.value
                          setTlTargetType(nt)
                          if (nt === 'device') setTlTargetId(devices[0]?.id || '')
                          if (nt === 'group')  setTlTargetId(groups[0]?.id || '')
                          if (nt === 'strip')  setTlTargetId(strips[0]?.id || '')
                        }}
                        className={styles.selectInput}
                      >
                        <option value="device">On Device</option>
                        <option value="group">On Group</option>
                        <option value="strip">On Strip</option>
                      </select>
                      <select
                        value={tlTargetId}
                        onChange={e => setTlTargetId(e.target.value)}
                        className={styles.selectInput}
                        required
                      >
                        {tlTargetType === 'device'
                          ? sortedByName(devices).map(d => <option key={d.id} value={d.id}>{d.name}</option>)
                          : tlTargetType === 'strip'
                            ? sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                            : sortedByName(groups).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                      <label className={styles.checkboxLabel}>
                        <input
                          type="checkbox"
                          checked={tlLoop}
                          onChange={e => setTlLoop(e.target.checked)}
                          className={styles.checkbox}
                        />
                        Loop
                      </label>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className={styles.actionBox}>
                <div className={styles.triggerSelector}>
                  {[
                    { id: 'power', label: 'Power & Bri' },
                    { id: 'color', label: 'Solid Color' },
                    { id: 'effect', label: 'WLED Effect' },
                    { id: 'preset', label: 'WLED Preset' },
                  ].map(m => (
                    <button
                      key={m.id}
                      type="button"
                      className={[styles.triggerBtn, actionMode === m.id && styles.triggerBtnActive].filter(Boolean).join(' ')}
                      onClick={() => setActionMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {actionMode === 'power' && (
                  <div className={styles.inlineGroup}>
                    <label className={styles.checkboxLabel}>
                      <input
                        type="checkbox"
                        checked={actionPower}
                        onChange={e => setActionPower(e.target.checked)}
                        className={styles.checkbox}
                      />
                      Power On
                    </label>
                    {actionPower && (
                      <div className={styles.briRow}>
                        <span>Brightness: {Math.round(actionBri / 255 * 100)}%</span>
                        <input
                          type="range"
                          min="1"
                          max="255"
                          value={actionBri}
                          onChange={e => setActionBri(Number(e.target.value))}
                          className={styles.rangeInput}
                        />
                      </div>
                    )}
                  </div>
                )}

                {actionMode === 'color' && (
                  <div className={styles.inlineGroup}>
                    <input
                      type="color"
                      value={actionColor}
                      onChange={e => setActionColor(e.target.value)}
                      className={styles.colorInput}
                      aria-label="Solid color"
                    />
                    <div className={styles.briRow}>
                      <span>Brightness: {Math.round(actionBri / 255 * 100)}%</span>
                      <input
                        type="range"
                        min="1"
                        max="255"
                        value={actionBri}
                        onChange={e => setActionBri(Number(e.target.value))}
                        className={styles.rangeInput}
                      />
                    </div>
                  </div>
                )}

                {actionMode === 'effect' && (
                  <>
                    <div className={styles.inlineGroup}>
                      <select
                        value={actionFx}
                        onChange={e => setActionFx(Number(e.target.value))}
                        className={styles.selectInput}
                        style={{ flex: 1 }}
                      >
                        {effects.map(ef => (
                          <option key={ef.id} value={ef.id}>#{ef.id} {ef.name}</option>
                        ))}
                      </select>
                      <input
                        type="color"
                        value={actionColor}
                        onChange={e => setActionColor(e.target.value)}
                        className={styles.colorInput}
                        aria-label="Effect primary color"
                      />
                    </div>
                    <div className={styles.inlineGroup}>
                      <div className={styles.briRow}>
                        <span>Bri: {Math.round(actionBri / 255 * 100)}%</span>
                        <input type="range" min="1" max="255" value={actionBri} onChange={e => setActionBri(Number(e.target.value))} className={styles.rangeInput} />
                      </div>
                      <div className={styles.briRow}>
                        <span>Speed: {actionSpeed}</span>
                        <input type="range" min="0" max="255" value={actionSpeed} onChange={e => setActionSpeed(Number(e.target.value))} className={styles.rangeInput} />
                      </div>
                      <div className={styles.briRow}>
                        <span>Int: {actionIntensity}</span>
                        <input type="range" min="0" max="255" value={actionIntensity} onChange={e => setActionIntensity(Number(e.target.value))} className={styles.rangeInput} />
                      </div>
                    </div>
                  </>
                )}

                {actionMode === 'preset' && (
                  <div className={styles.inlineGroup}>
                    <span>WLED Controller Preset Slot (1-250):</span>
                    <input
                      type="number"
                      min="1"
                      max="250"
                      value={actionPreset}
                      onChange={e => setActionPreset(Math.max(1, Math.min(250, Number(e.target.value) || 1)))}
                      className={styles.numInput}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className={styles.modalFooter}>
            <button type="button" className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className={styles.saveSubmitBtn}
              disabled={saving || !name.trim() || !targetId}
              aria-busy={saving}
            >
              {saving ? 'Saving...' : schedule ? 'Save Schedule' : 'Create Schedule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <line x1="2" y1="2" x2="12" y2="12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="12" y1="2" x2="2" y2="12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
