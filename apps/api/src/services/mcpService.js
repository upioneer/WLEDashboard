import { readFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  listDevices,
  getDevice,
  sendDeviceCommand,
  getCachedState,
  updateDevice,
} from './deviceService.js'
import { listGroups, getGroup, sendGroupCommand, updateGroup } from './groupService.js'
import { listRooms, sendRoomCommand } from './spatialService.js'
import { listRoutines, executeRoutineNow } from './automationService.js'
import { listStrips } from './stripService.js'
import { playStrip, stopStrip, stopAllStrips, getStripStatus } from './stripPlayer.js'
import { WLED_EFFECTS } from './studioService.js'
import { getMediaStatus, ingestWebhookNowPlaying } from './mediaSyncService.js'
import { getCurrentWeatherState, pollWeather } from './weatherService.js'
import { getTelegramStatus, broadcastTelegramNotification } from './telegramService.js'
import { executeAgentCommand } from './agentCommandService.js'
import { getDb } from '../db/database.js'

let MCP_VERSION = '1.0.0'
try {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  MCP_VERSION = pkg.version || MCP_VERSION
} catch (_) {}

function hexToRgb(hex) {
  const clean = String(hex).replace(/^#/, '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null
  const bigint = parseInt(clean, 16)
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255]
}

function parseColorList(colors) {
  if (!Array.isArray(colors)) return null
  const rgb = []
  for (const c of colors) {
    if (Array.isArray(c) && c.length >= 3) {
      rgb.push([c[0], c[1], c[2]])
      continue
    }
    const parsed = hexToRgb(c)
    if (!parsed) return null
    rgb.push(parsed)
  }
  return rgb.length ? rgb : null
}

function errorText(text) {
  return { isError: true, content: [{ type: 'text', text }] }
}

function okText(text) {
  return { content: [{ type: 'text', text }] }
}

function okJson(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] }
}

function resolveEffectInput(effectId, effectName) {
  if (typeof effectId === 'number' && Number.isFinite(effectId)) {
    const match = WLED_EFFECTS.find((e) => e.id === effectId)
    return { id: Math.max(0, Math.round(effectId)), name: match?.name || effectName || null }
  }
  if (typeof effectName === 'string' && effectName.trim()) {
    const q = effectName.trim().toLowerCase()
    const exact = WLED_EFFECTS.find((e) => e.name.toLowerCase() === q)
    if (exact) return exact
    const partial = WLED_EFFECTS.find((e) => e.name.toLowerCase().includes(q))
    if (partial) return partial
    return { id: 0, name: effectName.trim() }
  }
  return null
}

// ─── Tool Handlers (Exported for Direct Calls, MCP, & ACP) ───────────────────

export async function listDevicesTool() {
  const devices = listDevices()
  const result = devices.map((d) => {
    const state = getCachedState(d.id)
    return { ...d, state }
  })
  return okJson(result)
}

export async function setDeviceStateTool({ deviceId, on, bri, colorHex }) {
  const device = getDevice(deviceId)
  if (!device) {
    return errorText(`Device ${deviceId} not found.`)
  }

  const payload = {}
  if (on !== undefined) payload.on = on
  if (bri !== undefined) payload.bri = bri

  if (colorHex) {
    const rgb = hexToRgb(colorHex)
    if (!rgb) {
      return errorText(`Invalid colorHex "${colorHex}". Use hex format, e.g. #FF0000 for red.`)
    }
    payload.pl = -1
    payload.seg = [{ id: 0, fx: 0, fxName: 'Solid', pal: 0, col: [rgb] }]
  }

  const result = await sendDeviceCommand(device, payload)
  if (!result.ok) {
    return errorText(`Failed to send command to ${device.name}.`)
  }

  return okText(`Successfully updated device ${device.name}.`)
}

