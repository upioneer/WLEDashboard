import { useState, useEffect, useCallback, useRef } from 'react'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useStripStore } from '../../stores/stripStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { sortedByName } from '../../lib/sort.js'
import { hexToRgb, rgbToHex } from '../../lib/colors.js'
import { STRIP_PATTERNS, renderStripPreviewFrame } from '../../lib/stripPatterns.js'
import { lengthOf, deviceMax, clampMemberToMax, validateMemberRange, displayRange, reorderMembers } from '../../lib/stripRanges.js'
import { stripsApi, devicesApi } from '../../lib/api.js'
import styles from './VirtualStrips.module.css'

export const STRIP_LIMITS = { leds: 1500, members: 8 }

let memberKeySeq = 0
function nextMemberKey() {
  memberKeySeq += 1
  return `member-${Date.now().toString(36)}-${memberKeySeq}`
}

function emptyMember() {
  return { key: nextMemberKey(), device_id: '', offset: 0, length: 30, reverse: false }
}

function rgbArrayToHex(arr, fallback) {
  if (!Array.isArray(arr) || arr.length < 3) return fallback
  return rgbToHex(
    Math.max(0, Math.min(255, Math.round(arr[0] ?? 0))),
    Math.max(0, Math.min(255, Math.round(arr[1] ?? 0))),
    Math.max(0, Math.min(255, Math.round(arr[2] ?? 0))),
  )
}

function SwapIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M2 6h9M8.5 3.5 11 6l-2.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 10H5M7.5 7.5 5 10l2.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function GripIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden>
      <circle cx="4" cy="3" r="1.2" />
      <circle cx="4" cy="7" r="1.2" />
      <circle cx="4" cy="11" r="1.2" />
      <circle cx="10" cy="3" r="1.2" />
      <circle cx="10" cy="7" r="1.2" />
      <circle cx="10" cy="11" r="1.2" />
    </svg>
  )
}

function StripPreviewBar({ pattern, color, color2, speed, direction, members, totalLeds }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const sampleCount = Math.max(12, Math.min(120, totalLeds || 60))
    const c1 = hexToRgb(color || '#8b5cf6')
    const c2 = hexToRgb(color2 || '#000000')
    const params = {
      color1: c1,
      color2: c2,
      speed: Number(speed) || 128,
      direction: direction === -1 ? -1 : 1,
    }
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    let animId = null
    let startTs = performance.now()
    let lastDraw = 0

    const drawFrame = (now) => {
      if (now - lastDraw >= 32 || lastDraw === 0) {
        lastDraw = now
        const elapsed = reduced ? 0 : (now - startTs)
        const frame = renderStripPreviewFrame(pattern, sampleCount, params, elapsed)
        const w = canvas.width
        const h = canvas.height
        ctx.clearRect(0, 0, w, h)
        const pxW = w / sampleCount
        for (let i = 0; i < sampleCount; i++) {
          const [r, g, b] = frame[i] || [0, 0, 0]
          ctx.fillStyle = `rgb(${r},${g},${b})`
          ctx.fillRect(Math.floor(i * pxW), 0, Math.ceil(pxW) + 1, h)
        }
        // Subtle stitch markers at member boundaries
        if (Array.isArray(members) && members.length > 1 && totalLeds > 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
          let acc = 0
          for (let m = 0; m < members.length - 1; m++) {
            acc += Number(members[m].length) || 0
            const x = Math.round((acc / totalLeds) * w)
            ctx.fillRect(x, 0, 1, h)
          }
        }
      }
      if (!reduced) {
        animId = requestAnimationFrame(drawFrame)
      }
    }

    animId = requestAnimationFrame(drawFrame)
    return () => {
      if (animId) cancelAnimationFrame(animId)
    }
  }, [pattern, color, color2, speed, direction, members, totalLeds])

  return (
    <div className={styles.previewWrap} title="Live pattern preview across stitched members">
      <canvas ref={canvasRef} width={480} height={18} className={styles.previewCanvas} />
    </div>
  )
}

