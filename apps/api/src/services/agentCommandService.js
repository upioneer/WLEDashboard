import { getDb } from '../db/database.js'
import { listDevices, getCachedState, sendDeviceCommand, updateDevice } from './deviceService.js'
import { listGroups, sendGroupCommand, updateGroup } from './groupService.js'
import { listRooms, sendRoomCommand } from './spatialService.js'
import { listRoutines, executeRoutineNow } from './automationService.js'
import { listStrips } from './stripService.js'
import { playStrip, stopStrip, stopAllStrips, isStripPlaying } from './stripPlayer.js'
import { STRIP_PATTERN_IDS } from './stripPatterns.js'
import { WLED_EFFECTS } from './studioService.js'
import { getCurrentMediaState, getMediaTargets } from './mediaSyncService.js'
import { getCurrentWeatherState, pollWeather } from './weatherService.js'

const NAMED_COLORS = {
  'warm white': [255, 200, 140],
  'cool white': [220, 238, 255],
  'soft white': [255, 214, 170],
  'daylight': [255, 245, 235],
  'white': [255, 255, 255],
  'red': [255, 0, 0],
  'crimson': [220, 20, 60],
  'scarlet': [255, 36, 0],
  'orange': [255, 110, 0],
  'amber': [255, 170, 0],
  'gold': [255, 205, 0],
  'yellow': [255, 230, 0],
  'lime': [132, 255, 0],
  'green': [0, 255, 64],
  'emerald': [16, 185, 129],
  'mint': [100, 255, 180],
  'teal': [0, 180, 160],
  'turquoise': [64, 224, 208],
  'cyan': [0, 235, 255],
  'aqua': [0, 255, 255],
  'sky': [56, 189, 248],
  'sky blue': [56, 189, 248],
  'blue': [0, 90, 255],
  'navy': [20, 45, 180],
  'indigo': [99, 102, 241],
  'purple': [147, 51, 234],
  'violet': [139, 92, 246],
  'magenta': [255, 0, 200],
  'pink': [255, 95, 180],
  'hot pink': [255, 20, 147],
  'rose': [244, 63, 94],
  'coral': [255, 115, 90],
  'peach': [255, 175, 130],
}

const SORTED_COLOR_NAMES = Object.keys(NAMED_COLORS).sort((a, b) => b.length - a.length)
const SORTED_EFFECTS = [...WLED_EFFECTS].sort((a, b) => b.name.length - a.name.length)

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function pctToBri(pct) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0))
  return Math.round((clamped / 100) * 255)
}