export async function setAllDevicesPowerTool({ on, bri }) {
  const devices = listDevices().filter((d) => d.is_online === 1)
  if (!on) {
    await stopAllStrips({ restore: false }).catch(() => {})
  }
  const payload = { on: Boolean(on) }
  if (bri !== undefined) payload.bri = bri

  const results = await Promise.all(devices.map((d) => sendDeviceCommand(d, payload)))
  const succeeded = results.filter((r) => r?.ok).length
  return okJson({
    on: Boolean(on),
    online_devices: devices.length,
    updated: succeeded,
  })
}

export async function setDeviceEffectTool({ deviceId, effectId, effectName, speed, intensity, colorHex }) {
  const device = getDevice(deviceId)
  if (!device) {
    return errorText(`Device ${deviceId} not found.`)
  }
  const fx = resolveEffectInput(effectId, effectName)
  if (!fx) {
    return errorText('Provide effectId or effectName.')
  }
  let col
  if (colorHex) {
    const rgb = hexToRgb(colorHex)
    if (!rgb) return errorText(`Invalid colorHex "${colorHex}".`)
    col = [rgb]
  }
  const seg = {
    id: 0,
    fx: fx.id,
    ...(fx.name ? { fxName: fx.name } : {}),
    ...(speed !== undefined ? { sx: speed } : {}),
    ...(intensity !== undefined ? { ix: intensity } : {}),
    ...(col ? { pal: 0, col } : {}),
  }
  const result = await sendDeviceCommand(device, { on: true, pl: -1, seg: [seg] })
  if (!result.ok) {
    return errorText(`Failed to apply effect to ${device.name}.`)
  }
  return okText(`Applied effect "${fx.name || fx.id}" to ${device.name}.`)
}

export async function applyPresetTool({ deviceId, presetId }) {
  const device = getDevice(deviceId)
  if (!device) {
    return errorText(`Device ${deviceId} not found.`)
  }

  const result = await sendDeviceCommand(device, { ps: presetId })
  if (!result.ok) {
    return errorText(`Failed to apply preset to ${device.name}.`)
  }

  return okText(`Successfully applied preset ${presetId} to ${device.name}.`)
}

export async function applyPaletteTool({ deviceId, paletteId, paletteName, colors, wledPalette }) {
  const device = getDevice(deviceId)
  if (!device) {
    return errorText(`Device ${deviceId} not found.`)
  }

  let rgb = parseColorList(colors) ?? null
  let pal = null

  if (!rgb && pal === null && (paletteId !== undefined && paletteId !== null && paletteId !== '')) {
    const db = getDb()
    const row = db.prepare('SELECT * FROM palettes WHERE id = ?').get(String(paletteId))
    if (row) {
      try {
        rgb = parseColorList(JSON.parse(row.colors_json || '[]')) ?? null
      } catch (_) {
        rgb = null
      }
    } else if (/^\d+$/.test(String(paletteId))) {
      pal = parseInt(String(paletteId), 10)
    }
    if (!rgb && pal === null) {
      return errorText(`Palette "${paletteId}" not found.`)
    }
  }

  if (!rgb && pal === null && paletteName) {
    const db = getDb()
    const row = db.prepare('SELECT * FROM palettes WHERE name = ?').get(paletteName)
    if (!row) {
      return errorText(`Palette "${paletteName}" not found.`)
    }
    try {
      rgb = parseColorList(JSON.parse(row.colors_json || '[]')) ?? null
    } catch (_) {
      rgb = null
    }
    if (!rgb) {
      return errorText(`Palette "${paletteName}" has no usable colors.`)
    }
  }

  if (wledPalette !== undefined && wledPalette !== null) {
    pal = wledPalette
    rgb = null
  }

  if (!rgb && pal === null) {
    return errorText('No palette provided. Supply paletteId, paletteName, colors, or wledPalette.')
  }

  const payload = pal !== null
    ? { seg: [{ pal }] }
    : { seg: [{ col: rgb.slice(0, 3) }] }

  const result = await sendDeviceCommand(device, payload)
  if (!result.ok) {
    return errorText(`Failed to apply palette to ${device.name}.`)
  }

  return okText(`Successfully applied palette to ${device.name}.`)
}

