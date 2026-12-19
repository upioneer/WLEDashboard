import { getDb } from '../db/database.js'
import { listDevices, getDevice, getCachedState, sendDeviceCommand, updateDevice } from './deviceService.js'
import { listGroups, getGroup, sendGroupCommand, updateGroup } from './groupService.js'
import { listRooms, sendRoomCommand } from './spatialService.js'
import { listRoutines, executeRoutineNow } from './automationService.js'
import { listStrips, getStrip } from './stripService.js'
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
const SORTED_STRIP_PATTERNS = [...STRIP_PATTERN_IDS].sort((a, b) => b.length - a.length)

const COMMAND_NOISE_WORDS = new Set([
  'turn', 'switch', 'power', 'set', 'dim', 'make', 'change', 'apply', 'run', 'play', 'put',
  'the', 'my', 'a', 'an', 'to', 'at', 'on', 'off', 'in', 'for', 'of', 'and', 'with', 'please',
  'bright', 'brightness', 'bri', 'color', 'effect', 'preset', 'palette', 'pattern',
  'light', 'lights', 'led', 'leds', 'device', 'devices', 'group', 'groups', 'room', 'rooms',
  'strip', 'strips', 'virtual',
])

const TRAILING_UNIT_WORDS = new Set([
  'light', 'lights', 'led', 'leds', 'device', 'devices', 'lamp', 'lamps', 'unit', 'units',
  'group', 'groups', 'room', 'rooms', 'strip', 'strips',
])

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeNorm(normStr) {
  return normStr ? normStr.split(' ').filter(Boolean) : []
}