function briToPct(bri) {
  return Math.round(((Number(bri) || 0) / 255) * 100)
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace(/^#/, '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null
  const val = parseInt(clean, 16)
  return [(val >> 16) & 255, (val >> 8) & 255, val & 255]
}

function scoreCandidate(queryNorm, labelNorm) {
  if (!queryNorm || !labelNorm) return 0
  if (queryNorm === labelNorm) return 1000 + labelNorm.length
  if (labelNorm.startsWith(queryNorm)) return 750 + queryNorm.length
  if (queryNorm.includes(labelNorm)) return 600 + labelNorm.length
  if (labelNorm.includes(queryNorm)) return 500 + queryNorm.length

  const qTokens = new Set(queryNorm.split(' '))
  const lTokens = labelNorm.split(' ')
  let hits = 0
  for (const t of lTokens) {
    if (qTokens.has(t)) hits += 1
  }
  if (hits === 0) return 0
  const coverage = hits / lTokens.length
  return coverage >= 0.5 ? Math.round(coverage * 300) + hits * 15 : 0
}

function findBestTarget(rawText, preferredKind = null) {
  const qNorm = normText(rawText)
  if (!qNorm) return null

  const candidates = []
  for (const d of listDevices()) {
    candidates.push({ kind: 'device', item: d, label: d.name, norm: normText(d.name) })
  }
  for (const g of listGroups()) {
    candidates.push({ kind: 'group', item: g, label: g.name, norm: normText(g.name) })
  }
  for (const r of listRooms()) {
    candidates.push({ kind: 'room', item: r, label: r.name, norm: normText(r.name) })
  }

  let best = null
  let bestScore = 0
  for (const c of candidates) {
    let sc = scoreCandidate(qNorm, c.norm)
    if (sc > 0 && preferredKind && c.kind === preferredKind) {
      sc += 120
    }
    if (sc > bestScore) {
      bestScore = sc
      best = c
    }
  }
  return bestScore >= 180 ? best : null
}

function findBestNamedItem(rawText, items, getLabel = (x) => x.name) {
  const qNorm = normText(rawText)
  if (!qNorm) return null
  let best = null
  let bestScore = 0
  for (const item of items) {
    const sc = scoreCandidate(qNorm, normText(getLabel(item)))
    if (sc > bestScore) {
      bestScore = sc
      best = item
    }
  }
  return bestScore >= 180 ? best : null
}

function extractColorSpec(rawText) {
  const hexMatch = /#?([0-9a-fA-F]{6})\b/.exec(rawText)
  if (hexMatch && rawText.includes('#')) {
    const rgb = hexToRgb(hexMatch[1])
    if (rgb) return { rgb, label: `#${hexMatch[1].toUpperCase()}`, matchedToken: hexMatch[0] }
  }
  const padded = ` ${normText(rawText)} `
  for (const name of SORTED_COLOR_NAMES) {
    if (padded.includes(` ${name} `)) {
      return { rgb: NAMED_COLORS[name], label: name, matchedToken: name }
    }
  }
  return null
}

function extractEffectSpec(rawText) {
  const padded = ` ${normText(rawText)} `
  for (const fx of SORTED_EFFECTS) {
    const fxNorm = normText(fx.name)
    if (fxNorm && fxNorm.length >= 3 && padded.includes(` ${fxNorm} `)) {
      return fx
    }
  }
  return null
}

function extractBrightnessPct(rawText) {
  const pctMatch = /\b(\d{1,3})\s*%/.exec(rawText)
  if (pctMatch) {
    return Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)))
  }
  const briMatch = /\b(?:brightness|bri)\s+(?:to\s+)?(\d{1,3})\b/i.exec(rawText)
  if (briMatch) {
    return Math.max(0, Math.min(100, parseInt(briMatch[1], 10)))
  }
  return null
}

async function applyPayloadToTarget(target, payload) {
  if (target.kind === 'device') {
    const res = await sendDeviceCommand(target.item, payload)
    return {
      ok: Boolean(res?.ok),
      summary: `Device "${target.label}"`,
    }
  }
  if (target.kind === 'group') {
    const res = await sendGroupCommand(target.item.id, payload)
    return {
      ok: Boolean(res?.ok),
      summary: `Group "${target.label}" (${res?.count ?? 0} online devices)`,
    }
  }
  await sendRoomCommand(target.item.id, payload)
  return {
    ok: true,
    summary: `Room "${target.label}"`,
  }
}

export function buildHelpMessage() {
  return [
    'WLEDashboard Command Reference',
    '',
    'Fleet & Info:',
    '/status - Summary of devices, groups, rooms, media, and weather',
    '/devices - List controllers with status and brightness',
    '/groups - List lighting groups',
    '/rooms - List 3D spatial rooms',
    '/routines - List automation routines',
    '/strips - List virtual strips and playback state',
    '/media - Current multi-platform Media Sync track',
    '/weather - Current Weather Sync state',
    '',
    'Control:',
    '/all on [0-100%] | /all off - Master fleet power',
    '/run <routine name> - Execute an automation routine',
    '/strip play <name> [pattern] | /strip stop [name|all]',
    '',
    'Natural Language Examples:',
    '- "Turn off Desk Halo"',
    '- "Set Living Room to 60% warm white"',
    '- "Apply Rainbow to Kitchen Underglow"',
    '- "Dim everything to 30%"',
    '- "Run Movie Time routine"',
  ].join('\n')
}