export async function getGroupsTool() {
  return okJson(listGroups())
}

export async function controlGroupTool({ groupId, on, bri, colorHex, effectName, mediaSyncEnabled }) {
  const group = getGroup(groupId)
  if (!group) {
    return errorText(`Group ${groupId} not found.`)
  }

  if (mediaSyncEnabled !== undefined) {
    updateGroup(groupId, { spotify_sync_enabled: mediaSyncEnabled ? 1 : 0 })
  }

  const payload = {}
  if (on !== undefined) payload.on = on
  if (bri !== undefined) payload.bri = bri

  const fx = effectName ? resolveEffectInput(undefined, effectName) : null
  let col
  if (colorHex) {
    const rgb = hexToRgb(colorHex)
    if (!rgb) return errorText(`Invalid colorHex "${colorHex}".`)
    col = [rgb]
  }
  if (fx || col) {
    payload.pl = -1
    payload.seg = [{
      id: 0,
      fx: fx ? fx.id : 0,
      fxName: fx ? fx.name : 'Solid',
      pal: 0,
      ...(col ? { col } : {}),
    }]
  }

  let cmdResult = { ok: true, count: 0 }
  if (Object.keys(payload).length > 0) {
    cmdResult = await sendGroupCommand(groupId, payload)
  }

  return okJson({
    group: group.name,
    ok: cmdResult.ok,
    devices_updated: cmdResult.count,
    media_sync_enabled: mediaSyncEnabled !== undefined ? Boolean(mediaSyncEnabled) : Boolean(group.spotify_sync_enabled),
  })
}

export async function getRoomsTool() {
  return okJson(listRooms())
}

export async function controlRoomTool({ roomId, on, bri, colorHex }) {
  const room = listRooms().find((r) => r.id === roomId)
  if (!room) {
    return errorText(`Room ${roomId} not found.`)
  }

  const payload = {}
  if (on !== undefined) payload.on = on
  if (bri !== undefined) payload.bri = bri
  if (colorHex) {
    const rgb = hexToRgb(colorHex)
    if (!rgb) return errorText(`Invalid colorHex "${colorHex}".`)
    payload.pl = -1
    payload.seg = [{ id: 0, fx: 0, fxName: 'Solid', pal: 0, col: [rgb] }]
  }
  if (Object.keys(payload).length === 0) {
    return errorText('Provide at least one field: on, bri, or colorHex.')
  }

  await sendRoomCommand(roomId, payload)
  return okText(`Dispatched update to room "${room.name}".`)
}

export async function getRoutinesTool() {
  return okJson(listRoutines())
}

export async function executeRoutineTool({ routineId, routineName }) {
  const routines = listRoutines()
  const match = routineId
    ? routines.find((r) => r.id === routineId)
    : (routineName ? routines.find((r) => r.name.toLowerCase() === String(routineName).trim().toLowerCase()) : null)

  if (!match) {
    return errorText(`Routine "${routineId || routineName || ''}" not found.`)
  }
  if (!match.enabled) {
    return errorText(`Routine "${match.name}" is disabled.`)
  }
  await executeRoutineNow(match.id)
  return okText(`Executed routine "${match.name}".`)
}

export async function getVirtualStripsTool() {
  const strips = listStrips().map((s) => ({
    ...s,
    status: getStripStatus(s.id),
  }))
  return okJson(strips)
}

export async function controlVirtualStripTool({ stripId, action, pattern = 'rainbow', params = {} }) {
  try {
    if (action === 'stop') {
      const res = await stopStrip(stripId)
      return okJson({ stripId, action: 'stop', ...res })
    }
    const res = await playStrip(stripId, { pattern, params })
    return okJson({ stripId, action: 'play', ...res })
  } catch (err) {
    return errorText(err.message)
  }
}

export async function getMediaStatusTool() {
  return okJson(getMediaStatus())
}

export async function pushMediaNowPlayingTool(args) {
  try {
    const state = await ingestWebhookNowPlaying(args)
    return okJson({ ok: true, state })
  } catch (err) {
    return errorText(err.message)
  }
}

