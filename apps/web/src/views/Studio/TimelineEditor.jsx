import { useState, useEffect, useRef } from 'react'
import { useStudioStore } from '../../stores/studioStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { sortedByName } from '../../lib/sort.js'
import { hexToRgb } from '../../lib/colors.js'
import { STRIP_PATTERNS } from '../../lib/stripPatterns.js'
import styles from './TimelineEditor.module.css'

export function TimelineEditor() {
  const animations         = useStudioStore(s => s.animations)
  const effects            = useStudioStore(s => s.effects)
  const saveAnimation      = useStudioStore(s => s.saveAnimation)
  const deleteAnimation    = useStudioStore(s => s.deleteAnimation)
  const isPlaying          = useStudioStore(s => s.isPlaying)
  const playheadMs         = useStudioStore(s => s.playheadMs)
  const setPlaying         = useStudioStore(s => s.setPlaying)
  const setPlayheadMs      = useStudioStore(s => s.setPlayheadMs)
  const selectedEffectId   = useStudioStore(s => s.selectedEffectId)
  const selectedEffectName = useStudioStore(s => s.selectedEffectName)
  const speed              = useStudioStore(s => s.speed)
  const intensity          = useStudioStore(s => s.intensity)
  const previewColor       = useStudioStore(s => s.previewColor)
  const setEffect          = useStudioStore(s => s.setEffect)
  const setSpeed           = useStudioStore(s => s.setSpeed)
  const setIntensity       = useStudioStore(s => s.setIntensity)
  const setPreviewColor    = useStudioStore(s => s.setPreviewColor)
  const timelineStatus     = useStudioStore(s => s.timelineStatus)
  const playTimeline       = useStudioStore(s => s.playTimeline)
  const stopTimeline       = useStudioStore(s => s.stopTimeline)
  const fetchTimelineStatus = useStudioStore(s => s.fetchTimelineStatus)

  const devices            = useDeviceStore(s => s.devices)
  const groups             = useGroupStore(s => s.groups)
  const strips             = useStripStore(s => s.strips)
  const fetchStrips        = useStripStore(s => s.fetchStrips)
  const addToast           = useUIStore(s => s.addToast)

  const [editingAnimId, setEditingAnimId] = useState(null)
  const [animName, setAnimName]           = useState('Custom Wave Sequence')
  const [durationMs, setDurationMs]       = useState(5000)
  const [keyframes, setKeyframes]         = useState([
    { time_ms: 0, bri: 255, col: '#ff0055', fx: 9, fxName: 'Rainbow', sx: 128, ix: 128 },
    { time_ms: 2500, bri: 200, col: '#00ffcc', fx: 27, fxName: 'Android', sx: 180, ix: 150 },
    { time_ms: 5000, bri: 255, col: '#8b5cf6', fx: 38, fxName: 'Aura', sx: 128, ix: 200 },
  ])
  const [selectedKfIndex, setSelectedKfIndex] = useState(null)
  const [kfStripId, setKfStripId] = useState('')
  const [kfPattern, setKfPattern] = useState('solid')

  // Live hardware target playback controls
  const [hwTargetType, setHwTargetType] = useState('device')
  const [hwTargetId, setHwTargetId]     = useState('')
  const [hwLoop, setHwLoop]             = useState(true)
  const [hwBusy, setHwBusy]             = useState(false)

  useEffect(() => {
    fetchStrips()
    fetchTimelineStatus().catch(() => {})
  }, [fetchStrips, fetchTimelineStatus])

  // Local preview scrubber clock
  const timerRef = useRef(null)
  useEffect(() => {
    if (isPlaying) {
      const interval = 50
      timerRef.current = setInterval(() => {
        const current = useStudioStore.getState().playheadMs
        const next = current + interval
        setPlayheadMs(next >= durationMs ? 0 : next)
      }, interval)
    } else if (timerRef.current) {
      clearInterval(timerRef.current)
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [isPlaying, durationMs, setPlayheadMs])

  useEffect(() => () => setPlaying(false), [setPlaying])

  // Sync the pinned PixelStripCanvas simulator to whichever keyframe is active at playheadMs
  const lastSyncedKfRef = useRef(null)
  useEffect(() => {
    if (!keyframes.length) return
    let active = keyframes[0]
    for (const kf of keyframes) {
      if ((kf.time_ms ?? 0) <= playheadMs) active = kf
    }
    const sig = `${active.time_ms}|${active.fx}|${active.col}|${active.sx}|${active.ix}`
    if (lastSyncedKfRef.current === sig) return
    lastSyncedKfRef.current = sig
    const fxMatch = effects.find(e => e.id === (active.fx ?? 0))
    setEffect(active.fx ?? 0, active.fxName || fxMatch?.name || 'Solid')
    if (active.col) setPreviewColor(active.col)
    if (active.sx !== undefined) setSpeed(active.sx)
    if (active.ix !== undefined) setIntensity(active.ix)
  }, [playheadMs, keyframes, effects, setEffect, setPreviewColor, setSpeed, setIntensity])

  const handleAddKeyframe = () => {
    const newKf = {
      time_ms: Math.round(playheadMs),
      bri: 255,
      col: previewColor,
      fx: selectedEffectId,
      fxName: selectedEffectName,
      sx: speed,
      ix: intensity,
      ...(kfStripId ? {
        strip_id: kfStripId,
        strip_pattern: kfPattern,
        strip_params: { color1: hexToRgb(previewColor) },
      } : {}),
    }
    const updated = [...keyframes, newKf].sort((a, b) => a.time_ms - b.time_ms)
    setKeyframes(updated)
    setSelectedKfIndex(updated.indexOf(newKf))
    addToast({ message: `Added keyframe at ${Math.round(playheadMs)}ms`, type: 'success' })
  }

  const handleUpdateKeyframe = (index, patch) => {
    const next = keyframes.map((kf, i) => (i === index ? { ...kf, ...patch } : kf))
    let nextSelected = selectedKfIndex
    if (patch.time_ms !== undefined) {
      const edited = next[index]
      next.sort((a, b) => (a.time_ms ?? 0) - (b.time_ms ?? 0))
      nextSelected = next.indexOf(edited)
    }
    setKeyframes(next)
    if (nextSelected !== selectedKfIndex) setSelectedKfIndex(nextSelected)
  }

  const handleDeleteKeyframe = (index) => {
    setKeyframes(keyframes.filter((_, i) => i !== index))
    if (selectedKfIndex === index) setSelectedKfIndex(null)
    else if (selectedKfIndex !== null && selectedKfIndex > index) setSelectedKfIndex(selectedKfIndex - 1)
  }

  const persistTimeline = async ({ asNew = false } = {}) => {
    if (!animName.trim()) {
      addToast({ message: 'Enter an animation name first', type: 'error' })
      return null
    }
    const saved = await saveAnimation({
      ...(!asNew && editingAnimId ? { id: editingAnimId } : {}),
      name: animName.trim(),
      duration_ms: durationMs,
      timeline: keyframes,
    })
    if (saved?.id) setEditingAnimId(saved.id)
    return saved
  }

  const handleSaveTimeline = async (asNew = false) => {
    try {
      const saved = await persistTimeline({ asNew })
      if (saved) {
        addToast({
          message: !asNew && editingAnimId
            ? `Updated timeline "${saved.name}"`
            : `Saved timeline "${saved.name}"`,
          type: 'success',
        })
      }
    } catch {
      addToast({ message: 'Failed to save timeline animation', type: 'error' })
    }
  }

  const handlePlayToHardware = async () => {
    if (!hwTargetId) {
      addToast({ message: 'Select a target device, group, or virtual strip first', type: 'error' })
      return
    }
    if (keyframes.length === 0) {
      addToast({ message: 'Add at least one keyframe before playing to hardware', type: 'error' })
      return
    }
    setHwBusy(true)
    try {
      const saved = await persistTimeline({ asNew: false })
      if (!saved?.id) return
      await playTimeline(saved.id, {
        target_type: hwTargetType,
        target_id: hwTargetId,
        loop: hwLoop,
      })
      addToast({ message: `Playing "${saved.name}" to hardware${hwLoop ? ' (looping)' : ''}`, type: 'success' })
    } catch (err) {
      addToast({ message: err.message || 'Failed to start hardware timeline playback', type: 'error' })
    } finally {
      setHwBusy(false)
    }
  }

  const handleStopHardware = async () => {
    setHwBusy(true)
    try {
      await stopTimeline()
      addToast({ message: 'Stopped hardware timeline playback', type: 'info' })
    } catch (err) {
      addToast({ message: err.message || 'Failed to stop timeline', type: 'error' })
    } finally {
      setHwBusy(false)
    }
  }

  const handleLoadAnimation = (anim) => {
    setEditingAnimId(anim.id)
    setAnimName(anim.name)
    setDurationMs(anim.duration_ms || 5000)
    setKeyframes(anim.timeline || [])
    setSelectedKfIndex(null)
    setPlayheadMs(0)
    addToast({ message: `Loaded timeline "${anim.name}"`, type: 'info' })
  }

  const handleDeleteAnimation = async (id) => {
    try {
      await deleteAnimation(id)
      if (editingAnimId === id) setEditingAnimId(null)
      addToast({ message: 'Timeline deleted', type: 'info' })
    } catch {
      addToast({ message: 'Failed to delete timeline', type: 'error' })
    }
  }

  const hwTargets = hwTargetType === 'group'
    ? sortedByName(groups)
    : hwTargetType === 'strip'
      ? sortedByName(strips)
      : sortedByName(devices)

  const selectedKf = selectedKfIndex !== null ? keyframes[selectedKfIndex] : null
  const activeRuns = timelineStatus?.runs ?? []

  return (
    <div className={styles.container}>
      {/* Player Header Controls */}
      <div className={styles.toolbarCard}>
        <div className={styles.nameRow}>
          <input
            type="text"
            value={animName}
            onChange={e => setAnimName(e.target.value)}
            placeholder="Animation Name..."
            className={styles.nameInput}
          />
          <div className={styles.durationGroup}>
            <label className={styles.label}>Duration (ms):</label>
            <input
              type="number"
              step="500"
              min="1000"
              max="60000"
              value={durationMs}
              onChange={e => setDurationMs(Math.max(500, Number(e.target.value)))}
              className={styles.durationInput}
            />
          </div>
          <button type="button" className={styles.saveBtn} onClick={() => handleSaveTimeline(false)}>
            {editingAnimId ? 'Update Sequence' : 'Save Sequence'}
          </button>
          {editingAnimId && (
            <button type="button" className={styles.saveAsBtn} onClick={() => handleSaveTimeline(true)}>
              Save As New
            </button>
          )}
        </div>

        {/* Local Simulator Playhead Controls */}
        <div className={styles.playerRow}>
          <button
            type="button"
            className={[styles.playBtn, isPlaying && styles.playBtnActive].filter(Boolean).join(' ')}
            onClick={() => setPlaying(!isPlaying)}
          >
            {isPlaying ? 'Pause Preview' : 'Preview Simulator'}
          </button>
          <button type="button" className={styles.stopBtn} onClick={() => { setPlaying(false); setPlayheadMs(0) }}>
            Reset (0ms)
          </button>

          <div className={styles.playheadTime}>
            Time: <strong>{Math.round(playheadMs)}ms</strong> / {durationMs}ms
          </div>

          <select
            value={kfStripId}
            onChange={e => setKfStripId(e.target.value)}
            className={styles.stripSelect}
            title="Virtual strip target (optional)"
          >
            <option value="">No strip override</option>
            {sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {kfStripId && (
            <select
              value={kfPattern}
              onChange={e => setKfPattern(e.target.value)}
              className={styles.stripSelect}
              title="Strip pattern"
            >
              {STRIP_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          )}
          <button type="button" className={styles.addKfBtn} onClick={handleAddKeyframe}>
            + Keyframe @ {Math.round(playheadMs)}ms
          </button>
        </div>

        {/* Live Hardware Playback Bar */}
        <div className={styles.hardwareBar}>
          <span className={styles.hwLabel}>Live Hardware Playback:</span>
          <select
            value={hwTargetType}
            onChange={e => { setHwTargetType(e.target.value); setHwTargetId('') }}
            className={styles.stripSelect}
            aria-label="Hardware target type"
          >
            <option value="device">Device</option>
            <option value="group">Group</option>
            <option value="strip">Virtual Strip</option>
          </select>
          <select
            value={hwTargetId}
            onChange={e => setHwTargetId(e.target.value)}
            className={styles.stripSelect}
            aria-label="Hardware target"
          >
            <option value="">Select {hwTargetType}...</option>
            {hwTargets.map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <label className={styles.loopCheck}>
            <input type="checkbox" checked={hwLoop} onChange={e => setHwLoop(e.target.checked)} />
            Loop
          </label>
          <button
            type="button"
            className={styles.hwPlayBtn}
            disabled={hwBusy || !hwTargetId}
            onClick={handlePlayToHardware}
          >
            Play to Hardware
          </button>
          {activeRuns.length > 0 && (
            <>
              <button
                type="button"
                className={styles.hwStopBtn}
                disabled={hwBusy}
                onClick={handleStopHardware}
              >
                Stop Hardware
              </button>
              <span className={styles.liveBadge}>
                Live: {activeRuns.map(r => r.animation_name).join(', ')}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Visual Multi-Track Timeline */}
      <div className={styles.timelineCard}>
        <div className={styles.trackHeader}>
          <span>Keyframe Timeline Track</span>
          <span className={styles.hint}>Click track to jump playhead, or click a node to edit</span>
        </div>

        <div
          className={styles.trackRuler}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
            setPlayheadMs(pct * durationMs)
          }}
        >
          {/* Playhead Marker */}
          <div
            className={styles.playheadMarker}
            style={{ left: `${(playheadMs / Math.max(1, durationMs)) * 100}%` }}
          />

          {/* Keyframe Nodes */}
          {keyframes.map((kf, i) => {
            const rawPct = (kf.time_ms / Math.max(1, durationMs)) * 100
            const leftPct = Math.max(2, Math.min(98, rawPct))
            const isSelected = selectedKfIndex === i
            return (
              <div
                key={i}
                className={[styles.keyframeNode, isSelected && styles.keyframeNodeSelected].filter(Boolean).join(' ')}
                style={{ left: `${leftPct}%`, backgroundColor: kf.col || '#8b5cf6' }}
                title={`Keyframe @ ${kf.time_ms}ms (${kf.fxName || `Effect #${kf.fx || 0}`})`}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedKfIndex(i)
                  setPlayheadMs(kf.time_ms)
                }}
              >
                <span className={styles.kfTime}>{kf.time_ms}ms</span>
              </div>
            )
          })}
        </div>

        {/* Inline Keyframe Editor */}
        {selectedKf && (
          <div className={styles.kfEditorCard}>
            <div className={styles.kfEditorHeader}>
              <span>Editing Keyframe #{selectedKfIndex + 1}</span>
              <button type="button" className={styles.stopBtn} onClick={() => setSelectedKfIndex(null)}>
                Close Editor
              </button>
            </div>
            <div className={styles.kfEditorGrid}>
              <label className={styles.kfField}>
                <span>Time (ms)</span>
                <input
                  type="number"
                  min="0"
                  max={durationMs}
                  step="100"
                  value={selectedKf.time_ms ?? 0}
                  onChange={e => handleUpdateKeyframe(selectedKfIndex, { time_ms: Math.max(0, Math.min(durationMs, Number(e.target.value))) })}
                />
              </label>
              <label className={styles.kfField}>
                <span>Color</span>
                <input
                  type="color"
                  value={selectedKf.col || '#8b5cf6'}
                  onChange={e => handleUpdateKeyframe(selectedKfIndex, { col: e.target.value })}
                />
              </label>
              <label className={styles.kfField}>
                <span>Brightness (0-255)</span>
                <input
                  type="number"
                  min="0"
                  max="255"
                  value={selectedKf.bri ?? 255}
                  onChange={e => handleUpdateKeyframe(selectedKfIndex, { bri: Math.max(0, Math.min(255, Number(e.target.value))) })}
                />
              </label>
              <label className={styles.kfField}>
                <span>WLED Effect</span>
                <select
                  value={selectedKf.fx ?? 0}
                  onChange={e => {
                    const id = Number(e.target.value)
                    const fxObj = effects.find(ef => ef.id === id)
                    handleUpdateKeyframe(selectedKfIndex, { fx: id, fxName: fxObj?.name || (id === 0 ? 'Solid' : undefined) })
                  }}
                >
                  {effects.map(ef => (
                    <option key={ef.id} value={ef.id}>#{ef.id} {ef.name}</option>
                  ))}
                </select>
              </label>
              <label className={styles.kfField}>
                <span>Speed ({selectedKf.sx ?? 128})</span>
                <input
                  type="range"
                  min="0"
                  max="255"
                  value={selectedKf.sx ?? 128}
                  onChange={e => handleUpdateKeyframe(selectedKfIndex, { sx: Number(e.target.value) })}
                />
              </label>
              <label className={styles.kfField}>
                <span>Intensity ({selectedKf.ix ?? 128})</span>
                <input
                  type="range"
                  min="0"
                  max="255"
                  value={selectedKf.ix ?? 128}
                  onChange={e => handleUpdateKeyframe(selectedKfIndex, { ix: Number(e.target.value) })}
                />
              </label>
              {strips.length > 0 && (
                <label className={styles.kfField}>
                  <span>Virtual Strip (Optional)</span>
                  <select
                    value={selectedKf.strip_id || ''}
                    onChange={e => {
                      const sid = e.target.value
                      if (!sid) {
                        handleUpdateKeyframe(selectedKfIndex, { strip_id: undefined, strip_pattern: undefined, strip_params: undefined })
                      } else {
                        handleUpdateKeyframe(selectedKfIndex, {
                          strip_id: sid,
                          strip_pattern: selectedKf.strip_pattern || 'solid',
                          strip_params: { color1: hexToRgb(selectedKf.col || '#8b5cf6') },
                        })
                      }
                    }}
                  >
                    <option value="">None</option>
                    {sortedByName(strips).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              )}
              {selectedKf.strip_id && (
                <label className={styles.kfField}>
                  <span>Strip Pattern</span>
                  <select
                    value={selectedKf.strip_pattern || 'solid'}
                    onChange={e => handleUpdateKeyframe(selectedKfIndex, { strip_pattern: e.target.value })}
                  >
                    {STRIP_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}

        {/* Keyframe Inspector List */}
        <div className={styles.kfList}>
          <h4 className={styles.listTitle}>Keyframes ({keyframes.length})</h4>
          {keyframes.map((kf, i) => {
            const fxLabel = kf.fxName || effects.find(e => e.id === (kf.fx ?? 0))?.name || `Effect #${kf.fx || 0}`
            return (
              <div key={i} className={styles.kfRow}>
                <div className={styles.kfMeta}>
                  <span className={styles.colorDot} style={{ backgroundColor: kf.col || '#8b5cf6' }} />
                  <span className={styles.kfTimeText}>{kf.time_ms}ms</span>
                  <span className={styles.kfDetail}>{fxLabel} • Bri {kf.bri ?? 255} • Speed {kf.sx ?? 128}</span>
                  {kf.strip_id && (
                    <span className={styles.kfDetail}>
                      Strip: {strips.find(s => s.id === kf.strip_id)?.name ?? kf.strip_id} ({kf.strip_pattern})
                    </span>
                  )}
                </div>

                <div className={styles.kfRowActions}>
                  <button
                    type="button"
                    className={styles.editKfBtn}
                    onClick={() => { setSelectedKfIndex(i); setPlayheadMs(kf.time_ms) }}
                  >
                    Edit
                  </button>
                  <button type="button" className={styles.deleteKfBtn} onClick={() => handleDeleteKeyframe(i)}>
                    Delete
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Saved Animations List */}
      {animations.length > 0 && (
        <div className={styles.savedCard}>
          <h3 className={styles.cardTitle}>Saved Timeline Animations</h3>
          <div className={styles.animGrid}>
            {animations.map(a => (
              <div key={a.id} className={styles.animCard}>
                <div>
                  <h4 className={styles.animName}>{a.name}</h4>
                  <span className={styles.animSub}>{a.duration_ms}ms • {a.timeline?.length || 0} Keyframes</span>
                </div>
                <div className={styles.cardBtns}>
                  <button type="button" className={styles.loadBtn} onClick={() => handleLoadAnimation(a)}>Load</button>
                  <button type="button" className={styles.deleteAnimBtn} onClick={() => handleDeleteAnimation(a.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