function SortableMemberRow({
  m, i, max, rangeError, disp, lowEdge, devices, members,
  onDeviceSelect, onLowEdge, onHighEdge, onSwap, onRemove, memberCount,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: m.key })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={[styles.memberRow, isDragging && styles.memberRowDragging].filter(Boolean).join(' ')}
    >
      <button
        type="button"
        className={styles.dragHandle}
        {...attributes}
        {...listeners}
        aria-label={`Member ${i + 1} reorder`}
        title="Drag to reorder"
      >
        <GripIcon />
      </button>
      <span className={styles.memberIndex}>{i + 1}</span>
      <select
        value={m.device_id}
        onChange={e => onDeviceSelect(i, e.target.value)}
        className={styles.selectInput}
        aria-label={`Member ${i + 1} device`}
      >
        <option value="">Select device...</option>
        {sortedByName(devices).map(d => {
          const taken = d.id !== m.device_id && members.some((x, j) => j !== i && x.device_id === d.id)
          return (
            <option key={d.id} value={d.id} disabled={taken}>
              {d.name}{deviceMax(d) != null ? ` (${deviceMax(d)} LEDs)` : ''}{taken ? ' (added)' : ''}
            </option>
          )
        })}
      </select>
      <label className={styles.numLabel}>
        Start
        <input
          type="number"
          min={m.reverse ? lowEdge : 0}
          max={max != null ? max - 1 : undefined}
          value={disp.start}
          onChange={e => (m.reverse ? onHighEdge : onLowEdge)(i, e.target.value)}
          className={styles.numInput}
          aria-label={`Member ${i + 1} start LED`}
        />
      </label>
      <button
        type="button"
        className={[styles.swapBtn, m.reverse && styles.swapBtnActive].filter(Boolean).join(' ')}
        onClick={() => onSwap(i)}
        title={m.reverse ? 'Traveling high to low; click for low to high' : 'Traveling low to high; click to reverse'}
        aria-label={`Member ${i + 1} swap direction`}
        aria-pressed={!!m.reverse}
      >
        <SwapIcon />
      </button>
      <label className={styles.numLabel}>
        End
        <input
          type="number"
          min={m.reverse ? 0 : lowEdge}
          max={max != null ? max - 1 : undefined}
          value={disp.end}
          onChange={e => (m.reverse ? onLowEdge : onHighEdge)(i, e.target.value)}
          className={styles.numInput}
          aria-label={`Member ${i + 1} end LED`}
        />
      </label>
      {m.device_id && (
        max != null
          ? <span className={styles.maxBadge}>of {max}</span>
          : (
            <span
              className={[styles.maxBadge, styles.maxUnknown].join(' ')}
              title="Sync LED counts or set this device's LED count in Device Manager"
            >
              max unknown
            </span>
          )
      )}
      {rangeError && <span className={styles.rangeError} role="alert">{rangeError}</span>}
      <button
        type="button"
        className={styles.removeBtn}
        onClick={() => onRemove(i)}
        disabled={memberCount <= 1}
        title="Remove member"
      >
        Remove
      </button>
    </div>
  )
}