export async function setMediaSyncTargetTool({ targetType, targetId, enabled }) {
  const flag = enabled ? 1 : 0
  if (targetType === 'device') {
    const updated = updateDevice(targetId, { spotify_sync_enabled: flag })
    if (!updated) return errorText(`Device ${targetId} not found.`)
    return okJson({ targetType, targetId, name: updated.name, media_sync_enabled: Boolean(flag) })
  }
  const updated = updateGroup(targetId, { spotify_sync_enabled: flag })
  if (!updated) return errorText(`Group ${targetId} not found.`)
  return okJson({ targetType, targetId, name: updated.name, media_sync_enabled: Boolean(flag) })
}

export async function getWeatherStatusTool() {
  return okJson(getCurrentWeatherState())
}

export async function triggerWeatherSyncTool() {
  await pollWeather(true)
  return okJson({ ok: true, state: getCurrentWeatherState() })
}

export async function getTelegramStatusTool() {
  return okJson(getTelegramStatus())
}

export async function sendTelegramNotificationTool({ message, chatId }) {
  try {
    const res = await broadcastTelegramNotification(message, chatId || null)
    if (!res.ok) return errorText(res.error || 'Failed to send Telegram notification.')
    return okJson(res)
  } catch (err) {
    return errorText(err.message)
  }
}

export async function chatCommandTool({ message }) {
  const res = await executeAgentCommand(message)
  return res.ok ? okText(res.message) : errorText(res.message)
}

// ─── Unified Tool Registry ────────────────────────────────────────────────────

const deviceIdField = z.string().describe('The ID of the device (from get_devices)')

