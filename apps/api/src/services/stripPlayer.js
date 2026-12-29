import { getStrip, saveLastPlay, validatePattern, listStrips } from './stripService.js'
import { getDevice, fetchDeviceState, sendDeviceCommand, registerCommandPreemptor } from './deviceService.js'
import { sendDdpRgbBuffer, DDP_HEADER_BYTES, DDP_LEDS_PER_PACKET } from './ddpService.js'
import { renderStripFrame } from './stripPatterns.js'
import { logEvent } from './loggerService.js'

// Built-in effect approximating each streamed pattern. Written as the member
// current state before streaming, so a dead dashboard yields living strips:
// WLED reverts to current state on DDP timeout.
const PATTERN_FALLBACK_FX = {
  solid: 'Solid',
  chase: 'Chase',
  wipe: 'Wipe',
  rainbow: 'Rainbow',
  gradient: 'Gradient',
  theater: 'Theater',
  breathe: 'Breathe',
  comet: 'Chase',
  scanner: 'Scan',
  sparkle: 'Sparkle',
  fire: 'Fire 2012',
  twinkle: 'Twinkle',
}

const TICK_MS = 33
const PING_MS = 5000

const players = new Map()
const startingStrips = new Map() // stripId -> generation token
const stripSubscribers = new Set()
let stripStartGen = 0

export function subscribeStrips(fn) {
  stripSubscribers.add(fn)
  return () => stripSubscribers.delete(fn)
}

function notifyStripUpdate(id, extra = {}) {
  const status = getStripStatus(id)
  const event = { stripId: id, playing: players.has(id), status, ...extra }
  for (const fn of stripSubscribers) {
    try { fn(event) } catch {}
  }
}

// Command Arbiter integration: when an external manual command targets any
// device belonging to a playing virtual strip, yield immediately without
// restoring the stale pre-strip snapshot so the manual selection always wins.
registerCommandPreemptor((deviceId, skipSet) => {
  if (skipSet?.has('strip')) return false
  let preempted = false
  for (const [stripId, player] of [...players.entries()]) {
    if (player.memberIds.has(deviceId)) {
      clearInterval(player.timer)
      clearInterval(player.pinger)
      players.delete(stripId)
      preempted = true
      logEvent('info', 'strips', `Virtual strip "${player.stripName}" yielded to manual command on device`, { stripId, deviceId })
      notifyStripUpdate(stripId, { preempted: true, reason: 'manual_command' })
    }
  }
  return preempted
})

function toRestorePayload(state) {
  if (!state || typeof state !== 'object') return null
  const cmd = {}
  if (state.on !== undefined) cmd.on = state.on
  if (state.bri !== undefined) cmd.bri = state.bri
  if (Array.isArray(state.seg)) cmd.seg = state.seg.map((s) => ({ ...s }))
  return Object.keys(cmd).length > 0 ? cmd : null
}

async function pingMember(ip) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 2000)
  try {
    const res = await fetch(`http://${ip}/json/info`, { signal: controller.signal })
    clearTimeout(timeout)
    return res.ok
  } catch {
    clearTimeout(timeout)
    return false
  }
}

async function captureSnapshots(members) {
  const snaps = {}
  await Promise.all(members.map(async (m) => {
    const device = getDevice(m.device_id)
    if (!device) return
    try {
      const result = await fetchDeviceState(device)
      if (result.ok) snaps[m.device_id] = toRestorePayload(result.state)
    } catch {}
  }))
  return snaps
}

async function writeFallback(strip, pattern, params, skipPreempt = ['strip']) {
  const fxName = strip.fallback?.fxName || PATTERN_FALLBACK_FX[pattern] || 'Solid'
  const col = Array.isArray(params?.color1) ? [params.color1] : [[255, 255, 255]]
  await Promise.all(strip.members.map(async (m) => {
    const device = getDevice(m.device_id)
    if (!device) return
    try {
      // lor: 0 allows our upcoming DDP stream to take live priority on hardware
      await sendDeviceCommand(device, { on: true, lor: 0, seg: [{ fx: 0, fxName, col }] }, { skipPreempt, allowLive: true })
    } catch {}
  }))
}

function buildMemberEntries(members) {
  const entries = []
  let start = 0
  for (const m of members) {
    const device = getDevice(m.device_id)
    const length = Math.max(0, Number(m.length) || 0)
    entries.push({
      device_id: m.device_id,
      ip_address: device?.ip_address || null,
      start,
      length,
      offset: Number(m.offset) || 0,
      reverse: Boolean(m.reverse),
      rgbBuf: new Uint8Array(length * 3),
      packetBuf: Buffer.allocUnsafe(DDP_HEADER_BYTES + Math.min(length, DDP_LEDS_PER_PACKET) * 3),
    })
    start += length
  }
  return entries
}

