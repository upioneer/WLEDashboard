/**
 * Command plumbing shared by the device and group stores.
 *
 * Rapid control input fires concurrent requests whose responses can land
 * out of order. Per-device sequence numbers let callers drop stale
 * responses instead of merging old state over new. The fetch wrapper
 * bounds hung requests so optimistic updates always settle.
 */

import { hexToRgb } from './colors.js'

const deviceSeq = new Map()

export function nextCommandSeq(deviceId) {
  const next = (deviceSeq.get(deviceId) ?? 0) + 1
  deviceSeq.set(deviceId, next)
  return next
}

export function isStaleResponse(deviceId, seq) {
  return seq < (deviceSeq.get(deviceId) ?? 0)
}

export function resetCommandSeq(deviceId) {
  if (deviceId === undefined) {
    deviceSeq.clear()
    return
  }
  deviceSeq.delete(deviceId)
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Deep-merge a WLED command or response patch into an existing liveState object,
 * preserving untouched segment fields and untouched multi-segment entries.
 */
export function mergeLiveState(existing = {}, patch = {}) {
  const base = existing && typeof existing === 'object' ? existing : {}
  const delta = patch && typeof patch === 'object' ? patch : {}
  const merged = { ...base, ...delta }
  if (Array.isArray(delta.seg)) {
    if (Array.isArray(base.seg) && base.seg.length > 0) {
      const nextSegs = base.seg.map((s) => ({ ...s }))
      for (let i = 0; i < delta.seg.length; i++) {
        const patchSeg = delta.seg[i]
        if (!patchSeg || typeof patchSeg !== 'object') continue
        const targetId = patchSeg.id !== undefined ? patchSeg.id : i
        const matchIdx = nextSegs.findIndex((s, idx) => (s.id !== undefined ? s.id : idx) === targetId)
        if (matchIdx !== -1) {
          nextSegs[matchIdx] = { ...nextSegs[matchIdx], ...patchSeg }
        } else {
          nextSegs.push({ ...patchSeg })
        }
      }
      merged.seg = nextSegs
    } else {
      merged.seg = delta.seg.map((s) => (s && typeof s === 'object' ? { ...s } : s))
    }
  }
  return merged
}

/**
 * Convert a captured liveState snapshot back into a WLED command payload.
 * Only restorable keys survive: dashboardside metadata (info, _ts,
 * _misses, _offline) is stripped. Returns null when there is nothing
 * worth restoring.
 */
export function snapshotToCommand(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  const cmd = {}
  if (snapshot.on !== undefined) cmd.on = snapshot.on
  if (snapshot.bri !== undefined) cmd.bri = snapshot.bri
  if (Array.isArray(snapshot.seg)) cmd.seg = snapshot.seg.map((s) => ({ ...s }))
  if (Object.keys(cmd).length === 0) return null
  return cmd
}

/**
 * Build a decisive manual solid-color override payload.
 * Clears any active playlist (pl: -1), resets effect to Solid (fx: 0, fxName: 'Solid'),
 * resets palette to Default (pal: 0), and applies the RGB color so previously active
 * Studio effects or palettes never mask the user's color selection.
 */
export function buildSolidColorPayload(
  hex,
  { segmentId = 'all', existingSegments = null, brightness = undefined } = {},
) {
  const rgb = hexToRgb(hex)
  const segBody = {
    fx: 0,
    fxName: 'Solid',
    pal: 0,
    col: [rgb],
  }

  let seg
  if (segmentId !== 'all' && segmentId !== undefined && segmentId !== null) {
    seg = [{ id: Number(segmentId), ...segBody }]
  } else if (Array.isArray(existingSegments) && existingSegments.length > 1) {
    seg = existingSegments.map((s, idx) => ({ id: s?.id ?? idx, ...segBody }))
  } else {
    seg = [{ id: 0, ...segBody }]
  }

  return {
    on: true,
    ...(brightness !== undefined ? { bri: brightness } : {}),
    pl: -1,
    seg,
  }
}

/**
 * Build an explicit WLED effect selection payload that cancels active playlists
 * and sets the chosen effect (with optional name resolution), speed, intensity,
 * palette, and optional color override.
 */
export function buildEffectPayload({
  effectId = 0,
  effectName = null,
  speed = 128,
  intensity = 128,
  paletteId = 0,
  color = null,
  segmentId = 'all',
  existingSegments = null,
  brightness = undefined,
} = {}) {
  const segBody = {
    fx: effectId,
    ...(typeof effectName === 'string' && effectName ? { fxName: effectName } : {}),
    sx: speed,
    ix: intensity,
    pal: paletteId,
    ...(color ? { col: [hexToRgb(color)] } : {}),
  }

  let seg
  if (segmentId !== 'all' && segmentId !== undefined && segmentId !== null) {
    seg = [{ id: Number(segmentId), ...segBody }]
  } else if (Array.isArray(existingSegments) && existingSegments.length > 1) {
    seg = existingSegments.map((s, idx) => ({ id: s?.id ?? idx, ...segBody }))
  } else {
    seg = [{ id: 0, ...segBody }]
  }

  return {
    on: true,
    ...(brightness !== undefined ? { bri: brightness } : {}),
    pl: -1,
    seg,
  }
}

/**
 * Build the WLED command payload for a Studio live preview. The primary
 * color rides along so hardware matches the on-screen simulator.
 */
export function buildPreviewPayload({ effectId = 0, effectName = null, speed = 128, intensity = 128, paletteId = 0, color = '#ffffff' } = {}) {
  return {
    on: true,
    seg: [{
      fx: effectId,
      ...(typeof effectName === 'string' ? { fxName: effectName } : {}),
      sx: speed,
      ix: intensity,
      pal: paletteId,
      col: [hexToRgb(color)],
    }],
  }
}
