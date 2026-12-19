import { useState, useEffect, useCallback } from 'react'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { useStudioStore } from '../../stores/studioStore.js'
import { sortedByName } from '../../lib/sort.js'
import { hexToRgb, rgbToHex } from '../../lib/colors.js'
import { buildSolidColorPayload, buildEffectPayload } from '../../lib/commands.js'
import { useUIStore } from '../../stores/uiStore.js'
import { STRIP_PATTERNS } from '../../lib/stripPatterns.js'
import styles from './RoutineEditorModal.module.css'

function detectStepMode(step) {
  const p = step?.payload ?? {}
  if (p.ps && Number(p.ps) > 0) return 'preset'
  const seg0 = p.seg?.[0]
  if (seg0 && typeof seg0.fx === 'number' && seg0.fx > 0) return 'effect'
  if (seg0 && Array.isArray(seg0.col?.[0])) return 'color'
  return 'power'
}

export function RoutineEditorModal({ routine = null, onClose, onSave }) {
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

  const [name, setName]               = useState(routine?.name ?? '')
  const [description, setDescription] = useState(routine?.description ?? '')
  const [steps, setSteps]             = useState(routine?.steps ?? [])
  const [enabled, setEnabled]         = useState(routine?.enabled ?? true)
  const [saving, setSaving]           = useState(false)

  const addStep = useCallback(() => {
    const defaultTarget = devices[0]?.id
      ? { target_type: 'device', target_id: devices[0].id }
      : { target_type: 'group', target_id: groups[0]?.id || '' }
    setSteps(prev => [
      ...prev,
      {
        target_type: defaultTarget.target_type,
        target_id: defaultTarget.target_id,
        payload: { on: true, bri: 255 },
        delay_ms: 0,
      },
    ])
  }, [devices, groups])

  const updateStep = useCallback((index, patch) => {
    setSteps(prev => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }, [])

  const updateStepPayload = useCallback((index, payloadField, value) => {
    setSteps(prev => prev.map((s, i) => (
      i === index ? { ...s, payload: { ...s.payload, [payloadField]: value } } : s
    )))
  }, [])

  const moveStep = useCallback((index, dir) => {
    setSteps(prev => {
      const target = index + dir
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }, [])

  const removeStep = useCallback((index) => {
    setSteps(prev => prev.filter((_, i) => i !== index))
  }, [])

  const switchDeviceStepMode = (idx, step, mode) => {
    const bri = step.payload?.bri ?? 255
    const seg0 = step.payload?.seg?.[0] ?? {}
    const hex = Array.isArray(seg0.col?.[0]) ? rgbToHex(...seg0.col[0]) : '#ff9329'
    if (mode === 'power') {
      updateStep(idx, { payload: { on: true, bri } })
    } else if (mode === 'color') {
      updateStep(idx, { payload: buildSolidColorPayload(hex, { brightness: bri }) })
    } else if (mode === 'effect') {
      const fxObj = effects.find(e => e.id === 9) || effects[0]
      updateStep(idx, {
        payload: buildEffectPayload({
          effectId: fxObj?.id ?? 9,
          effectName: fxObj?.name ?? 'Rainbow',
          speed: 128,
          intensity: 128,
          color: hex,
          brightness: bri,
        }),
      })
    } else if (mode === 'preset') {
      updateStep(idx, { payload: { on: true, ps: 1 } })
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)

    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        steps,
        enabled,
      })
      onClose()
    } catch (err) {
      useUIStore.getState().addToast({ message: err?.message || 'Failed to save routine', type: 'error' })
      setSaving(false)
    }
  }

  useEffect(() => {
    const handleKeyDown = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div className={styles.overlay} onClick={onClose} role="dialog" aria-modal="true">
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <header className={styles.modalHeader}>
          <h2 className={styles.modalTitle}>
            {routine ? 'Edit Routine Timeline' : 'Create Routine Timeline'}
          </h2>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close modal">
            <CloseIcon />
          </button>
        </header>

        <form onSubmit={handleSubmit} className={styles.form}>
          {/* Name & Enabled */}
          <div className={styles.row}>
            <label className={styles.fieldLabel}>
              <span>Routine Name <span className={styles.required}>*</span></span>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Evening Wind Down"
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
              Active
            </label>
          </div>

          <label className={styles.fieldLabel}>
            Description
            <input
              type="text"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="e.g. Dims lights over 3 steps before shutoff"
              className={styles.textInput}
            />
          </label>

          {/* Steps Timeline Builder */}
          <div className={styles.fieldLabel}>
            <div className={styles.stepHeaderRow}>
              <span>Timeline Steps ({steps.length})</span>
              <button type="button" className={styles.addStepBtn} onClick={addStep}>
                + Add Step
              </button>
            </div>

            <div className={styles.stepsTimeline}>
              {steps.length === 0 ? (
                <div className={styles.emptySteps}>
                  No steps in timeline. Click "+ Add Step" to begin building a multi-step lighting routine.
                </div>
              ) : (
                steps.map((step, idx) => {
                  const mode = (step.target_type === 'device' || step.target_type === 'group')
                    ? detectStepMode(step)
                    : null
                  const seg0 = step.payload?.seg?.[0] ?? {}
                  const stepHex = Array.isArray(seg0.col?.[0]) ? rgbToHex(...seg0.col[0]) : '#ff9329'
                  return (
                    <div key={idx} className={styles.stepCard}>
                      <div className={styles.stepSideActions}>
                        <div className={styles.stepBadge}>Step {idx + 1}</div>
                        <div style={{ display: 'flex', gap: '3px' }}>
                          <button
                            type="button"
                            className={styles.moveBtn}
                            disabled={idx === 0}
                            onClick={() => moveStep(idx, -1)}
                            title="Move step up"
                            aria-label={`Move step ${idx + 1} up`}
                          >
                            Up
                          </button>
                          <button
                            type="button"
                            className={styles.moveBtn}
                            disabled={idx === steps.length - 1}
                            onClick={() => moveStep(idx, 1)}
                            title="Move step down"
                            aria-label={`Move step ${idx + 1} down`}
                          >
                            Dn
                          </button>
                        </div>
                      </div>

                      <div className={styles.stepControls}>
                        <div className={styles.stepRow}>
                          <select
                            value={step.target_type}
                            onChange={e => {
                              const newType = e.target.value
                              const newId = newType === 'device'
                                ? (devices[0]?.id || '')
                                : newType === 'strip'
                                  ? (strips[0]?.id || '')
                                  : newType === 'timeline'
                                    ? (animations[0]?.id || '')
                                    : (groups[0]?.id || '')
                              const newPayload = newType === 'strip'
                                ? { action: 'play', pattern: 'solid', params: { color1: [139, 92, 246] } }
                                : newType === 'timeline'
                                  ? { action: 'play', target_type: 'device', target_id: devices[0]?.id || '', loop: false }
                                  : { on: true, bri: 255 }
                              updateStep(idx, { target_type: newType, target_id: newId, payload: newPayload })
                            }}
                            className={styles.selectInput}
                          >
                            <option value="device">Device</option>
                            <option value="group">Group</option>
                            <option value="strip">Strip</option>
                            <option value="timeline">Timeline</option>
                          </select>

                          <select
                            value={step.target_id}
                            onChange={e => updateStep(idx, { target_id: e.target.value })}
                            className={styles.selectInput}
                          >
                            {step.target_type === 'device' ? (
                              sortedByName(devices).map(d => <option key={d.id} value={d.id}>{d.name}</option>)
                            ) : step.target_type === 'strip' ? (
                              sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                            ) : step.target_type === 'timeline' ? (
                              sortedByName(animations).map(a => <option key={a.id} value={a.id}>{a.name}</option>)
                            ) : (
                              sortedByName(groups).map(g => <option key={g.id} value={g.id}>{g.name}</option>)
                            )}
                          </select>

                          {step.target_type === 'strip' || step.target_type === 'timeline' ? (
                            <select
                              value={step.payload?.action ?? 'play'}
                              onChange={e => updateStepPayload(idx, 'action', e.target.value)}
                              className={styles.selectInput}
                            >
                              <option value="play">Play</option>
                              <option value="stop">Stop</option>
                            </select>
                          ) : (
                            <select
                              value={mode}
                              onChange={e => switchDeviceStepMode(idx, step, e.target.value)}
                              className={styles.selectInput}
                              aria-label={`Step ${idx + 1} action mode`}
                            >
                              <option value="power">Power &amp; Bri</option>
                              <option value="color">Solid Color</option>
                              <option value="effect">WLED Effect</option>
                              <option value="preset">Preset ID</option>
                            </select>
                          )}
                        </div>

                        <div className={styles.stepRow}>
                          <label className={styles.smallLabel}>
                            Delay (s)
                            <input
                              type="number"
                              min="0"
                              max="600"
                              value={Math.round((step.delay_ms || 0) / 1000)}
                              onChange={e => updateStep(idx, { delay_ms: Math.max(0, Number(e.target.value) * 1000) })}
                              className={styles.numInput}
                            />
                          </label>

                          {step.target_type === 'strip' ? (
                            step.payload?.action !== 'stop' && (
                              <>
                                <label className={styles.smallLabel}>
                                  Pattern
                                  <select
                                    value={step.payload?.pattern ?? 'solid'}
                                    onChange={e => updateStepPayload(idx, 'pattern', e.target.value)}
                                    className={styles.selectInput}
                                  >
                                    {STRIP_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                                  </select>
                                </label>
                                <label className={styles.smallLabel}>
                                  Color
                                  <input
                                    type="color"
                                    value={rgbToHex(...(step.payload?.params?.color1 ?? [139, 92, 246]))}
                                    onChange={e => updateStepPayload(idx, 'params', {
                                      ...step.payload?.params,
                                      color1: hexToRgb(e.target.value),
                                    })}
                                    className={styles.colorInput}
                                  />
                                </label>
                              </>
                            )
                          ) : step.target_type === 'timeline' ? (
                            step.payload?.action !== 'stop' && (
                              <>
                                <select
                                  value={step.payload?.target_type ?? 'device'}
                                  onChange={e => {
                                    const nt = e.target.value
                                    const nid = nt === 'device' ? (devices[0]?.id || '') : nt === 'strip' ? (strips[0]?.id || '') : (groups[0]?.id || '')
                                    updateStep(idx, { payload: { ...step.payload, target_type: nt, target_id: nid } })
                                  }}
                                  className={styles.selectInput}
                                >
                                  <option value="device">On Device</option>
                                  <option value="group">On Group</option>
                                  <option value="strip">On Strip</option>
                                </select>
                                <select
                                  value={step.payload?.target_id ?? ''}
                                  onChange={e => updateStepPayload(idx, 'target_id', e.target.value)}
                                  className={styles.selectInput}
                                >
                                  {(step.payload?.target_type ?? 'device') === 'device'
                                    ? sortedByName(devices).map(d => <option key={d.id} value={d.id}>{d.name}</option>)
                                    : (step.payload?.target_type === 'strip')
                                      ? sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                                      : sortedByName(groups).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                                </select>
                                <label className={styles.powerLabel}>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(step.payload?.loop)}
                                    onChange={e => updateStepPayload(idx, 'loop', e.target.checked)}
                                    className={styles.checkbox}
                                  />
                                  Loop
                                </label>
                              </>
                            )
                          ) : mode === 'color' ? (
                            <>
                              <label className={styles.smallLabel}>
                                Color
                                <input
                                  type="color"
                                  value={stepHex}
                                  onChange={e => updateStep(idx, {
                                    payload: buildSolidColorPayload(e.target.value, { brightness: step.payload?.bri ?? 255 }),
                                  })}
                                  className={styles.colorInput}
                                />
                              </label>
                              <label className={styles.smallLabel}>
                                Bri ({Math.round((step.payload?.bri ?? 255) / 255 * 100)}%)
                                <input
                                  type="range"
                                  min="1"
                                  max="255"
                                  value={step.payload?.bri ?? 255}
                                  onChange={e => updateStepPayload(idx, 'bri', Number(e.target.value))}
                                  className={styles.rangeInput}
                                />
                              </label>
                            </>
                          ) : mode === 'effect' ? (
                            <>
                              <select
                                value={seg0.fx ?? 9}
                                onChange={e => {
                                  const fxId = Number(e.target.value)
                                  const fxObj = effects.find(ef => ef.id === fxId)
                                  updateStep(idx, {
                                    payload: buildEffectPayload({
                                      effectId: fxId,
                                      effectName: fxObj?.name || null,
                                      speed: seg0.sx ?? 128,
                                      intensity: seg0.ix ?? 128,
                                      color: stepHex,
                                      brightness: step.payload?.bri ?? 255,
                                    }),
                                  })
                                }}
                                className={styles.selectInput}
                              >
                                {effects.map(ef => (
                                  <option key={ef.id} value={ef.id}>#{ef.id} {ef.name}</option>
                                ))}
                              </select>
                              <input
                                type="color"
                                value={stepHex}
                                onChange={e => {
                                  const fxId = seg0.fx ?? 9
                                  const fxObj = effects.find(ef => ef.id === fxId)
                                  updateStep(idx, {
                                    payload: buildEffectPayload({
                                      effectId: fxId,
                                      effectName: fxObj?.name || null,
                                      speed: seg0.sx ?? 128,
                                      intensity: seg0.ix ?? 128,
                                      color: e.target.value,
                                      brightness: step.payload?.bri ?? 255,
                                    }),
                                  })
                                }}
                                className={styles.colorInput}
                              />
                            </>
                          ) : mode === 'preset' ? (
                            <label className={styles.smallLabel}>
                              Preset #
                              <input
                                type="number"
                                min="1"
                                max="250"
                                value={step.payload?.ps ?? 1}
                                onChange={e => updateStep(idx, {
                                  payload: { on: true, ps: Math.max(1, Math.min(250, Number(e.target.value) || 1)) },
                                })}
                                className={styles.numInput}
                              />
                            </label>
                          ) : (
                            <>
                              <label className={styles.powerLabel}>
                                <input
                                  type="checkbox"
                                  checked={step.payload?.on ?? true}
                                  onChange={e => updateStepPayload(idx, 'on', e.target.checked)}
                                  className={styles.checkbox}
                                />
                                Power
                              </label>
                              {step.payload?.on && (
                                <label className={styles.smallLabel}>
                                  Bri ({Math.round((step.payload?.bri ?? 255) / 255 * 100)}%)
                                  <input
                                    type="range"
                                    min="1"
                                    max="255"
                                    value={step.payload?.bri ?? 255}
                                    onChange={e => updateStepPayload(idx, 'bri', Number(e.target.value))}
                                    className={styles.rangeInput}
                                  />
                                </label>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        className={styles.removeStepBtn}
                        onClick={() => removeStep(idx)}
                        title="Remove step"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Footer */}
          <div className={styles.modalFooter}>
            <button type="button" className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className={styles.saveSubmitBtn}
              disabled={saving || !name.trim() || steps.length === 0}
              aria-busy={saving}
            >
              {saving ? 'Saving...' : routine ? 'Save Routine' : 'Create Routine'}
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

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <polyline points="1,3 2.5,3 13,3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M2.5 3l.7 9a1 1 0 001 .9h5.6a1 1 0 001-.9l.7-9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