function naturalSortByName(items) {
  return [...items].sort((a, b) =>
    String(a?.name || '').localeCompare(String(b?.name || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  )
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

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function scoreCandidate(queryNorm, labelNorm) {
  if (!queryNorm || !labelNorm) return 0
  if (queryNorm === labelNorm) return 1000 + labelNorm.length
  if (labelNorm.startsWith(queryNorm)) return 750 + queryNorm.length
  if (queryNorm.includes(labelNorm)) return 600 + labelNorm.length
  if (labelNorm.includes(queryNorm)) return 500 + queryNorm.length

  const qTokens = tokenizeNorm(queryNorm)
  const lTokens = tokenizeNorm(labelNorm)
  let hits = 0
  for (const t of lTokens) {
    if (qTokens.includes(t)) hits += 1
  }
  if (hits === 0) return 0
  const coverage = hits / Math.max(1, lTokens.length)
  return coverage >= 0.5 ? Math.round(coverage * 300) + hits * 15 : 0
}

function buildAllTargetCandidates() {
  const candidates = []
  for (const d of listDevices()) {
    const norm = normText(d.name)
    if (!norm) continue
    candidates.push({
      kind: 'device',
      id: d.id,
      item: d,
      label: d.name,
      norm,
      tokens: tokenizeNorm(norm),
    })
  }
  for (const g of listGroups()) {
    const norm = normText(g.name)
    if (!norm) continue
    candidates.push({
      kind: 'group',
      id: g.id,
      item: g,
      label: g.name,
      norm,
      tokens: tokenizeNorm(norm),
    })
  }
  for (const r of listRooms()) {
    const norm = normText(r.name)
    if (!norm) continue
    candidates.push({
      kind: 'room',
      id: r.id,
      item: r,
      label: r.name,
      norm,
      tokens: tokenizeNorm(norm),
    })
  }
  for (const s of listStrips()) {
    const norm = normText(s.name)
    if (!norm) continue
    candidates.push({
      kind: 'strip',
      id: s.id,
      item: s,
      label: s.name,
      norm,
      tokens: tokenizeNorm(norm),
    })
  }
  return candidates
}

function findBestTarget(rawText, preferredKind = null) {
  const qNorm = normText(rawText)
  if (!qNorm) return null

  const candidates = buildAllTargetCandidates()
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
  const hexMatch = /#([0-9a-fA-F]{6})\b/.exec(rawText)
  if (hexMatch) {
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

function extractStripPatternSpec(rawText) {
  const padded = ` ${normText(rawText)} `
  for (const pat of SORTED_STRIP_PATTERNS) {
    if (padded.includes(` ${pat} `)) {
      return pat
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

function removeNormalizedPhrase(rawText, phraseNorm) {
  const tokens = tokenizeNorm(phraseNorm)
  if (tokens.length === 0) return rawText
  const pattern = tokens.map(escapeRegExp).join('[^a-z0-9]+')
  return rawText.replace(new RegExp(`(^|[^a-z0-9])${pattern}(?=$|[^a-z0-9])`, 'ig'), '$1 ')
}

function resolveLiveTargetItem(target) {
  if (target.item) return target.item
  if (target.kind === 'device') return getDevice(target.id)
  if (target.kind === 'group') return getGroup(target.id)
  if (target.kind === 'room') return listRooms().find((r) => r.id === target.id) || null
  if (target.kind === 'strip') return getStrip(target.id)
  return null
}

function describeActionSummary(payload, { briPct = null, color = null, effect = null, stripPattern = null } = {}) {
  const parts = []
  if (stripPattern) {
    parts.push(`pattern "${stripPattern}"`)
    if (briPct !== null) parts.push(`${briPct}%`)
    if (color) parts.push(color.label)
    return parts.join(', ')
  }
  if (payload?.on !== undefined) parts.push(payload.on ? 'ON' : 'OFF')
  if (briPct !== null) parts.push(`${briPct}%`)
  else if (payload?.bri !== undefined) parts.push(`${briToPct(payload.bri)}%`)
  if (color) parts.push(color.label)
  if (effect) parts.push(effect.name)
  return parts.join(', ') || 'Updated'
}

function buildActionPayload({ actionText, forcedPower = null, allowModifierExtraction = true }) {
  const lower = actionText.toLowerCase()
  const briPct = allowModifierExtraction ? extractBrightnessPct(actionText) : null
  const color = allowModifierExtraction ? extractColorSpec(actionText) : null
  const effect = allowModifierExtraction ? extractEffectSpec(actionText) : null
  const stripPattern = allowModifierExtraction
    ? (extractStripPatternSpec(actionText) || (effect && STRIP_PATTERN_IDS.includes(normText(effect.name)) ? normText(effect.name) : null))
    : null

  const hasOff =
    forcedPower === false ||
    /\b(?:turn\s+off|switch\s+off|power\s+off|off)\b/i.test(lower)
  const hasOn =
    forcedPower === true ||
    /\b(?:turn\s+on|switch\s+on|power\s+on|on)\b/i.test(lower)

  const payload = {}
  if (hasOff && !hasOn && briPct === null && !color && !effect && !stripPattern) {
    payload.on = false
  } else if (hasOn) {
    payload.on = true
  } else if (briPct !== null || color || effect || stripPattern) {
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

  const effectiveStripPattern =
    payload.on === false
      ? null
      : (stripPattern || (color && !effect ? 'solid' : null))

  const stripParams = {}
  if (color?.rgb) stripParams.color1 = color.rgb
  if (briPct !== null) stripParams.brightness = pctToBri(briPct)

  return {
    payload,
    briPct,
    color,
    effect,
    stripPattern: effectiveStripPattern,
    stripParams,
    actionSummary: describeActionSummary(payload, {
      briPct,
      color,
      effect,
      stripPattern: payload.on === false ? null : stripPattern,
    }),
  }
}

export async function applyPayloadToTarget(target, payload, options = {}) {
  const item = resolveLiveTargetItem(target)
  const label = target.label || item?.name || String(target.id)
  if (!item) {
    return {
      ok: false,
      summary: `${target.kind} "${label}" (not found)`,
    }
  }

  if (target.kind === 'device') {
    const res = await sendDeviceCommand(item, payload)
    return {
      ok: Boolean(res?.ok),
      summary: `Device "${label}"`,
    }
  }

  if (target.kind === 'group') {
    const res = await sendGroupCommand(item.id, payload)
    return {
      ok: Boolean(res?.ok),
      summary: `Group "${label}" (${res?.count ?? 0} online devices)`,
    }
  }

  if (target.kind === 'room') {
    const db = getDb()
    const anchors = db.prepare('SELECT device_id FROM anchors WHERE room_id = ? AND device_id IS NOT NULL').all(item.id)
    const devIds = [...new Set(anchors.map((a) => a.device_id))]
    const onlineCount = devIds.filter((id) => getDevice(id)?.is_online === 1).length
    await sendRoomCommand(item.id, payload)
    return {
      ok: onlineCount > 0 || devIds.length === 0,
      summary: `Room "${label}" (${onlineCount} online devices)`,
    }
  }

  // Virtual Strip control
  const memberIds = [...new Set((item.members || []).map((m) => m.device_id).filter(Boolean))]
  const onlineMembers = memberIds.map((id) => getDevice(id)).filter((d) => d && d.is_online === 1)

  if (payload?.on === false) {
    const wasPlaying = isStripPlaying(item.id)
    await stopStrip(item.id, { restore: false }).catch(() => {})
    const results = await Promise.all(onlineMembers.map((dev) => sendDeviceCommand(dev, { on: false })))
    const reachedCount = results.filter((r) => r?.ok).length
    return {
      ok: reachedCount > 0 || wasPlaying || onlineMembers.length === 0,
      summary: `Virtual Strip "${label}" (${reachedCount}/${memberIds.length} member devices)`,
    }
  }

  const stripPattern = options.stripPattern || null
  if (stripPattern) {
    if (onlineMembers.length > 0 && payload?.bri !== undefined) {
      await Promise.all(onlineMembers.map((dev) => sendDeviceCommand(dev, { on: true, bri: payload.bri }).catch(() => {})))
    }
    await playStrip(item.id, { pattern: stripPattern, params: options.stripParams || {} })
    return {
      ok: true,
      summary: `Virtual Strip "${label}" (${stripPattern}, ${onlineMembers.length} online members)`,
    }
  }

  if (onlineMembers.length === 0) {
    return {
      ok: false,
      summary: `Virtual Strip "${label}" (0/${memberIds.length} member devices online)`,
    }
  }
  const results = await Promise.all(onlineMembers.map((dev) => sendDeviceCommand(dev, payload)))
  const reachedCount = results.filter((r) => r?.ok).length
  return {
    ok: reachedCount > 0,
    summary: `Virtual Strip "${label}" (${reachedCount}/${memberIds.length} member devices)`,
  }
}

export async function applyResolvedTargets(targets, payload, options = {}) {
  const unique = []
  const seen = new Set()
  for (const t of targets || []) {
    const key = `${t.kind}:${t.id}`
    if (!seen.has(key)) {
      seen.add(key)
      unique.push(t)
    }
  }

  if (unique.length === 0) {
    return { ok: false, results: [], message: 'No targets specified.' }
  }

  const outcomes = await Promise.all(
    unique.map((t) => applyPayloadToTarget(t, payload, options)),
  )
  const succeeded = outcomes.filter((o) => o.ok)
  const actionLabel = options.actionSummary || describeActionSummary(payload, options)

  if (unique.length === 1) {
    const single = outcomes[0]
    if (!single.ok) {
      return {
        ok: false,
        results: outcomes,
        message: `Failed to reach ${single.summary}.`,
      }
    }
    return {
      ok: true,
      results: outcomes,
      message: `Updated ${single.summary}: ${actionLabel}.`,
    }
  }

  if (succeeded.length === 0) {
    return {
      ok: false,
      results: outcomes,
      message: `Failed to reach any of the ${unique.length} matching targets (${unique.map((t) => t.label).join(', ')}).`,
    }
  }

  return {
    ok: true,
    results: outcomes,
    message: `Updated ${succeeded.length}/${unique.length} targets (${unique.map((t) => t.label).join(', ')}): ${actionLabel}.`,
  }
}

function findExactPhraseTargets(rawText, preferredKind = null) {
  const candidates = buildAllTargetCandidates()
  const byNorm = new Map()
  for (const c of candidates) {
    if (!byNorm.has(c.norm)) byNorm.set(c.norm, [])
    byNorm.get(c.norm).push(c)
  }

  const sortedNorms = [...byNorm.keys()].sort((a, b) => b.length - a.length)
  let remainingText = rawText
  let padded = ` ${normText(remainingText)} `
  const matchedGroups = []

  for (const normKey of sortedNorms) {
    const needle = ` ${normKey} `
    if (padded.includes(needle)) {
      let group = byNorm.get(normKey)
      if (preferredKind) {
        const preferred = group.filter((c) => c.kind === preferredKind)
        if (preferred.length > 0) group = preferred
      }
      matchedGroups.push({ normKey, candidates: group })
      remainingText = removeNormalizedPhrase(remainingText, normKey)
      padded = ` ${normText(remainingText)} `
    }
  }

  return {
    matchedGroups,
    remainingText,
  }
}

function extractUnknownLeftoverTokens(remainingText, parsedAction) {
  let left = String(remainingText || '')
  left = left.replace(/\b(\d{1,3})\s*%/g, ' ')
  left = left.replace(/\b(?:brightness|bri)\s+(?:to\s+)?\d{1,3}\b/ig, ' ')
  if (parsedAction?.color?.matchedToken) {
    left = removeNormalizedPhrase(left, normText(parsedAction.color.matchedToken))
  }
  if (parsedAction?.effect?.name) {
    left = removeNormalizedPhrase(left, normText(parsedAction.effect.name))
  }
  if (parsedAction?.stripPattern) {
    left = removeNormalizedPhrase(left, normText(parsedAction.stripPattern))
  }
  const tokens = tokenizeNorm(normText(left))
  return tokens.filter((t) => !COMMAND_NOISE_WORDS.has(t))
}

function stripActionTokensForTargetQuery(rawText, { forcedPower = null, parsedAction = null } = {}) {
  let s = String(rawText || '')
  s = s.replace(/^\/(?:on|off)\s+/i, ' ')
  s = s.replace(/\b(?:turn|switch|power)\s+(?:on|off)\b/ig, ' ')
  s = s.replace(/\b(\d{1,3})\s*%/g, ' ')
  s = s.replace(/\b(?:brightness|bri)\s+(?:to\s+)?\d{1,3}\b/ig, ' ')

  const isBareOffOrOn =
    forcedPower !== null ||
    /^\s*(?:turn|switch|power)\s+(?:on|off)\b/i.test(rawText)

  if (parsedAction?.color?.matchedToken && !isBareOffOrOn) {
    s = removeNormalizedPhrase(s, normText(parsedAction.color.matchedToken))
  } else if (parsedAction?.color?.matchedToken && /\b(?:to|at)\b/i.test(rawText)) {
    s = removeNormalizedPhrase(s, normText(parsedAction.color.matchedToken))
  }

  if (parsedAction?.effect?.name && !isBareOffOrOn) {
    s = removeNormalizedPhrase(s, normText(parsedAction.effect.name))
  } else if (parsedAction?.effect?.name && /\b(?:apply|to)\b/i.test(rawText)) {
    s = removeNormalizedPhrase(s, normText(parsedAction.effect.name))
  }

  return s
}

function splitTargetQuerySegments(queryText) {
  const clean = String(queryText || '')
    .replace(/\b(?:turn|switch|power|set|dim|make|change|apply|run|play|put|please)\b/ig, ' ')
    .replace(/\b(?:to|at|for|in|with|on|off)\b/ig, ' ')
    .replace(/\b(?:the|my|a|an)\b/ig, ' ')
    .trim()

  const rawParts = clean
    .split(/\s*(?:,|&|\band\b)\s*/i)
    .map((p) => normText(p))
    .filter(Boolean)

  return rawParts
}

function matchPartialSegment(segNorm, candidates, preferredKind = null) {
  const qTokens = tokenizeNorm(segNorm)
  if (qTokens.length === 0) {
    return { exactFullMatches: [], closeSuggestions: [] }
  }

  const findFullMatches = (tokens) => {
    const list = []
    for (const c of candidates) {
      if (tokens.every((qt) => c.tokens.includes(qt))) {
        list.push({
          ...c,
          _score: scoreCandidate(tokens.join(' '), c.norm) + (preferredKind && c.kind === preferredKind ? 120 : 0),
        })
      }
    }
    if (list.length > 0) return list

    // Prefix fallback per whole word if tokens are >= 3 chars (e.g. "kitch" -> "Kitchen")
    if (tokens.every((qt) => qt.length >= 3)) {
      for (const c of candidates) {
        if (tokens.every((qt) => c.tokens.some((lt) => lt.startsWith(qt)))) {
          list.push({
            ...c,
            _score: scoreCandidate(tokens.join(' '), c.norm) + (preferredKind && c.kind === preferredKind ? 120 : 0),
          })
        }
      }
    }
    return list
  }

  let fullMatches = findFullMatches(qTokens)
  if (fullMatches.length === 0 && qTokens.length > 1) {
    const trimmed = [...qTokens]
    while (trimmed.length > 1 && TRAILING_UNIT_WORDS.has(trimmed[trimmed.length - 1])) {
      trimmed.pop()
    }
    if (trimmed.length < qTokens.length) {
      fullMatches = findFullMatches(trimmed)
    }
  }

  if (fullMatches.length > 0) {
    fullMatches.sort((a, b) => b._score - a._score || a.label.localeCompare(b.label))
    if (preferredKind) {
      const preferred = fullMatches.filter((m) => m.kind === preferredKind)
      if (preferred.length > 0) fullMatches = preferred
    }
    return { exactFullMatches: fullMatches, closeSuggestions: [] }
  }

  // Zero full-token matches: collect close single-token / partial suggestions (never auto-executed)
  const suggestions = []
  for (const c of candidates) {
    let tokenHits = 0
    for (const qt of qTokens) {
      if (c.tokens.includes(qt) || (qt.length >= 3 && c.tokens.some((lt) => lt.startsWith(qt)))) {
        tokenHits += 1
      }
    }
    const sc = scoreCandidate(segNorm, c.norm)
    if (tokenHits > 0 || sc >= 180) {
      suggestions.push({
        ...c,
        _rank: tokenHits * 1000 + sc + (preferredKind && c.kind === preferredKind ? 120 : 0),
      })
    }
  }
  suggestions.sort((a, b) => b._rank - a._rank || a.label.localeCompare(b.label))
  return {
    exactFullMatches: [],
    closeSuggestions: suggestions.slice(0, 6),
  }
}

export function buildHelpMessage() {
  return [
    'WLEDashboard Command Reference',
    '',
    'Fleet & Info:',
    '/status - Summary of devices, groups, rooms, strips, media, and weather',
    '/devices - List controllers (sorted A-Z) with status and brightness',
    '/groups - List lighting groups (sorted A-Z)',
    '/rooms - List 3D spatial rooms (sorted A-Z)',
    '/routines - List automation routines',
    '/strips - List virtual strips and playback state (sorted A-Z)',
    '/media - Current multi-platform Media Sync track',
    '/weather - Current Weather Sync state',
    '',
    'Control:',
    '/on <name(s)> | /off <name(s)> - Power on/off a device, group, room, or strip',
    '/all on [0-100%] | /all off - Master fleet power across all online devices',
    '/run <routine name> - Execute an automation routine',
    '/strip play <name> [pattern] | /strip stop [name|all]',
    '/mode [confirm|auto] - Switch partial-match confirmation vs fast auto-match',
    '',
    'Natural Language Examples:',
    '- "Turn off Desk Halo"',
    '- "Turn off TV Left and TV Right"',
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
  const strips = listStrips()
  const online = devices.filter((d) => d.is_online === 1)
  const active = online.filter((d) => getCachedState(d.id)?.on)
  const media = getCurrentMediaState()
  const weather = getCurrentWeatherState()

  const lines = [
    `Fleet Status: ${active.length}/${online.length} online devices ON (${devices.length} total, ${groups.length} groups, ${rooms.length} rooms, ${strips.length} strips)`,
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

export async function executeAgentCommand(rawInput, options = {}) {
  const ambiguousMode = options.ambiguousMode === 'auto' ? 'auto' : 'confirm'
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
    const devices = naturalSortByName(listDevices())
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
    const groups = naturalSortByName(listGroups())
    if (groups.length === 0) {
      return { ok: true, action: 'list_groups', message: 'No groups configured.' }
    }
    const lines = groups.map((g) => `- ${g.name} (${g.type}, ${g.device_ids?.length || 0} devices)`)
    return { ok: true, action: 'list_groups', message: `Groups (${groups.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/rooms' || lower === 'list rooms' || lower === 'show rooms' || lower === 'rooms') {
    const rooms = naturalSortByName(listRooms())
    if (rooms.length === 0) {
      return { ok: true, action: 'list_rooms', message: 'No spatial rooms configured.' }
    }
    const lines = rooms.map((r) => `- ${r.name} (${r.floor_name || 'Floor'})`)
    return { ok: true, action: 'list_rooms', message: `Spatial Rooms (${rooms.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/routines' || lower === 'list routines' || lower === 'show routines' || lower === 'routines') {
    const routines = naturalSortByName(listRoutines())
    if (routines.length === 0) {
      return { ok: true, action: 'list_routines', message: 'No routines configured.' }
    }
    const lines = routines.map((r) => `[${r.enabled ? 'ENABLED' : 'DISABLED'}] ${r.name} (${r.steps?.length || 0} steps)`)
    return { ok: true, action: 'list_routines', message: `Routines (${routines.length}):\n${lines.join('\n')}` }
  }

  if (lower === '/strips' || lower === 'list strips' || lower === 'show strips' || lower === 'strips') {
    const strips = naturalSortByName(listStrips())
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
    if (!target || target.kind === 'room' || target.kind === 'strip') {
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

  // Master all-devices command (requires explicit fleet phrasing like "/all off", "all lights", "everything")
  const isAllSlash = /^\/all\s+(on|off)(?:\s+(\d{1,3})%?)?$/i.exec(cleaned)
  const isAllNatural =
    /\b(all lights|all devices|everything|all strips)\b/i.test(lower) ||
    /^lights?\s+out$/i.test(lower) ||
    /^(?:turn|switch|power)\s+(?:all|everything)\s+(on|off)\b/i.test(lower) ||
    /^(?:turn|switch|power)\s+(on|off)\s+(?:all|everything)\b/i.test(lower) ||
    /^(?:dim|set)\s+(?:all|everything)\b/i.test(lower) ||
    /^(?:all|everything)\s+(?:lights?\s+)?(on|off)\b/i.test(lower)

  if (isAllSlash || isAllNatural) {
    const devices = listDevices().filter((d) => d.is_online === 1)
    let wantOn = null
    if (isAllSlash) {
      wantOn = isAllSlash[1].toLowerCase() === 'on'
    } else if (/^lights?\s+out$/i.test(lower) || /\b(?:turn|switch|power)\s+(?:(?:all|everything)\s+)?off\b|\b(?:all|everything)\s+(?:lights?\s+)?off\b/i.test(lower)) {
      wantOn = false
    } else if (/\b(?:turn|switch|power)\s+(?:(?:all|everything)\s+)?on\b|\b(?:all|everything)\s+(?:lights?\s+)?on\b/i.test(lower)) {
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

  // Safe refusal for bare power commands without a target ("turn off", "/off", "turn on")
  if (
    /^\/(on|off)\s*$/i.test(cleaned) ||
    /^(?:turn|switch|power)\s+(?:the\s+|lights?\s+)?(on|off)\s*$/i.test(lower) ||
    /^(?:turn|switch|power)\s+(on|off)\s+(?:the\s+|lights?\s+)?$/i.test(lower) ||
    /^(?:on|off)\s*$/i.test(lower)
  ) {
    return {
      ok: false,
      action: 'missing_target',
      message: 'No target specified. Name a device, group, room, or virtual strip (e.g. "turn off TV Left" or "/off Office"), or use "/all off" to control every device.',
    }
  }

  // Slash target power commands: /on <target(s)> | /off <target(s)>
  const slashPowerMatch = /^\/(on|off)\s+(.+)$/i.exec(cleaned)
  const forcedPower = slashPowerMatch ? slashPowerMatch[1].toLowerCase() === 'on' : null
  const commandText = slashPowerMatch ? slashPowerMatch[2].trim() : cleaned

  const preferredKind = /\bvirtual\s+strips?\b/i.test(commandText)
    ? 'strip'
    : (/\bgroups?\b/i.test(commandText) ? 'group' : (/\brooms?\b/i.test(commandText) ? 'room' : null))

  // Preset: "apply preset 3 to Living Room"
  const presetMatch = /\bpreset\s+(\d{1,3})\b/i.exec(commandText)
  if (presetMatch) {
    const presetId = Math.max(1, Math.min(250, parseInt(presetMatch[1], 10)))
    const remainder = commandText.replace(presetMatch[0], ' ')
    const target = findBestTarget(remainder, preferredKind)
    if (!target) {
      return { ok: false, action: 'apply_preset', message: `Preset #${presetId} requested, but no matching device, group, room, or strip was found.` }
    }
    const res = await applyPayloadToTarget(target, { on: true, ps: presetId })
    return { ok: res.ok, action: 'apply_preset', message: `Applied preset #${presetId} to ${res.summary}.` }
  }

  // Stored custom palette: "apply Sunset palette to Kitchen"
  if (/\bpalette\b/i.test(commandText)) {
    const palettes = getDb().prepare('SELECT * FROM palettes').all()
    const pal = findBestNamedItem(commandText, palettes)
    const remainder = pal ? removeNormalizedPhrase(commandText, normText(pal.name)) : commandText
    const target = findBestTarget(remainder, preferredKind)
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

  // Phase A: Exact whole-phrase target extraction (longest name first so "Sunrise Strip" consumes before effect "Sunrise")
  const allCandidates = buildAllTargetCandidates()
  const { matchedGroups, remainingText } = findExactPhraseTargets(commandText, preferredKind)

  if (matchedGroups.length > 0) {
    const actionSpec = buildActionPayload({ actionText: remainingText, forcedPower })
    const leftoverUnknown = extractUnknownLeftoverTokens(remainingText, actionSpec)

    // Check whether an additional non-exact segment existed (e.g. "turn off TV Left and BogusDevice")
    let phaseBTargets = []
    if (leftoverUnknown.length > 0) {
      const cleanedRemainder = stripActionTokensForTargetQuery(remainingText, {
        forcedPower,
        parsedAction: actionSpec,
      })
      const leftoverSegs = splitTargetQuerySegments(cleanedRemainder)
      const unmatchedSegs = []
      for (const seg of leftoverSegs) {
        const segTokens = tokenizeNorm(seg).filter((t) => !COMMAND_NOISE_WORDS.has(t))
        if (segTokens.length === 0) continue
        const m = matchPartialSegment(segTokens.join(' '), allCandidates, preferredKind)
        if (m.exactFullMatches.length === 1) {
          phaseBTargets.push(m.exactFullMatches[0])
        } else {
          unmatchedSegs.push({ seg, match: m })
        }
      }

      if (unmatchedSegs.length > 0) {
        const firstMiss = unmatchedSegs[0]
        const hint = firstMiss.match.closeSuggestions.length > 0
          ? ` Closest matches: ${firstMiss.match.closeSuggestions.map((s) => s.label).join(', ')}.`
          : ''
        return {
          ok: false,
          action: 'not_found',
          message: `No matching target found for "${firstMiss.seg}".${hint}`,
        }
      }
    }

    // Check if any exact phrase had multiple identical-name kinds (e.g., Room "Office" and Group "Office")
    const tiedGroup = matchedGroups.find((g) => g.candidates.length > 1)
    if (tiedGroup && matchedGroups.length === 1 && phaseBTargets.length === 0) {
      const hasValidAction = Object.keys(actionSpec.payload).length > 0 || Boolean(actionSpec.stripPattern)
      if (!hasValidAction) {
        return {
          ok: false,
          action: 'missing_action',
          message: `Multiple targets share the name "${tiedGroup.candidates[0].label}". Specify an action (on, off, %, color, or effect).`,
        }
      }
      if (ambiguousMode === 'confirm') {
        const cands = tiedGroup.candidates.map(({ kind, id, label }) => ({ kind, id, label }))
        return {
          ok: true,
          action: 'disambiguate',
          query: tiedGroup.normKey,
          payload: actionSpec.payload,
          stripPattern: actionSpec.stripPattern,
          stripParams: actionSpec.stripParams,
          actionSummary: actionSpec.actionSummary,
          candidates: cands,
          message: `Multiple targets named "${cands[0].label}" found for ${actionSpec.actionSummary}:\n${cands.map((c) => `- ${c.label} [${c.kind}]`).join('\n')}\nChoose which target to update:`,
        }
      }
    }

    const resolved = [
      ...matchedGroups.flatMap((g) => g.candidates),
      ...phaseBTargets,
    ]

    if (Object.keys(actionSpec.payload).length === 0 && !actionSpec.stripPattern) {
      if (resolved.length === 1 && resolved[0].kind === 'device') {
        const dev = resolveLiveTargetItem(resolved[0])
        const st = getCachedState(dev.id)
        const statusStr = dev.is_online !== 1 ? 'Offline' : (st?.on ? `ON (${briToPct(st?.bri)}%)` : 'OFF')
        return { ok: true, action: 'device_info', message: `${dev.name} (${dev.ip_address}): ${statusStr}` }
      }
      if (resolved.length === 1 && resolved[0].kind === 'strip') {
        const st = resolveLiveTargetItem(resolved[0])
        return { ok: true, action: 'strip_info', message: `Virtual Strip "${st.name}": ${isStripPlaying(st.id) ? 'PLAYING' : 'IDLE'} (${st.total_leds} LEDs)` }
      }
      return {
        ok: false,
        action: 'missing_action',
        message: `Matched ${resolved.map((t) => `${t.kind} "${t.label}"`).join(', ')}, but no action was specified (try on, off, brightness %, color, or effect).`,
      }
    }

    const applyRes = await applyResolvedTargets(resolved, actionSpec.payload, {
      stripPattern: actionSpec.stripPattern,
      stripParams: actionSpec.stripParams,
      actionSummary: actionSpec.actionSummary,
    })
    return {
      ok: applyRes.ok,
      action: 'target_control',
      message: applyRes.message,
    }
  }

  // Phase B: Partial / whole-word target matching (never falls back to fleet power)
  const prelimAction = buildActionPayload({ actionText: commandText, forcedPower })
  const queryText = stripActionTokensForTargetQuery(commandText, { forcedPower, parsedAction: prelimAction })
  const segments = splitTargetQuerySegments(queryText)

  if (segments.length === 0) {
    return {
      ok: false,
      action: 'unknown',
      message: 'Could not identify a target device, group, room, or virtual strip. Send /help or /devices to see available names.',
    }
  }

  const finalAction = buildActionPayload({ actionText: commandText, forcedPower })
  const hasAction = Object.keys(finalAction.payload).length > 0 || Boolean(finalAction.stripPattern)

  const uniqueMatched = []
  const ambiguousMatches = []
  const unresolvedSuggestions = []

  for (const seg of segments) {
    const res = matchPartialSegment(seg, allCandidates, preferredKind)
    if (res.exactFullMatches.length === 1) {
      uniqueMatched.push(res.exactFullMatches[0])
    } else if (res.exactFullMatches.length > 1) {
      ambiguousMatches.push({ seg, matches: res.exactFullMatches })
    } else {
      unresolvedSuggestions.push({ seg, suggestions: res.closeSuggestions })
    }
  }

  if (unresolvedSuggestions.length > 0) {
    const first = unresolvedSuggestions[0]
    if (first.suggestions.length > 0) {
      const cands = first.suggestions.map(({ kind, id, label }) => ({ kind, id, label }))
      const lines = cands.map((c) => `- ${c.label}${c.kind !== 'device' ? ` [${c.kind}]` : ''}`)
      if (hasAction && ambiguousMode === 'confirm') {
        return {
          ok: false,
          action: 'ambiguous_suggestions',
          query: first.seg,
          payload: finalAction.payload,
          stripPattern: finalAction.stripPattern,
          stripParams: finalAction.stripParams,
          actionSummary: finalAction.actionSummary,
          candidates: cands,
          message: `No exact target named "${first.seg}" was found. Closest matches for ${finalAction.actionSummary}:\n${lines.join('\n')}`,
        }
      }
      return {
        ok: false,
        action: 'not_found',
        query: first.seg,
        candidates: cands,
        message: `No exact or full-word target found for "${first.seg}". Closest matches:\n${lines.join('\n')}`,
      }
    }
    return {
      ok: false,
      action: 'not_found',
      message: `No device, group, room, or virtual strip found matching "${first.seg}". Send /devices, /groups, /rooms, or /strips to list names.`,
    }
  }

  const combinedCandidates = [
    ...uniqueMatched,
    ...ambiguousMatches.flatMap((a) => a.matches),
  ]

  // Deduplicate combined candidates
  const deduped = []
  const seenKeys = new Set()
  for (const c of combinedCandidates) {
    const key = `${c.kind}:${c.id}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      deduped.push(c)
    }
  }

  if (!hasAction) {
    if (deduped.length === 1 && deduped[0].kind === 'device') {
      const dev = resolveLiveTargetItem(deduped[0])
      const st = getCachedState(dev.id)
      const statusStr = dev.is_online !== 1 ? 'Offline' : (st?.on ? `ON (${briToPct(st?.bri)}%)` : 'OFF')
      return { ok: true, action: 'device_info', message: `${dev.name} (${dev.ip_address}): ${statusStr}` }
    }
    return {
      ok: false,
      action: 'missing_action',
      message: `Matched ${deduped.map((t) => `"${t.label}"`).join(', ')}, but no action was specified (try on, off, brightness %, color, or effect).`,
    }
  }

  if (ambiguousMatches.length > 0 && ambiguousMode === 'confirm') {
    const queryLabel = ambiguousMatches.map((a) => a.seg).join(', ')
    const cands = deduped.map(({ kind, id, label }) => ({ kind, id, label }))
    const listLines = cands.map((c) => `- ${c.label}${c.kind !== 'device' ? ` [${c.kind}]` : ''}`)
    return {
      ok: true,
      action: 'disambiguate',
      query: queryLabel,
      payload: finalAction.payload,
      stripPattern: finalAction.stripPattern,
      stripParams: finalAction.stripParams,
      actionSummary: finalAction.actionSummary,
      candidates: cands,
      message: `Multiple targets match "${queryLabel}" for ${finalAction.actionSummary}:\n${listLines.join('\n')}\nChoose which target to update:`,
    }
  }

  const applyRes = await applyResolvedTargets(deduped, finalAction.payload, {
    stripPattern: finalAction.stripPattern,
    stripParams: finalAction.stripParams,
    actionSummary: finalAction.actionSummary,
  })
  return {
    ok: applyRes.ok,
    action: 'target_control',
    message: applyRes.message,
  }
}