export function VirtualStrips() {
  const strips = useStripStore(s => s.strips)
  const fetchStrips = useStripStore(s => s.fetchStrips)
  const addStrip = useStripStore(s => s.addStrip)
  const updateStrip = useStripStore(s => s.updateStrip)
  const removeStrip = useStripStore(s => s.removeStrip)
  const playStrip = useStripStore(s => s.playStrip)
  const stopStrip = useStripStore(s => s.stopStrip)
  const devices = useDeviceStore(s => s.devices)
  const fetchDevices = useDeviceStore(s => s.fetchDevices)
  const addToast = useUIStore(s => s.addToast)

  const [editingId, setEditingId] = useState(null)
  const [name, setName] = useState('')
  const [members, setMembers] = useState([emptyMember()])
  const [autoResume, setAutoResume] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [transport, setTransport] = useState({})
  const [statuses, setStatuses] = useState({})
  const hotSwapTimers = useRef({})
  const builderCardRef = useRef(null)

  useEffect(() => {
    fetchStrips()
    fetchDevices()
  }, [fetchStrips, fetchDevices])

  useEffect(() => {
    return () => {
      for (const timer of Object.values(hotSwapTimers.current)) clearTimeout(timer)
    }
  }, [])

  const playingIds = strips.filter(s => s.playing).map(s => s.id).join(',')
  useEffect(() => {
    if (!playingIds) return
    let cancelled = false
    const poll = async () => {
      for (const id of playingIds.split(',')) {
        try {
          const status = await stripsApi.status(id)
          if (!cancelled) setStatuses(prev => ({ ...prev, [id]: status }))
        } catch {}
      }
    }
    poll()
    const timer = setInterval(poll, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [playingIds])

  const deviceById = useCallback((id) => devices.find(d => d.id === id), [devices])
  const maxFor = useCallback((member) => {
    if (!member.device_id) return null
    return deviceMax(deviceById(member.device_id))
  }, [deviceById, devices])

  const totalLeds = members.reduce((sum, m) => sum + (Number(m.length) || 0), 0)
  const valid = name.trim().length > 0
    && members.length > 0
    && members.length <= STRIP_LIMITS.members
    && totalLeds <= STRIP_LIMITS.leds
    && members.every(m => m.device_id && validateMemberRange(m, maxFor(m)) === null)
    && new Set(members.map(m => m.device_id)).size === members.length

  const handleDeviceSelect = useCallback((idx, deviceId) => {
    setMembers(prev => prev.map((m, i) => {
      if (i !== idx) return m
      const next = { ...m, device_id: deviceId }
      const max = deviceId ? deviceMax(deviceById(deviceId)) : null
      if (max == null) return next
      return { ...next, ...clampMemberToMax(next, max) }
    }))
  }, [deviceById])

  // Canonical edge setters. The Start/End inputs show traversal order, so a
  // reversed member wires Start to the high edge and End to the low edge.
  const setLowEdge = useCallback((idx, value) => {
    setMembers(prev => prev.map((m, i) => {
      if (i !== idx) return m
      const max = m.device_id ? deviceMax(deviceById(m.device_id)) : null
      let offset = Number(value)
      if (!Number.isInteger(offset)) return { ...m, offset: value }
      offset = Math.max(offset, 0)
      if (max != null) offset = Math.min(offset, max - 1)
      const length = max != null
        ? Math.min(Math.max(Number(m.length) || 1, 1), Math.max(max - offset, 1))
        : m.length
      return { ...m, offset, length }
    }))
  }, [deviceById])

  const setHighEdge = useCallback((idx, value) => {
    setMembers(prev => prev.map((m, i) => {
      if (i !== idx) return m
      const max = m.device_id ? deviceMax(deviceById(m.device_id)) : null
      let end = Number(value)
      if (!Number.isInteger(end)) return m
      const offset = Math.max(Number(m.offset) || 0, 0)
      if (max != null) end = Math.min(Math.max(end, offset), max - 1)
      const length = Math.max(lengthOf(offset, end), 1)
      return { ...m, offset, length }
    }))
  }, [deviceById])

  const handleSwap = useCallback((idx) => {
    setMembers(prev => prev.map((m, i) => i === idx ? { ...m, reverse: !m.reverse } : m))
  }, [])

  const handleRemoveMember = useCallback((idx) => {
    setMembers(prev => prev.filter((_, j) => j !== idx))
  }, [])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  )

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event
    if (!over) return
    setMembers(prev => reorderMembers(prev, active.id, over.id))
  }, [])

  const handleSyncCounts = useCallback(async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const out = await devicesApi.syncLedCounts()
      await fetchDevices()
      if (out.failed === 0) {
        addToast({ message: `LED counts synced: ${out.updated} updated, ${out.unchanged} unchanged`, type: 'success' })
      } else {
        addToast({ message: `LED sync finished with ${out.failed} failure${out.failed === 1 ? '' : 's'}`, type: 'error' })
      }
    } catch (err) {
      addToast({ message: `LED sync failed: ${err.message}`, type: 'error' })
    } finally {
      setSyncing(false)
    }
  }, [syncing, fetchDevices, addToast])

  const resetBuilder = () => {
    setEditingId(null)
    setName('')
    setMembers([emptyMember()])
    setAutoResume(false)
  }

  const handleStartEdit = (strip) => {
    setEditingId(strip.id)
    setName(strip.name)
    setAutoResume(Boolean(strip.auto_resume))
    setMembers(
      (strip.members || []).map(m => ({
        key: nextMemberKey(),
        device_id: m.device_id,
        offset: Number(m.offset) || 0,
        length: Number(m.length) || 1,
        reverse: Boolean(m.reverse),
      }))
    )
    builderCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleSave = async () => {
    if (!valid || saving) return
    setSaving(true)
    const payload = {
      name: name.trim(),
      members: members.map(m => ({
        device_id: m.device_id,
        offset: Number(m.offset),
        length: Number(m.length),
        reverse: !!m.reverse,
      })),
      auto_resume: autoResume,
    }
    try {
      if (editingId) {
        await updateStrip(editingId, payload)
        addToast({ message: `Updated virtual strip "${payload.name}"`, type: 'success' })
      } else {
        await addStrip(payload)
        addToast({ message: 'Virtual strip created', type: 'success' })
      }
      resetBuilder()
    } catch (err) {
      addToast({ message: err.message, type: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id) => {
    try {
      await removeStrip(id)
      if (editingId === id) resetBuilder()
      addToast({ message: 'Virtual strip deleted', type: 'success' })
    } catch (err) {
      addToast({ message: err.message, type: 'error' })
    }
  }

  const transportFor = (strip) => {
    const id = typeof strip === 'string' ? strip : strip.id
    if (transport[id]) return transport[id]
    const lp = typeof strip === 'object' ? strip?.last_play : null
    return {
      pattern: lp?.pattern || 'chase',
      color: rgbArrayToHex(lp?.params?.color1, '#8b5cf6'),
      color2: rgbArrayToHex(lp?.params?.color2, '#06b6d4'),
      speed: lp?.params?.speed ?? 128,
      direction: lp?.params?.direction === -1 ? -1 : 1,
    }
  }

  const buildPlayPayload = (t) => ({
    pattern: t.pattern,
    params: {
      color1: hexToRgb(t.color),
      color2: hexToRgb(t.color2 || '#06b6d4'),
      speed: Number(t.speed) || 128,
      direction: t.direction === -1 ? -1 : 1,
    },
  })

  const setTransportFor = (strip, patch) => {
    const next = { ...transportFor(strip), ...patch }
    setTransport(prev => ({ ...prev, [strip.id]: next }))
    if (strip.playing) {
      clearTimeout(hotSwapTimers.current[strip.id])
      hotSwapTimers.current[strip.id] = setTimeout(() => {
        playStrip(strip.id, buildPlayPayload(next)).catch(() => {})
      }, 120)
    }
  }

  const handlePlay = async (strip) => {
    const t = transportFor(strip)
    try {
      await playStrip(strip.id, buildPlayPayload(t))
    } catch (err) {
      addToast({ message: err.message, type: 'error' })
    }
  }

  const handleStop = async (id) => {
    clearTimeout(hotSwapTimers.current[id])
    try {
      await stopStrip(id)
    } catch (err) {
      addToast({ message: err.message, type: 'error' })
    }
  }

  const deviceName = (id) => devices.find(d => d.id === id)?.name ?? 'Unknown device'

  return (
    <div className={styles.container}>
      <div className={styles.card} ref={builderCardRef}>
        <h3 className={styles.cardTitle}>{editingId ? 'Edit Virtual Strip' : 'New Virtual Strip'}</h3>
        {editingId && (
          <div className={styles.editingBanner}>
            <span>Editing existing strip. Saving member changes will restart playback if currently live.</span>
            <button type="button" className={styles.secondaryBtn} onClick={resetBuilder}>
              Cancel Edit
            </button>
          </div>
        )}
        <p className={styles.cardDesc}>
          Stack members in physical order below. Drag the grip to reorder.
          Start and End are hard bookended by each device's LED count,
          synced from firmware or entered per device in Device Manager.
          The swap button reverses travel direction through a member.
          Each device can appear in a strip only once.
        </p>
        <div className={styles.builderRow}>
          <label className={styles.fieldLabel}>
            Name
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. Hallway Run"
              maxLength={64}
              className={styles.textInput}
            />
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={autoResume}
              onChange={e => setAutoResume(e.target.checked)}
              className={styles.checkbox}
            />
            Auto resume on server restart
          </label>
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={members.map(m => m.key)} strategy={verticalListSortingStrategy}>
            {members.map((m, i) => {
              const max = maxFor(m)
              const rangeError = m.device_id ? validateMemberRange(m, max) : null
              const edgesOk = Number.isInteger(Number(m.offset)) && Number.isInteger(Number(m.length))
              const disp = edgesOk
                ? displayRange({ offset: Number(m.offset), length: Number(m.length), reverse: m.reverse })
                : { start: '', end: '' }
              const lowEdge = Number(m.offset) || 0
              return (
                <SortableMemberRow
                  key={m.key}
                  m={m}
                  i={i}
                  max={max}
                  rangeError={rangeError}
                  disp={disp}
                  lowEdge={lowEdge}
                  devices={devices}
                  members={members}
                  onDeviceSelect={handleDeviceSelect}
                  onLowEdge={setLowEdge}
                  onHighEdge={setHighEdge}
                  onSwap={handleSwap}
                  onRemove={handleRemoveMember}
                  memberCount={members.length}
                />
              )
            })}
          </SortableContext>
        </DndContext>
        <div className={styles.builderFooter}>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setMembers(prev => [...prev, emptyMember()])}
            disabled={members.length >= STRIP_LIMITS.members}
          >
            + Add Member
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={handleSyncCounts}
            disabled={syncing}
            title="Pull configured LED counts from all controllers"
          >
            {syncing ? 'Syncing...' : 'Sync LED Counts'}
          </button>
          <span className={styles.totalBadge}>
            {totalLeds} / {STRIP_LIMITS.leds} LEDs
          </span>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleSave}
            disabled={!valid || saving}
          >
            {saving
              ? (editingId ? 'Updating...' : 'Creating...')
              : (editingId ? 'Update Strip' : 'Create Strip')}
          </button>
        </div>
      </div>

      {strips.length === 0 ? (
        <div className={styles.card}>
          <p className={styles.cardDesc}>No virtual strips yet. Build one above to get started.</p>
        </div>
      ) : (
        sortedByName(strips).map(s => {
          const t = transportFor(s)
          const patternMeta = STRIP_PATTERNS.find(p => p.id === t.pattern)
          const status = statuses[s.id]
          return (
            <div key={s.id} className={styles.card}>
              <div className={styles.stripHeader}>
                <span className={[styles.dot, s.playing ? styles.dotOn : styles.dotOff].join(' ')} />
                <h3 className={styles.cardTitle}>{s.name}</h3>
                <span className={styles.stripMeta}>
                  {s.total_leds} LEDs • {s.members.length} member{s.members.length === 1 ? '' : 's'}
                  {s.playing && status ? ` • ${status.fps} fps` : ''}
                </span>
                <div className={styles.stripHeaderActions}>
                  <button
                    type="button"
                    className={styles.editBtn}
                    onClick={() => handleStartEdit(s)}
                    title="Edit strip members and settings"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={styles.removeBtn}
                    onClick={() => handleDelete(s.id)}
                    title="Delete strip"
                  >
                    Delete
                  </button>
                </div>
              </div>

              <StripPreviewBar
                pattern={t.pattern}
                color={t.color}
                color2={t.color2}
                speed={t.speed}
                direction={t.direction}
                members={s.members}
                totalLeds={s.total_leds}
              />

              <ul className={styles.memberList}>
                {s.members.map((m, i) => {
                  const health = status?.members?.find(h => h.device_id === m.device_id)
                  const travel = displayRange(m)
                  return (
                    <li key={i} className={styles.memberItem}>
                      <span className={styles.memberIndex}>{i + 1}</span>
                      <span className={styles.memberName}>{deviceName(m.device_id)}</span>
                      <span className={styles.memberRange}>
                        LEDs {travel.start} to {travel.end}{m.reverse ? ' (reversed)' : ''}
                      </span>
                      {s.playing && health && (
                        <span className={[styles.healthBadge, health.ok ? styles.healthOk : styles.healthBad].join(' ')}>
                          {health.ok ? 'Live' : 'Unreachable'}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
              <div className={styles.transportRow}>
                <select
                  value={t.pattern}
                  onChange={e => setTransportFor(s, { pattern: e.target.value })}
                  className={styles.selectInput}
                  aria-label="Pattern"
                >
                  {STRIP_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                <input
                  type="color"
                  value={t.color}
                  onChange={e => setTransportFor(s, { color: e.target.value })}
                  className={styles.colorInput}
                  title="Primary pattern color"
                  aria-label="Primary pattern color"
                />
                {patternMeta?.usesColor2 && (
                  <input
                    type="color"
                    value={t.color2}
                    onChange={e => setTransportFor(s, { color2: e.target.value })}
                    className={styles.colorInput}
                    title="Secondary pattern color"
                    aria-label="Secondary pattern color"
                  />
                )}
                <label className={styles.numLabel}>
                  Speed
                  <input
                    type="number"
                    min="0"
                    max="255"
                    value={t.speed}
                    onChange={e => setTransportFor(s, { speed: e.target.value })}
                    className={styles.numInput}
                  />
                </label>
                <button
                  type="button"
                  className={[styles.dirBtn, t.direction === -1 && styles.dirBtnActive].filter(Boolean).join(' ')}
                  onClick={() => setTransportFor(s, { direction: t.direction === -1 ? 1 : -1 })}
                  title="Toggle pattern travel direction"
                >
                  {t.direction === -1 ? 'Reverse' : 'Forward'}
                </button>
                {s.playing ? (
                  <button type="button" className={styles.stopBtn} onClick={() => handleStop(s.id)}>
                    Stop
                  </button>
                ) : (
                  <button type="button" className={styles.primaryBtn} onClick={() => handlePlay(s)}>
                    Play
                  </button>
                )}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