export async function playStrip(id, { pattern, params = {} } = {}, { tickMs = TICK_MS, pingMs = PING_MS, skipPreempt = [] } = {}) {
  validatePattern(pattern)
  const strip = getStrip(id)
  if (!strip) throw new Error('Strip not found')
  const internalSkip = ['strip', ...skipPreempt]
  const existing = players.get(id)
  if (existing) {
    // Hot-swap pattern/params live: tick reads from `existing` dynamically
    existing.pattern = pattern
    existing.params = params
    saveLastPlay(id, { pattern, params })
    await writeFallback(strip, pattern, params, internalSkip)
    notifyStripUpdate(id)
    return getStripStatus(id)
  }

  const gen = ++stripStartGen
  startingStrips.set(id, gen)

  const snapshots = await captureSnapshots(strip.members)
  if (startingStrips.get(id) !== gen) {
    return getStripStatus(id)
  }

  await writeFallback(strip, pattern, params, internalSkip)
  if (startingStrips.get(id) !== gen) {
    return getStripStatus(id)
  }

  // If another concurrent call somehow created a player, hot-swap instead of leaking timers
  const racedPlayer = players.get(id)
  if (racedPlayer) {
    startingStrips.delete(id)
    racedPlayer.pattern = pattern
    racedPlayer.params = params
    saveLastPlay(id, { pattern, params })
    notifyStripUpdate(id)
    return getStripStatus(id)
  }

  startingStrips.delete(id)
  saveLastPlay(id, { pattern, params })

  const startedAt = Date.now()
  const memberEntries = buildMemberEntries(strip.members)
  const health = new Map(strip.members.map((m) => [m.device_id, { ok: true, lastError: null }]))
  const memberIds = new Set(strip.members.map((m) => m.device_id))
  let frames = 0
  let fps = 0
  let fpsWindowStart = Date.now()

  const playerState = {
    timer: null,
    pinger: null,
    pattern,
    params,
    health,
    memberIds,
    memberEntries,
    stripName: strip.name,
    getFps: () => fps,
    snapshots,
  }

  const tick = () => {
    const elapsed = Date.now() - startedAt
    const frame = renderStripFrame(playerState.pattern, strip.total_leds, playerState.params, elapsed)
    for (let idx = 0; idx < memberEntries.length; idx++) {
      const entry = memberEntries[idx]
      if (!entry.ip_address || entry.length <= 0) continue
      const h = health.get(entry.device_id)
      if (!h?.ok) continue
      try {
        const rgbBuf = entry.rgbBuf
        const len = entry.length
        const base = entry.start
        if (entry.reverse) {
          for (let i = 0; i < len; i++) {
            const px = frame[base + len - 1 - i]
            const o = i * 3
            if (px) {
              rgbBuf[o]     = px[0]
              rgbBuf[o + 1] = px[1]
              rgbBuf[o + 2] = px[2]
            } else {
              rgbBuf[o] = rgbBuf[o + 1] = rgbBuf[o + 2] = 0
            }
          }
        } else {
          for (let i = 0; i < len; i++) {
            const px = frame[base + i]
            const o = i * 3
            if (px) {
              rgbBuf[o]     = px[0]
              rgbBuf[o + 1] = px[1]
              rgbBuf[o + 2] = px[2]
            } else {
              rgbBuf[o] = rgbBuf[o + 1] = rgbBuf[o + 2] = 0
            }
          }
        }
        sendDdpRgbBuffer(entry.ip_address, rgbBuf, len, {
          ledOffset: entry.offset,
          packetBuf: entry.packetBuf,
        })
      } catch (err) {
        h.ok = false
        h.lastError = err.message
      }
    }
    frames += 1
    const now = Date.now()
    if (now - fpsWindowStart >= 1000) {
      fps = Math.round((frames * 1000) / (now - fpsWindowStart))
      frames = 0
      fpsWindowStart = now
    }
  }

  const timer = setInterval(tick, tickMs)
  const pinger = setInterval(() => {
    for (let idx = 0; idx < memberEntries.length; idx++) {
      const entry = memberEntries[idx]
      const device = getDevice(entry.device_id)
      if (!device) {
        entry.ip_address = null
        continue
      }
      entry.ip_address = device.ip_address
      pingMember(device.ip_address).then((ok) => {
        const h = health.get(entry.device_id)
        if (h) {
          h.ok = ok
          h.lastError = ok ? null : 'Unreachable'
        }
      })
    }
  }, pingMs)
  timer.unref?.()
  pinger.unref?.()
  playerState.timer = timer
  playerState.pinger = pinger
  players.set(id, playerState)
  tick()

  notifyStripUpdate(id)
  return getStripStatus(id)
}

export async function stopStrip(id, { restore = true } = {}) {
  startingStrips.delete(id)
  const player = players.get(id)
  if (!player) return { playing: false }
  clearInterval(player.timer)
  clearInterval(player.pinger)
  players.delete(id)
  if (restore) {
    const strip = getStrip(id)
    await Promise.all((strip?.members ?? []).map(async (m) => {
      const snap = player.snapshots[m.device_id]
      const device = getDevice(m.device_id)
      if (!snap || !device) return
      try {
        await sendDeviceCommand(device, { ...snap, lor: 1 }, { skipPreempt: ['strip'] })
      } catch {}
    }))
  }
  notifyStripUpdate(id)
  return { playing: false }
}

export async function stopAllStrips({ restore = false } = {}) {
  startingStrips.clear()
  const ids = [...players.keys()]
  await Promise.all(ids.map((id) => stopStrip(id, { restore })))
}

export function getStripStatus(id) {
  const player = players.get(id)
  const strip = getStrip(id)
  if (!strip) return null
  return {
    id,
    playing: !!player,
    pattern: player?.pattern ?? strip.last_play?.pattern ?? null,
    params: player?.params ?? strip.last_play?.params ?? {},
    fps: player ? player.getFps() : 0,
    members: strip.members.map((m) => ({
      device_id: m.device_id,
      ok: player ? player.health.get(m.device_id)?.ok ?? false : null,
      lastError: player ? player.health.get(m.device_id)?.lastError ?? null : null,
    })),
  }
}

export function isStripPlaying(id) {
  return players.has(id)
}

export async function resumeAutoPlay() {
  const strips = listStrips().filter((s) => s.auto_resume && s.last_play?.pattern)
  for (const s of strips) {
    try {
      await playStrip(s.id, s.last_play)
    } catch {}
  }
  return strips.map((s) => s.id)
}
