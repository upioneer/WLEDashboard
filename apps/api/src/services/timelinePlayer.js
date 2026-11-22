import { getAnimation } from './studioService.js'
import { getDevice, sendDeviceCommand, registerCommandPreemptor } from './deviceService.js'
import { getGroup, resolveGroupDeviceIds, sendGroupCommand } from './groupService.js'
import { getStrip } from './stripService.js'
import { playStrip, stopStrip } from './stripPlayer.js'
import { logEvent } from './loggerService.js'

/** @type {Map<string, object>} runKey ("target_type:target_id") -> active run */
const activeRuns = new Map()
const timelineSubscribers = new Set()

export function subscribeTimelines(fn) {
  timelineSubscribers.add(fn)
  return () => timelineSubscribers.delete(fn)
}

function notifyTimelineUpdate(extra = {}) {
  const status = getTimelineStatus()
  const payload = { ...status, ...extra }
  for (const fn of timelineSubscribers) {
    try { fn(payload) } catch {}
  }
}

function hexToRgb(hex) {
  if (typeof hex !== 'string') return null
  const clean = hex.replace(/^#/, '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null
  const n = parseInt(clean, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function resolveAffectedDeviceIds(targetType, targetId, keyframes = []) {
  const ids = new Set()
  if (targetType === 'device' && targetId) {
    ids.add(targetId)
  } else if (targetType === 'group' && targetId) {
    for (const id of resolveGroupDeviceIds(targetId)) ids.add(id)
  } else if (targetType === 'strip' && targetId) {
    const strip = getStrip(targetId)
    for (const m of strip?.members ?? []) ids.add(m.device_id)
  }
  for (const kf of keyframes) {
    if (kf?.strip_id) {
      const strip = getStrip(kf.strip_id)
      for (const m of strip?.members ?? []) ids.add(m.device_id)
    }
  }
  return ids
}

function clearRunTimers(run) {
  for (const t of run.timers) clearTimeout(t)
  run.timers.length = 0
}

function tearDownRun(runKey, { stopStartedStrips = false } = {}) {
  const run = activeRuns.get(runKey)
  if (!run) return false
  clearRunTimers(run)
  activeRuns.delete(runKey)
  if (stopStartedStrips) {
    for (const stripId of run.startedStrips) {
      stopStrip(stripId, { restore: false }).catch(() => {})
    }
  }
  return true
}

// Command Arbiter integration: any external/manual command to a device
// controlled by a running timeline stops that timeline immediately.
registerCommandPreemptor((deviceId, skipSet) => {
  if (skipSet?.has('timeline')) return false
  let preempted = false
  for (const [runKey, run] of [...activeRuns.entries()]) {
    if (run.deviceIds.has(deviceId)) {
      tearDownRun(runKey, { stopStartedStrips: false })
      preempted = true
      logEvent('info', 'studio', `Timeline "${run.animationName}" yielded to manual command on device`, {
        animationId: run.animationId,
        deviceId,
      })
    }
  }
  if (preempted) notifyTimelineUpdate({ preempted: true })
  return preempted
})

async function dispatchKeyframe(run, kf, index) {
  if (!activeRuns.has(run.runKey)) return
  run.activeKeyframeIndex = index
  notifyTimelineUpdate()

  try {
    if (kf.strip_id && kf.strip_pattern) {
      run.startedStrips.add(kf.strip_id)
      await playStrip(
        kf.strip_id,
        { pattern: kf.strip_pattern, params: kf.strip_params ?? {} },
        { skipPreempt: ['timeline'] },
      )
      return
    }

    if (run.targetType === 'strip') {
      const col = hexToRgb(kf.col)
      run.startedStrips.add(run.targetId)
      await playStrip(
        run.targetId,
        {
          pattern: kf.strip_pattern || 'solid',
          params: {
            ...(kf.strip_params ?? {}),
            ...(col ? { color1: col } : {}),
            speed: kf.sx ?? 128,
          },
        },
        { skipPreempt: ['timeline'] },
      )
      return
    }

    const col = hexToRgb(kf.col)
    const seg = {
      id: 0,
      fx: kf.fx ?? 0,
      ...(typeof kf.fxName === 'string' && kf.fxName ? { fxName: kf.fxName } : {}),
      sx: kf.sx ?? 128,
      ix: kf.ix ?? 128,
      pal: kf.pal ?? 0,
      ...(col ? { col: [col] } : {}),
    }
    const payload = {
      on: (kf.bri ?? 255) > 0,
      ...(kf.bri !== undefined ? { bri: kf.bri } : {}),
      pl: -1,
      seg: [seg],
    }

    if (run.targetType === 'group') {
      await sendGroupCommand(run.targetId, payload, { skipPreempt: ['timeline'] })
    } else if (run.targetType === 'device') {
      const dev = getDevice(run.targetId)
      if (dev) await sendDeviceCommand(dev, payload, { skipPreempt: ['timeline'] })
    }
  } catch (err) {
    logEvent('warn', 'studio', `Timeline "${run.animationName}" keyframe dispatch failed: ${err.message}`)
  }
}

export async function playTimeline(animationId, { target_type, target_id, loop = false } = {}) {
  const anim = getAnimation(animationId)
  if (!anim) throw new Error('Animation not found')
  if (!['device', 'group', 'strip'].includes(target_type) || !target_id) {
    throw new Error('Valid target_type (device, group, strip) and target_id are required')
  }

  if (target_type === 'device' && !getDevice(target_id)) throw new Error('Target device not found')
  if (target_type === 'group' && !getGroup(target_id)) throw new Error('Target group not found')
  if (target_type === 'strip' && !getStrip(target_id)) throw new Error('Target strip not found')

  const keyframes = [...(anim.timeline ?? [])].sort((a, b) => (a.time_ms ?? 0) - (b.time_ms ?? 0))
  const durationMs = Math.max(500, Number(anim.duration_ms) || 5000)
  const runKey = `${target_type}:${target_id}`
  const deviceIds = resolveAffectedDeviceIds(target_type, target_id, keyframes)

  // Replace any existing run on the same target or overlapping devices
  for (const [existingKey, existingRun] of [...activeRuns.entries()]) {
    const overlaps = existingKey === runKey || [...deviceIds].some((id) => existingRun.deviceIds.has(id))
    if (overlaps) tearDownRun(existingKey, { stopStartedStrips: false })
  }

  const run = {
    runKey,
    animationId: anim.id,
    animationName: anim.name,
    targetType: target_type,
    targetId: target_id,
    loop: Boolean(loop),
    durationMs,
    keyframes,
    deviceIds,
    startedStrips: new Set(),
    timers: [],
    cycleStartedAt: Date.now(),
    activeKeyframeIndex: 0,
  }
  activeRuns.set(runKey, run)

  const scheduleCycle = () => {
    if (!activeRuns.has(runKey)) return
    clearRunTimers(run)
    run.cycleStartedAt = Date.now()
    run.activeKeyframeIndex = 0

    for (let i = 0; i < run.keyframes.length; i++) {
      const kf = run.keyframes[i]
      const delay = Math.max(0, Math.min(durationMs, Number(kf.time_ms) || 0))
      if (delay === 0) {
        dispatchKeyframe(run, kf, i)
      } else {
        const t = setTimeout(() => dispatchKeyframe(run, kf, i), delay)
        t.unref?.()
        run.timers.push(t)
      }
    }

    const endTimer = setTimeout(() => {
      if (!activeRuns.has(runKey)) return
      if (run.loop) {
        scheduleCycle()
      } else {
        tearDownRun(runKey, { stopStartedStrips: false })
        notifyTimelineUpdate()
      }
    }, durationMs)
    endTimer.unref?.()
    run.timers.push(endTimer)
  }

  scheduleCycle()
  notifyTimelineUpdate()
  return getTimelineStatus()
}

export function stopTimeline(filter = null) {
  if (!filter) {
    for (const key of [...activeRuns.keys()]) {
      tearDownRun(key, { stopStartedStrips: true })
    }
    notifyTimelineUpdate()
    return getTimelineStatus()
  }

  for (const [key, run] of [...activeRuns.entries()]) {
    if (key === filter || run.targetId === filter || run.animationId === filter) {
      tearDownRun(key, { stopStartedStrips: true })
    }
  }
  notifyTimelineUpdate()
  return getTimelineStatus()
}

export function getTimelineStatus() {
  const now = Date.now()
  const runs = [...activeRuns.values()].map((r) => ({
    run_key: r.runKey,
    animation_id: r.animationId,
    animation_name: r.animationName,
    target_type: r.targetType,
    target_id: r.targetId,
    loop: r.loop,
    duration_ms: r.durationMs,
    active_keyframe_index: r.activeKeyframeIndex,
    elapsed_ms: Math.min(r.durationMs, Math.max(0, now - r.cycleStartedAt)),
  }))
  return { playing: runs.length > 0, runs }
}
