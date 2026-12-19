import { v4 as uuidv4 } from 'uuid'
import SunCalc from 'suncalc'
import { getDb } from '../db/database.js'
import { sendDeviceCommand, getDevice } from './deviceService.js'
import { sendGroupCommand, getGroup } from './groupService.js'
import { getStrip } from './stripService.js'
import { playStrip, stopStrip } from './stripPlayer.js'
import { playTimeline, stopTimeline } from './timelinePlayer.js'

let schedulerTimer = null
const runningSchedules = new Set()

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

export function parseDaysOfWeek(raw) {
  if (Array.isArray(raw)) {
    const clean = [...new Set(raw.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    return clean.length > 0 ? clean : [...ALL_DAYS]
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const clean = [...new Set(parsed.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
        return clean.length > 0 ? clean : [...ALL_DAYS]
      }
    } catch {}
  }
  return [...ALL_DAYS]
}

export function normalizeOffsetMinutes(val) {
  const n = Math.trunc(Number(val) || 0)
  return Math.max(-180, Math.min(180, n))
}

export function applyMinutesOffset(hhmm, offsetMinutes = 0) {
  if (typeof hhmm !== 'string' || !/^\d{2}:\d{2}$/.test(hhmm)) return null
  const [h, m] = hhmm.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  const total = ((h * 60 + m + normalizeOffsetMinutes(offsetMinutes)) % 1440 + 1440) % 1440
  const outH = String(Math.floor(total / 60)).padStart(2, '0')
  const outM = String(total % 60).padStart(2, '0')
  return `${outH}:${outM}`
}

/**
 * Compare a SQLite UTC timestamp ("YYYY-MM-DD HH:MM:SS") or ISO timestamp
 * against a Date object at minute granularity in UTC.
 */
export function isSameUtcMinute(timestampStr, dateObj) {
  if (!timestampStr || !(dateObj instanceof Date) || isNaN(dateObj.getTime())) return false
  const normalized = String(timestampStr).trim().replace(' ', 'T').slice(0, 16)
  const target = dateObj.toISOString().slice(0, 16)
  return normalized === target
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function hydrateScheduleRow(r) {
  if (!r) return null
  return {
    ...r,
    enabled: r.enabled === 1,
    payload: safeJsonParse(r.payload_json || '{}', {}),
    days_of_week: parseDaysOfWeek(r.days_of_week),
    offset_minutes: normalizeOffsetMinutes(r.offset_minutes),
  }
}

// ─── Schedules CRUD ───────────────────────────────────────────────────────────

export function listSchedules() {
  const db = getDb()
  const rows = db.prepare(`
    SELECT id, name, trigger_type, trigger_value, target_type, target_id,
           payload_json, enabled, last_run_at, created_at, days_of_week, offset_minutes
    FROM schedules
    ORDER BY created_at DESC
  `).all()

  return rows.map(hydrateScheduleRow)
}

export function getSchedule(id) {
  const db = getDb()
  const r = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id)
  return hydrateScheduleRow(r)
}

export function createSchedule({
  name,
  trigger_type = 'time',
  trigger_value = '12:00',
  target_type = 'device',
  target_id,
  payload = {},
  enabled = true,
  days_of_week = ALL_DAYS,
  offset_minutes = 0,
}) {
  const db = getDb()
  const id = uuidv4()
  const cleanDays = JSON.stringify(parseDaysOfWeek(days_of_week))
  const cleanOffset = normalizeOffsetMinutes(offset_minutes)

  db.prepare(`
    INSERT INTO schedules (
      id, name, trigger_type, trigger_config, trigger_value,
      action_type, action_config, target_type, target_id,
      payload_json, enabled, is_enabled, days_of_week, offset_minutes
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name,
    trigger_type,
    trigger_value,
    trigger_value,
    'device_state',
    JSON.stringify(payload),
    target_type,
    target_id,
    JSON.stringify(payload),
    enabled ? 1 : 0,
    enabled ? 1 : 0,
    cleanDays,
    cleanOffset,
  )

  return getSchedule(id)
}

export function updateSchedule(id, data) {
  const db = getDb()
  const existing = getSchedule(id)
  if (!existing) return null

  const name           = data.name ?? existing.name
  const trigger_type   = data.trigger_type ?? existing.trigger_type
  const trigger_value  = data.trigger_value ?? existing.trigger_value
  const target_type    = data.target_type ?? existing.target_type
  const target_id      = data.target_id ?? existing.target_id
  const payload        = data.payload ? JSON.stringify(data.payload) : existing.payload_json
  const enabled        = data.enabled !== undefined ? (data.enabled ? 1 : 0) : (existing.enabled ? 1 : 0)
  const days_of_week   = data.days_of_week !== undefined
    ? JSON.stringify(parseDaysOfWeek(data.days_of_week))
    : JSON.stringify(existing.days_of_week)
  const offset_minutes = data.offset_minutes !== undefined
    ? normalizeOffsetMinutes(data.offset_minutes)
    : existing.offset_minutes

  db.prepare(`
    UPDATE schedules SET
      name           = ?,
      trigger_type   = ?,
      trigger_value  = ?,
      target_type    = ?,
      target_id      = ?,
      payload_json   = ?,
      enabled        = ?,
      is_enabled     = ?,
      days_of_week   = ?,
      offset_minutes = ?
    WHERE id = ?
  `).run(name, trigger_type, trigger_value, target_type, target_id, payload, enabled, enabled, days_of_week, offset_minutes, id)

  return getSchedule(id)
}

export function deleteSchedule(id) {
  const db = getDb()
  return db.prepare('DELETE FROM schedules WHERE id = ?').run(id).changes > 0
}

/**
 * Shared Studio Timeline action for schedules and routine steps.
 * Payload: { action?: 'play'|'stop', target_type?: 'device'|'group'|'strip', target_id?: string, loop?: boolean }
 */
export async function executeTimelineAction(animationId, payload = {}) {
  if (payload?.action === 'stop') {
    stopTimeline(animationId)
    return
  }
  const targetType = payload?.target_type
  const targetId = payload?.target_id
  if (!targetType || !targetId) return
  await playTimeline(animationId, {
    target_type: targetType,
    target_id: targetId,
    loop: Boolean(payload?.loop),
  })
}

export async function executeScheduleAction(schedule) {
  if (runningSchedules.has(schedule.id)) return
  runningSchedules.add(schedule.id)

  // Stamp last_run_at before awaiting slow actions so the 30s tick cannot double-fire
  getDb().prepare(`
    UPDATE schedules SET last_run_at = datetime('now') WHERE id = ?
  `).run(schedule.id)

  const { target_type, target_id, payload } = schedule
  try {
    if (target_type === 'device') {
      const device = getDevice(target_id)
      if (device) await sendDeviceCommand(device, payload)
    } else if (target_type === 'group') {
      const group = getGroup(target_id)
      if (group) await sendGroupCommand(group.id, payload)
    } else if (target_type === 'strip') {
      if (getStrip(target_id)) await executeStripAction(target_id, payload)
    } else if (target_type === 'timeline') {
      await executeTimelineAction(target_id, payload)
    } else if (target_type === 'routine') {
      await executeRoutineNow(target_id)
    }
  } finally {
    runningSchedules.delete(schedule.id)
  }
}

export async function checkWeatherSchedules(conditionKey) {
  const today = new Date().getDay()
  const activeSchedules = listSchedules().filter(
    (s) => s.enabled && s.trigger_type === 'weather' && s.days_of_week.includes(today)
  )
  for (const schedule of activeSchedules) {
    if (schedule.trigger_value === conditionKey || schedule.trigger_value === 'any') {
      console.log(`[automation] Weather triggered schedule: "${schedule.name}" (${conditionKey})`)
      executeScheduleAction(schedule).catch(err => {
        console.error(`[automation] Weather schedule execution error: ${err.message}`)
      })
    }
  }
}

// ─── Routines CRUD ────────────────────────────────────────────────────────────

export function listRoutines() {
  const db = getDb()
  const rows = db.prepare(`
    SELECT id, name, description, steps_json, enabled, created_at
    FROM routines
    ORDER BY created_at DESC
  `).all()

  return rows.map(r => ({
    ...r,
    enabled: r.enabled === 1,
    steps: safeJsonParse(r.steps_json || '[]', []),
  }))
}

export function getRoutine(id) {
  const db = getDb()
  const r = db.prepare('SELECT * FROM routines WHERE id = ?').get(id)
  if (!r) return null
  return {
    ...r,
    enabled: r.enabled === 1,
    steps: safeJsonParse(r.steps_json || '[]', []),
  }
}

export function createRoutine({ name, description = '', steps = [], enabled = true }) {
  const db = getDb()
  const id = uuidv4()

  db.prepare(`
    INSERT INTO routines (id, name, description, steps_json, enabled)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, name, description, JSON.stringify(steps), enabled ? 1 : 0)

  return getRoutine(id)
}

export function updateRoutine(id, data) {
  const db = getDb()
  const existing = getRoutine(id)
  if (!existing) return null

  const name        = data.name ?? existing.name
  const description = data.description ?? existing.description
  const steps       = data.steps ? JSON.stringify(data.steps) : existing.steps_json
  const enabled     = data.enabled !== undefined ? (data.enabled ? 1 : 0) : (existing.enabled ? 1 : 0)

  db.prepare(`
    UPDATE routines SET
      name        = ?,
      description = ?,
      steps_json  = ?,
      enabled     = ?
    WHERE id = ?
  `).run(name, description, steps, enabled, id)

  return getRoutine(id)
}

export function deleteRoutine(id) {
  const db = getDb()
  return db.prepare('DELETE FROM routines WHERE id = ?').run(id).changes > 0
}

/**
 * Virtual strip action shared by schedules and routine steps.
 * Payload: { action: 'play'|'stop', pattern?: string, params?: object }
 */
export async function executeStripAction(stripId, payload = {}) {
  if (!getStrip(stripId)) return
  if (payload?.action === 'stop') {
    await stopStrip(stripId)
    return
  }
  if (typeof payload?.pattern === 'string') {
    await playStrip(stripId, { pattern: payload.pattern, params: payload.params ?? {} })
  }
}

/**
 * Execute routine step timeline sequentially with delays.
 * Step structure: { target_type: 'device'|'group'|'strip'|'timeline', target_id: string, payload: object, delay_ms: number }
 */
export async function executeRoutineNow(routineId) {
  const routine = getRoutine(routineId)
  if (!routine || !routine.enabled) return

  for (const step of routine.steps) {
    if (step.delay_ms && step.delay_ms > 0) {
      await new Promise(resolve => setTimeout(resolve, Math.min(step.delay_ms, 60000)))
    }

    if (step.target_type === 'device') {
      const device = getDevice(step.target_id)
      if (device) await sendDeviceCommand(device, step.payload || {})
    } else if (step.target_type === 'group') {
      const group = getGroup(step.target_id)
      if (group) await sendGroupCommand(group.id, step.payload || {})
    } else if (step.target_type === 'strip') {
      if (getStrip(step.target_id)) await executeStripAction(step.target_id, step.payload || {})
    } else if (step.target_type === 'timeline') {
      await executeTimelineAction(step.target_id, step.payload || {})
    }
  }
}

export function getSunTimes(lat, lng, date = new Date()) {
  const db = getDb()
  const dbLat = lat ?? parseFloat(db.prepare('SELECT value FROM settings WHERE key = ?').get('latitude')?.value ?? '37.7749')
  const dbLng = lng ?? parseFloat(db.prepare('SELECT value FROM settings WHERE key = ?').get('longitude')?.value ?? '-122.4194')

  const finalLat = isNaN(dbLat) ? 37.7749 : dbLat
  const finalLng = isNaN(dbLng) ? -122.4194 : dbLng

  const times = SunCalc.getTimes(date, finalLat, finalLng)
  const formatTime = (d) => {
    if (!d || isNaN(d.getTime())) return '--:--'
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `${hh}:${mm}`
  }

  return {
    sunrise: formatTime(times.sunrise),
    sunset: formatTime(times.sunset),
    dusk: formatTime(times.dusk),
    dawn: formatTime(times.dawn),
    latitude: finalLat,
    longitude: finalLng,
  }
}

/**
 * Pure predicate deciding whether a schedule should fire at `now` given `sunTimes`.
 * Exported for deterministic unit testing.
 */
export function shouldTriggerSchedule(schedule, now, sunTimes) {
  if (!schedule?.enabled) return false
  const days = parseDaysOfWeek(schedule.days_of_week)
  if (!days.includes(now.getDay())) return false

  let targetTime = null
  if (schedule.trigger_type === 'time') {
    targetTime = schedule.trigger_value
  } else if (schedule.trigger_type === 'sunrise') {
    targetTime = applyMinutesOffset(sunTimes?.sunrise, schedule.offset_minutes)
  } else if (schedule.trigger_type === 'sunset') {
    targetTime = applyMinutesOffset(sunTimes?.sunset, schedule.offset_minutes)
  } else {
    return false
  }

  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  if (!targetTime || targetTime !== currentHHMM) return false
  if (isSameUtcMinute(schedule.last_run_at, now)) return false
  return true
}

// ─── Scheduler Loop ───────────────────────────────────────────────────────────

export async function checkSchedulesAt(now = new Date()) {
  const db = getDb()
  const lat = parseFloat(db.prepare('SELECT value FROM settings WHERE key = ?').get('latitude')?.value ?? '37.7749')
  const lng = parseFloat(db.prepare('SELECT value FROM settings WHERE key = ?').get('longitude')?.value ?? '-122.4194')
  const sunTimes = getSunTimes(lat, lng, now)

  const activeSchedules = listSchedules().filter(s => s.enabled)
  const triggered = []

  for (const schedule of activeSchedules) {
    if (shouldTriggerSchedule(schedule, now, sunTimes)) {
      console.log(`[automation] Triggering schedule: "${schedule.name}" (${schedule.trigger_type})`)
      triggered.push(schedule.id)
      executeScheduleAction(schedule).catch(err => {
        console.error(`[automation] Schedule execution error: ${err.message}`)
      })
    }
  }
  return triggered
}

export function startAutomationScheduler() {
  if (schedulerTimer) return
  schedulerTimer = setInterval(() => { checkSchedulesAt(new Date()) }, 30000)
  schedulerTimer.unref?.()
  console.log('[automation] Automation scheduler started (30s interval)')
}

export function stopAutomationScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer)
    schedulerTimer = null
  }
}