export const TOOL_SPECS = [
  {
    name: 'get_devices',
    category: 'devices',
    description: 'Get a list of all configured WLED devices and their current state',
    schema: {},
    parameters: [],
    handler: listDevicesTool,
  },
  {
    name: 'set_state',
    category: 'devices',
    description: 'Turn a WLED device on/off or change its brightness/color',
    schema: {
      deviceId: deviceIdField,
      on: z.boolean().optional().describe('Set to true to turn on, false to turn off'),
      bri: z.number().min(0).max(255).optional().describe('Brightness level (0-255)'),
      colorHex: z.string().optional().describe('Color in hex format, e.g. #FF0000 for red'),
    },
    parameters: ['deviceId', 'on?', 'bri?', 'colorHex?'],
    handler: setDeviceStateTool,
  },
  {
    name: 'set_all_devices_power',
    category: 'devices',
    description: 'Turn all online WLED devices ON or OFF together (optionally setting brightness)',
    schema: {
      on: z.boolean().describe('Master power state for all online controllers'),
      bri: z.number().min(0).max(255).optional().describe('Optional brightness (0-255)'),
    },
    parameters: ['on', 'bri?'],
    handler: setAllDevicesPowerTool,
  },
  {
    name: 'set_device_effect',
    category: 'devices',
    description: 'Set a WLED animation effect on a device by name or ID',
    schema: {
      deviceId: deviceIdField,
      effectId: z.number().min(0).max(255).optional().describe('Numeric WLED effect ID'),
      effectName: z.string().optional().describe('WLED effect name, e.g. Rainbow, Fire 2012'),
      speed: z.number().min(0).max(255).optional().describe('Effect speed (0-255)'),
      intensity: z.number().min(0).max(255).optional().describe('Effect intensity (0-255)'),
      colorHex: z.string().optional().describe('Primary hex color override'),
    },
    parameters: ['deviceId', 'effectId?', 'effectName?', 'speed?', 'intensity?', 'colorHex?'],
    handler: setDeviceEffectTool,
  },
  {
    name: 'apply_palette',
    category: 'devices',
    description: 'Apply a stored color palette (or WLED built-in palette) to a device',
    schema: {
      deviceId: deviceIdField,
      paletteId: z.string().optional().describe('Stored palette ID, or a WLED built-in palette number'),
      paletteName: z.string().optional().describe('Stored palette name'),
      colors: z.array(z.string()).optional().describe("Inline color list in hex format, e.g. ['#FF0000', '#00FF00']"),
      wledPalette: z.number().min(0).max(255).optional().describe('WLED built-in palette number'),
    },
    parameters: ['deviceId', 'paletteId?', 'paletteName?', 'colors?', 'wledPalette?'],
    handler: applyPaletteTool,
  },
  {
    name: 'apply_preset',
    category: 'devices',
    description: 'Apply a WLED preset by its ID to a device',
    schema: {
      deviceId: deviceIdField,
      presetId: z.number().min(1).max(250).describe('The preset ID (1-250) to apply'),
    },
    parameters: ['deviceId', 'presetId'],
    handler: applyPresetTool,
  },
  {
    name: 'list_devices',
    category: 'devices',
    description: 'Alias of get_devices: list all configured WLED devices and their current state',
    schema: {},
    parameters: [],
    handler: listDevicesTool,
  },
  {
    name: 'set_device_state',
    category: 'devices',
    description: 'Alias of set_state: turn a WLED device on/off or change its brightness/color',
    schema: {
      deviceId: deviceIdField,
      on: z.boolean().optional().describe('Set to true to turn on, false to turn off'),
      bri: z.number().min(0).max(255).optional().describe('Brightness level (0-255)'),
      colorHex: z.string().optional().describe('Color in hex format, e.g. #FF0000 for red'),
    },
    parameters: ['deviceId', 'on?', 'bri?', 'colorHex?'],
    handler: setDeviceStateTool,
  },
  {
    name: 'get_groups',
    category: 'groups',
    description: 'List all lighting groups and member devices',
    schema: {},
    parameters: [],
    handler: getGroupsTool,
  },
  {
    name: 'control_group',
    category: 'groups',
    description: 'Control power, brightness, color, effect, or Media Sync state for a lighting group',
    schema: {
      groupId: z.string().describe('Group ID from get_groups'),
      on: z.boolean().optional(),
      bri: z.number().min(0).max(255).optional(),
      colorHex: z.string().optional(),
      effectName: z.string().optional(),
      mediaSyncEnabled: z.boolean().optional(),
    },
    parameters: ['groupId', 'on?', 'bri?', 'colorHex?', 'effectName?', 'mediaSyncEnabled?'],
    handler: controlGroupTool,
  },
  {
    name: 'get_rooms',
    category: 'spatial',
    description: 'List all 3D spatial rooms with floor and dwelling metadata',
    schema: {},
    parameters: [],
    handler: getRoomsTool,
  },
  {
    name: 'control_room',
    category: 'spatial',
    description: 'Control all lights anchored inside a 3D spatial room',
    schema: {
      roomId: z.string().describe('Room ID from get_rooms'),
      on: z.boolean().optional(),
      bri: z.number().min(0).max(255).optional(),
      colorHex: z.string().optional(),
    },
    parameters: ['roomId', 'on?', 'bri?', 'colorHex?'],
    handler: controlRoomTool,
  },
  {
    name: 'get_routines',
    category: 'automation',
    description: 'List all automation routines and step counts',
    schema: {},
    parameters: [],
    handler: getRoutinesTool,
  },
  {
    name: 'execute_routine',
    category: 'automation',
    description: 'Execute a saved automation routine immediately by ID or name',
    schema: {
      routineId: z.string().optional(),
      routineName: z.string().optional(),
    },
    parameters: ['routineId?', 'routineName?'],
    handler: executeRoutineTool,
  },
  {
    name: 'get_virtual_strips',
    category: 'strips',
    description: 'List multi-controller Virtual Strips and their current playback status',
    schema: {},
    parameters: [],
    handler: getVirtualStripsTool,
  },
  {
    name: 'control_virtual_strip',
    category: 'strips',
    description: 'Play or stop a Virtual Strip continuous traveling effect',
    schema: {
      stripId: z.string().describe('Strip ID from get_virtual_strips'),
      action: z.enum(['play', 'stop']),
      pattern: z.string().optional().describe('Pattern ID (solid, chase, wipe, rainbow, gradient, theater, breathe, comet, scanner, sparkle, fire, twinkle)'),
      params: z.record(z.unknown()).optional(),
    },
    parameters: ['stripId', 'action', 'pattern?', 'params?'],
    handler: controlVirtualStripTool,
  },
  {
    name: 'get_media_status',
    category: 'media',
    description: 'Get multi-platform Media Sync status, active track, provider states, and HTTP security policy',
    schema: {},
    parameters: [],
    handler: getMediaStatusTool,
  },
  {
    name: 'push_media_now_playing',
    category: 'media',
    description: 'Push a Now Playing track update to Media Sync via webhook (HTTPS-only or Advanced Mode whitelisted HTTP artwork URLs)',
    schema: {
      is_playing: z.boolean(),
      title: z.string().optional(),
      artist: z.string().optional(),
      album: z.string().optional(),
      album_art_url: z.string().optional().nullable(),
      source: z.string().optional(),
      device_name: z.string().optional(),
    },
    parameters: ['is_playing', 'title?', 'artist?', 'album?', 'album_art_url?', 'source?', 'device_name?'],
    handler: pushMediaNowPlayingTool,
  },
  {
    name: 'set_media_sync_target',
    category: 'media',
    description: 'Enable or disable Media Sync palette following on a device or group',
    schema: {
      targetType: z.enum(['device', 'group']),
      targetId: z.string(),
      enabled: z.boolean(),
    },
    parameters: ['targetType', 'targetId', 'enabled'],
    handler: setMediaSyncTargetTool,
  },
  {
    name: 'get_weather_status',
    category: 'weather',
    description: 'Get current live Weather Sync state and target counts',
    schema: {},
    parameters: [],
    handler: getWeatherStatusTool,
  },
  {
    name: 'trigger_weather_sync',
    category: 'weather',
    description: 'Force an immediate Weather Sync poll and lighting update',
    schema: {},
    parameters: [],
    handler: triggerWeatherSyncTool,
  },
  {
    name: 'get_telegram_status',
    category: 'telegram',
    description: 'Get Telegram mobile chat bot connection status and approved chat counts (without exposing secrets)',
    schema: {},
    parameters: [],
    handler: getTelegramStatusTool,
  },
  {
    name: 'send_telegram_notification',
    category: 'telegram',
    description: 'Send a plain-text notification to approved Telegram chat(s)',
    schema: {
      message: z.string().min(1).max(1000),
      chatId: z.string().optional(),
    },
    parameters: ['message', 'chatId?'],
    handler: sendTelegramNotificationTool,
  },
  {
    name: 'chat_command',
    category: 'agents',
    description: 'Execute a natural-language or slash command across devices, groups, rooms, routines, strips, and media sync',
    schema: {
      message: z.string().min(1),
    },
    parameters: ['message'],
    handler: chatCommandTool,
  },
]

const TOOL_MAP = new Map(TOOL_SPECS.map((t) => [t.name, t]))

export const MCP_TOOL_DEFS = TOOL_SPECS.map((t) => ({
  name: t.name,
  category: t.category,
  description: t.description,
  parameters: t.parameters,
}))

export async function invokeMcpTool(name, args = {}) {
  const spec = TOOL_MAP.get(name)
  if (!spec) {
    return errorText(`Unknown MCP tool "${name}".`)
  }
  const parsed = z.object(spec.schema).safeParse(args ?? {})
  if (!parsed.success) {
    return errorText(`Invalid arguments for ${name}: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`)
  }
  return spec.handler(parsed.data)
}

export function createMcpServer() {
  const server = new McpServer({
    name: 'WLEDashboard-MCP',
    version: MCP_VERSION,
  })
  for (const spec of TOOL_SPECS) {
    server.tool(spec.name, spec.description, spec.schema, spec.handler)
  }
  return server
}

export const mcpServer = createMcpServer()