export function buildFleetStatusReport() {
  const devices = listDevices()
  const groups = listGroups()
  const rooms = listRooms()
  const online = devices.filter((d) => d.is_online === 1)
  const active = online.filter((d) => getCachedState(d.id)?.on)
  const media = getCurrentMediaState()
  const weather = getCurrentWeatherState()

  const lines = [
    `Fleet Status: ${active.length}/${online.length} online devices ON (${devices.length} total, ${groups.length} groups, ${rooms.length} rooms)`,
  ]

  if (media?.is_playing) {
    lines.push(`Media Sync (${media.source_label || media.source || 'Media'}): ${media.track_name} - ${media.artist_name}`)
  } else {
    lines.push('Media Sync: Idle')
  }

  if (weather?.status === 'active') {
    lines.push(`Weather Sync: ${weather.condition_name} (${weather.temp_c}C / ${weather.temp_f}F in ${weather.city || 'Local'})`)
  } else {
    lines.push(`Weather Sync: ${weather?.status || 'unconfigured'}`)
  }

  return lines.join('\n')
}

export async function executeAgentCommand(rawInput) {
  const text = String(rawInput || '').trim()
  if (!text) {
    return { ok: false, action: 'empty', message: buildHelpMessage() }
  }

  // Strip Telegram @BotName suffix from leading slash commands
  const cleaned = text.replace(/^\/([a-z0-9_-]+)(?:@[a-z0-9_]+)?/i, '/$1')
  const lower = cleaned.toLowerCase()

  if (lower === '/start' || lower === '/help' || lower === 'help' || lower === '?') {
    return { ok: true, action: 'help', message: buildHelpMessage() }
  }

  if (
    lower === '/status' ||
    lower === 'status' ||
    lower === 'fleet status' ||
    /\b(how many|which)\s+(lights|devices)\s+are\s+on\b/.test(lower)
  ) {
    return { ok: true, action: 'status', message: buildFleetStatusReport() }
  }

  if (lower === '/devices' || lower === 'list devices' || lower === 'show devices' || lower === 'devices') {
    const devices = listDevices()
    if (devices.length === 0) {
      return { ok: true, action: 'list_devices', message: 'No controllers registered.' }
    }
    const lines = devices.map((d) => {
      const st = getCachedState(d.id)
      const tag = d.is_online !== 1 ? '[OFFLINE]' : (st?.on ? `[ON ${briToPct(st?.bri)}%]` : '[OFF]')
      return `${tag} ${d.name} (${d.ip_address})`
    })
    return { ok: true, action: 'list_devices', message: `Devices (${devices.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/groups' || lower === 'list groups' || lower === 'show groups' || lower === 'groups') {
    const groups = listGroups()
    if (groups.length === 0) {
      return { ok: true, action: 'list_groups', message: 'No groups configured.' }
    }
    const lines = groups.map((g) => `- ${g.name} (${g.type}, ${g.device_ids?.length || 0} devices)`)
    return { ok: true, action: 'list_groups', message: `Groups (${groups.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/rooms' || lower === 'list rooms' || lower === 'show rooms' || lower === 'rooms') {
    const rooms = listRooms()
    if (rooms.length === 0) {
      return { ok: true, action: 'list_rooms', message: 'No spatial rooms configured.' }
    }
    const lines = rooms.map((r) => `- ${r.name} (${r.floor_name || 'Floor'})`)
    return { ok: true, action: 'list_rooms', message: `Spatial Rooms (${rooms.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/routines' || lower === 'list routines' || lower === 'show routines' || lower === 'routines') {
    const routines = listRoutines()
    if (routines.length === 0) {
      return { ok: true, action: 'list_routines', message: 'No routines configured.' }
    }
    const lines = routines.map((r) => `[${r.enabled ? 'ENABLED' : 'DISABLED'}] ${r.name} (${r.steps?.length || 0} steps)`)
    return { ok: true, action: 'list_routines', message: `Routines (${routines.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/strips' || lower === 'list strips' || lower === 'show strips' || lower === 'strips') {
    const strips = listStrips()
    if (strips.length === 0) {
      return { ok: true, action: 'list_strips', message: 'No virtual strips configured.' }
    }
    const lines = strips.map((s) => `[${isStripPlaying(s.id) ? 'PLAYING' : 'IDLE'}] ${s.name} (${s.total_leds} LEDs)`)
    return { ok: true, action: 'list_strips', message: `Virtual Strips (${strips.length}):\n${lines.join('\n')}` }
  }

  if (
    lower === '/media' ||
    lower === 'media' ||
    lower === 'media status' ||
    lower.includes('now playing') ||
    lower.includes("what's playing") ||
    lower.includes('what is playing')
  ) {
    const st = getCurrentMediaState()
    const targets = getMediaTargets()
    if (!st?.is_playing) {
      return {
        ok: true,
        action: 'media_status',
        message: `Media Sync is idle (${targets.devices.length} devices, ${targets.groups.length} groups subscribed).`,
      }
    }
    return {
      ok: true,
      action: 'media_status',
      message: `Now Playing via ${st.source_label || st.source}: "${st.track_name}" by ${st.artist_name} (${targets.devices.length} devices, ${targets.groups.length} groups synced)`,
    }
  }

  if (lower === '/weather' || lower === 'weather' || lower === 'weather status') {
    const w = getCurrentWeatherState()
    if (w?.status === 'active') {
      return {
        ok: true,
        action: 'weather_status',
        message: `Weather: ${w.condition_name} (${w.description}) in ${w.city || 'Local'}, ${w.temp_c}C / ${w.temp_f}F, ${w.targetCounts?.devices || 0} devices synced.`,
      }
    }
    return { ok: true, action: 'weather_status', message: `Weather Sync status: ${w?.status || 'unconfigured'}` }
  }

  if (lower === 'sync weather' || lower === '/weather sync') {
    await pollWeather(true)
    return { ok: true, action: 'weather_sync', message: 'Triggered live Weather Sync.' }
  }

  // Stop virtual strips command
  const stopStripsCmd = /^\/strip\s+stop(?:\s+(.+))?$/i.exec(cleaned) || /^stop\s+(?:all\s+)?(?:virtual\s+)?strips?(?:\s+(.+))?$/i.exec(cleaned)
  if (stopStripsCmd) {
    const targetArg = (stopStripsCmd[1] || '').trim()
    if (!targetArg || targetArg.toLowerCase() === 'all') {
      await stopAllStrips({ restore: true })
      return { ok: true, action: 'strip_stop_all', message: 'Stopped all running virtual strips.' }
    }
    const strip = findBestNamedItem(targetArg, listStrips())
    if (!strip) {
      return { ok: false, action: 'strip_stop', message: `Virtual strip "${targetArg}" not found.` }
    }
    await stopStrip(strip.id)
    return { ok: true, action: 'strip_stop', message: `Stopped virtual strip "${strip.name}".` }
  }

  // Play virtual strip command
  const playStripCmd = /^\/strip\s+play\s+(.+)$/i.exec(cleaned)
  if (playStripCmd) {
    const rest = playStripCmd[1].trim()
    const tokens = rest.split(/\s+/)
    let pattern = 'rainbow'
    let stripQuery = rest
    if (tokens.length > 1 && STRIP_PATTERN_IDS.includes(tokens[tokens.length - 1].toLowerCase())) {
      pattern = tokens[tokens.length - 1].toLowerCase()
      stripQuery = tokens.slice(0, -1).join(' ')
    }
    const strip = findBestNamedItem(stripQuery, listStrips())
    if (!strip) {
      return { ok: false, action: 'strip_play', message: `Virtual strip matching "${stripQuery}" not found.` }
    }
    await playStrip(strip.id, { pattern })
    return { ok: true, action: 'strip_play', message: `Started virtual strip "${strip.name}" with pattern "${pattern}".` }
  }

  // Routine execution
  const routineMatch =
    /^\/run\s+(.+)$/i.exec(cleaned) ||
    /^(?:run|execute|start|trigger)\s+(?:the\s+)?(.+?)(?:\s+routine)?$/i.exec(cleaned)
  if (routineMatch && !/\b(?:all|everything|strip)\b/i.test(routineMatch[1])) {
    const candidate = routineMatch[1].replace(/\broutine\b/i, '').trim()
    const routines = listRoutines()
    const routine = findBestNamedItem(candidate, routines)
    if (routine && (cleaned.startsWith('/run') || lower.includes('routine') || scoreCandidate(normText(candidate), normText(routine.name)) >= 500)) {
      if (!routine.enabled) {
        return { ok: false, action: 'execute_routine', message: `Routine "${routine.name}" is disabled.` }
      }
      await executeRoutineNow(routine.id)
      return { ok: true, action: 'execute_routine', message: `Executed routine "${routine.name}".` }
    }
  }

  // Media sync toggle
  const mediaSyncMatch = /\b(enable|disable|turn on|turn off)\s+(?:media|spotify)\s+sync\s+(?:on|for)\s+(.+)$/i.exec(cleaned)
  if (mediaSyncMatch) {
    const enable = /^(enable|turn on)$/i.test(mediaSyncMatch[1])
    const target = findBestTarget(mediaSyncMatch[2])
    if (!target || target.kind === 'room') {
      return { ok: false, action: 'media_sync_toggle', message: `Could not find device or group "${mediaSyncMatch[2]}".` }
    }
    if (target.kind === 'device') {
      updateDevice(target.item.id, { spotify_sync_enabled: enable ? 1 : 0 })
    } else {
      updateGroup(target.item.id, { spotify_sync_enabled: enable ? 1 : 0 })
    }
    return {
      ok: true,
      action: 'media_sync_toggle',
      message: `Media Sync ${enable ? 'enabled' : 'disabled'} for ${target.kind} "${target.label}".`,
    }
  }

  // Master all-devices command (/all on, /all off, "turn all lights off", "dim all to 40%", "set all to blue")
  const isAllSlash = /^\/all\s+(on|off)(?:\s+(\d{1,3})%?)?$/i.exec(cleaned)
  const isAllNatural =
    /\b(all lights|all devices|everything|all strips)\b/i.test(lower) ||
    /^(?:turn|switch)\s+(?:all\s+)?(on|off)\b/i.test(lower) ||
    /^lights?\s+out$/i.test(lower)

  if (isAllSlash || isAllNatural) {
    const devices = listDevices().filter((d) => d.is_online === 1)
    let wantOn = null
    if (isAllSlash) {
      wantOn = isAllSlash[1].toLowerCase() === 'on'
    } else if (/^lights?\s+out$/i.test(lower) || /\b(?:turn|switch)\s+off\b|\ball\s+off\b|\beverything\s+off\b/i.test(lower)) {
      wantOn = false
    } else if (/\b(?:turn|switch)\s+on\b|\ball\s+on\b|\beverything\s+on\b/i.test(lower)) {
      wantOn = true
    }

    const briPct = isAllSlash?.[2] ? Math.max(0, Math.min(100, parseInt(isAllSlash[2], 10))) : extractBrightnessPct(cleaned)
    const color = extractColorSpec(cleaned)
    const effect = color ? null : extractEffectSpec(cleaned)

    const payload = {}
    if (wantOn !== null) payload.on = wantOn
    else if (briPct !== null || color || effect) payload.on = briPct === 0 ? false : true
    if (briPct !== null) payload.bri = pctToBri(briPct)

    if (color) {
      payload.pl = -1
      payload.seg = [{ id: 0, fx: 0, fxName: 'Solid', pal: 0, col: [color.rgb] }]
    } else if (effect) {
      payload.pl = -1
      payload.seg = [{ id: 0, fx: effect.id, fxName: effect.name }]
    }

    if (Object.keys(payload).length === 0) {
      return { ok: false, action: 'all_power', message: 'Specify an action for all devices (e.g. /all on, /all off, or "dim all to 40%").' }
    }

    if (payload.on === false) {
      await stopAllStrips({ restore: false }).catch(() => {})
    }
    const results = await Promise.all(devices.map((d) => sendDeviceCommand(d, payload)))
    const okCount = results.filter((r) => r?.ok).length
    const parts = []
    if (payload.on !== undefined) parts.push(payload.on ? 'ON' : 'OFF')
    if (briPct !== null) parts.push(`${briPct}%`)
    if (color) parts.push(color.label)
    if (effect) parts.push(effect.name)

    return {
      ok: true,
      action: 'all_control',
      message: `Updated ${okCount}/${devices.length} online devices: ${parts.join(', ')}.`,
    }
  }

  // Targeted device / group / room control
  const preferredKind = /\bgroup\b/i.test(lower) ? 'group' : (/\broom\b/i.test(lower) ? 'room' : null)

  // Preset: "apply preset 3 to Living Room"
  const presetMatch = /\bpreset\s+(\d{1,3})\b/i.exec(cleaned)
  if (presetMatch) {
    const presetId = Math.max(1, Math.min(250, parseInt(presetMatch[1], 10)))
    const remainder = cleaned.replace(presetMatch[0], ' ')
    const target = findBestTarget(remainder, preferredKind)
    if (!target) {
      return { ok: false, action: 'apply_preset', message: `Preset #${presetId} requested, but no matching device, group, or room was found.` }
    }
    const res = await applyPayloadToTarget(target, { on: true, ps: presetId })
    return { ok: res.ok, action: 'apply_preset', message: `Applied preset #${presetId} to ${res.summary}.` }
  }

  // Stored custom palette: "apply Sunset palette to Kitchen"
  const paletteMatch = /\bpalette\b/i.test(lower)
  if (paletteMatch) {
    const palettes = getDb().prepare('SELECT * FROM palettes').all()
    const pal = findBestNamedItem(cleaned, palettes)
    const target = findBestTarget(pal ? cleaned.replace(new RegExp(pal.name, 'i'), ' ') : cleaned, preferredKind)
    if (pal && target) {
      let cols = []
      try {
        cols = JSON.parse(pal.colors_json || '[]')
          .map(hexToRgb)
          .filter(Boolean)
      } catch {}
      if (cols.length > 0) {
        const res = await applyPayloadToTarget(target, { on: true, seg: [{ id: 0, col: cols.slice(0, 3) }] })
        return { ok: res.ok, action: 'apply_palette', message: `Applied palette "${pal.name}" to ${res.summary}.` }
      }
    }
  }

  const target = findBestTarget(cleaned, preferredKind)
  if (!target) {
    return {
      ok: false,
      action: 'unknown',
      message: 'Could not match a command or target device, group, or room. Send /help for examples.',
    }
  }

  const briPct = extractBrightnessPct(cleaned)
  const color = extractColorSpec(cleaned)
  const effect = extractEffectSpec(cleaned)
  const hasOff = /\b(?:turn\s+off|switch\s+off|power\s+off|off)\b/i.test(lower)
  const hasOn = /\b(?:turn\s+on|switch\s+on|power\s+on|on)\b/i.test(lower)

  const payload = {}
  if (hasOff && !hasOn && briPct === null && !color && !effect) {
    payload.on = false
  } else if (hasOn) {
    payload.on = true
  } else if (briPct !== null || color || effect) {
    payload.on = briPct === 0 ? false : true
  }

  if (briPct !== null) {
    payload.bri = pctToBri(briPct)
  }

  if (effect && effect.id !== 0) {
    payload.pl = -1
    payload.seg = [{
      id: 0,
      fx: effect.id,
      fxName: effect.name,
      ...(color ? { pal: 0, col: [color.rgb] } : {}),
    }]
  } else if (color) {
    payload.pl = -1
    payload.seg = [{ id: 0, fx: 0, fxName: 'Solid', pal: 0, col: [color.rgb] }]
  } else if (effect) {
    payload.pl = -1
    payload.seg = [{ id: 0, fx: 0, fxName: 'Solid' }]
  }

  if (Object.keys(payload).length === 0) {
    // Querying state for a named target if user just typed the device name
    if (target.kind === 'device') {
      const st = getCachedState(target.item.id)
      const statusStr = target.item.is_online !== 1 ? 'Offline' : (st?.on ? `ON (${briToPct(st?.bri)}%)` : 'OFF')
      return { ok: true, action: 'device_info', message: `${target.label} (${target.item.ip_address}): ${statusStr}` }
    }
    return {
      ok: false,
      action: 'missing_action',
      message: `Matched ${target.kind} "${target.label}", but no action was specified (try on, off, brightness %, color, or effect).`,
    }
  }

  const result = await applyPayloadToTarget(target, payload)
  if (!result.ok) {
    return { ok: false, action: 'target_control', message: `Failed to reach ${result.summary}.` }
  }

  const changes = []
  if (payload.on !== undefined) changes.push(payload.on ? 'ON' : 'OFF')
  if (briPct !== null) changes.push(`${briPct}%`)
  if (color) changes.push(color.label)
  if (effect) changes.push(effect.name)

  return {
    ok: true,
    action: 'target_control',
    message: `Updated ${result.summary}: ${changes.join(', ')}.`,
  }
}
