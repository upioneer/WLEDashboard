import { v4 as uuidv4 } from 'uuid'
import { readFileSync } from 'node:fs'
import { invokeMcpTool } from './mcpService.js'
import { executeAgentCommand } from './agentCommandService.js'

let APP_VERSION = '1.0.0'
try {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  APP_VERSION = pkg.version || APP_VERSION
} catch (_) {}

const MAX_RUNS = 100
const MAX_SESSIONS = 50

const runs = new Map()
const sessions = new Map()
const runSubscribers = new Map() // runId -> Set<fn(event)>

export const ACP_AGENTS = [
  {
    name: 'lighting-controller',
    description: 'Controls WLED devices, lighting groups, 3D spatial rooms, presets, palettes, effects, automation routines, and virtual strips via natural language or structured tool calls.',
    version: APP_VERSION,
    capabilities: [
      'device_control',
      'group_control',
      'room_control',
      'presets_palettes_effects',
      'routines',
      'virtual_strips',
      'natural_language_commands',
    ],
    input_content_types: ['text/plain', 'application/json'],
    output_content_types: ['text/plain', 'application/json'],
    allowed_tools: [
      'get_devices',
      'set_state',
      'set_all_devices_power',
      'set_device_effect',
      'apply_palette',
      'apply_preset',
      'get_groups',
      'control_group',
      'get_rooms',
      'control_room',
      'get_routines',
      'execute_routine',
      'get_virtual_strips',
      'control_virtual_strip',
      'chat_command',
    ],
    input_schema: {
      text: 'Natural language lighting instruction (e.g. "Set Living Room to 50% warm white")',
      json: '{ "tool": "<allowed_tool_name>", "arguments": { ... } }',
    },
  },
  {
    name: 'media-sync-agent',
    description: 'Manages Multi-Platform Media Sync across Spotify, Home Assistant media_player, Last.fm, ListenBrainz, and Webhook sources while enforcing HTTPS-only and HTTP whitelist policy.',
    version: APP_VERSION,
    capabilities: [
      'media_sync_status',
      'webhook_now_playing',
      'media_target_subscription',
      'https_security_policy',
    ],
    input_content_types: ['text/plain', 'application/json'],
    output_content_types: ['text/plain', 'application/json'],
    allowed_tools: [
      'get_media_status',
      'push_media_now_playing',
      'set_media_sync_target',
      'get_devices',
      'get_groups',
      'chat_command',
    ],
    input_schema: {
      text: 'Natural language media query (e.g. "what is playing", "enable media sync on Desk Halo")',
      json: '{ "tool": "<allowed_tool_name>", "arguments": { ... } }',
    },
  },
  {
    name: 'fleet-diagnostics',
    description: 'Reports fleet connectivity, online/offline device counts, weather sync status, and Telegram mobile chat status, and dispatches Telegram notifications.',
    version: APP_VERSION,
    capabilities: [
      'fleet_status',
      'weather_sync',
      'telegram_notifications',
      'read_only_inventory',
    ],
    input_content_types: ['text/plain', 'application/json'],
    output_content_types: ['text/plain', 'application/json'],
    allowed_tools: [
      'get_devices',
      'get_groups',
      'get_rooms',
      'get_routines',
      'get_virtual_strips',
      'get_media_status',
      'get_weather_status',
      'trigger_weather_sync',
      'get_telegram_status',
      'send_telegram_notification',
    ],
    input_schema: {
      text: 'Status query (e.g. "/status", "list devices", "weather")',
      json: '{ "tool": "<allowed_tool_name>", "arguments": { ... } }',
    },
  },
]

const AGENT_MAP = new Map(ACP_AGENTS.map((a) => [a.name, a]))

export function listAcpAgents() {
  return ACP_AGENTS
}

export function getAcpAgent(name) {
  return AGENT_MAP.get(name) || null
}

function storeRunBounded(run) {
  if (!runs.has(run.run_id) && runs.size >= MAX_RUNS) {
    const oldest = runs.keys().next().value
    if (oldest !== undefined) runs.delete(oldest)
  }
  runs.set(run.run_id, run)
}

function storeSessionBounded(sessionId, runId, agentName) {
  if (!sessionId) return null
  if (!sessions.has(sessionId) && sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest !== undefined) sessions.delete(oldest)
  }
  const existing = sessions.get(sessionId) || {
    session_id: sessionId,
    created_at: new Date().toISOString(),
    run_ids: [],
    history: [],
  }
  if (!existing.run_ids.includes(runId)) {
    existing.run_ids.push(runId)
  }
  existing.last_agent = agentName
  existing.updated_at = new Date().toISOString()
  sessions.set(sessionId, existing)
  return existing
}

function emitRunEvent(run, type, data) {
  const evt = {
    type,
    timestamp: new Date().toISOString(),
    run_id: run.run_id,
    data,
  }
  run.events.push(evt)
  const subs = runSubscribers.get(run.run_id)
  if (subs) {
    for (const fn of subs) {
      try { fn(evt) } catch {}
    }
  }
}

export function subscribeAcpRunEvents(runId, fn) {
  if (!runSubscribers.has(runId)) {
    runSubscribers.set(runId, new Set())
  }
  runSubscribers.get(runId).add(fn)
  return () => {
    const set = runSubscribers.get(runId)
    if (!set) return
    set.delete(fn)
    if (set.size === 0) runSubscribers.delete(runId)
  }
}

function parseJsonToolInstruction(part) {
  let obj = part?.content
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj)
    } catch {
      return null
    }
  }
  if (obj && typeof obj === 'object' && typeof obj.tool === 'string') {
    return { tool: obj.tool, arguments: obj.arguments || obj.args || {} }
  }
  return null
}

function isReadOnlyTextQuery(text) {
  const cleaned = String(text || '').trim().toLowerCase()
  if (!cleaned) return false
  if (/^\/(status|devices|groups|rooms|strips|routines|media|weather|help)(?:@[a-z0-9_]+)?\s*$/i.test(cleaned)) {
    return true
  }
  const readOnlyPhrases = [
    'status', 'fleet status', 'list devices', 'devices', 'list groups', 'groups',
    'list rooms', 'rooms', 'list strips', 'strips', 'list routines', 'routines',
    'weather', 'media', 'now playing', 'what is playing', 'help',
  ]
  return readOnlyPhrases.includes(cleaned)
}

async function executeRunWork(run, agent, input) {
  if (run.status === 'cancelling' || run.status === 'cancelled') {
    run.status = 'cancelled'
    run.updated_at = new Date().toISOString()
    emitRunEvent(run, 'run.cancelled', { status: 'cancelled' })
    return run
  }

  run.status = 'in-progress'
  run.updated_at = new Date().toISOString()
  emitRunEvent(run, 'run.in-progress', { agent_name: agent.name })

  const outputs = []
  try {
    for (const part of input) {
      if (run.status === 'cancelling') {
        run.status = 'cancelled'
        emitRunEvent(run, 'run.cancelled', { status: 'cancelled' })
        return run
      }

      const contentType = part.content_type || (typeof part.content === 'object' ? 'application/json' : 'text/plain')
      const toolCall = contentType === 'application/json' ? parseJsonToolInstruction(part) : null

      if (toolCall) {
        if (!agent.allowed_tools.includes(toolCall.tool)) {
          const deniedMsg = {
            role: 'agent',
            content_type: 'application/json',
            content: JSON.stringify({ error: `Tool "${toolCall.tool}" is not permitted for agent "${agent.name}".` }),
          }
          outputs.push(deniedMsg)
          emitRunEvent(run, 'message.completed', deniedMsg)
          throw new Error(`Tool "${toolCall.tool}" is not permitted for agent "${agent.name}".`)
        }
        const toolResult = await invokeMcpTool(toolCall.tool, toolCall.arguments)
        const textOut = toolResult?.content?.[0]?.text ?? ''
        let formatted = textOut
        try {
          JSON.parse(textOut)
        } catch {
          formatted = JSON.stringify({ ok: !toolResult?.isError, message: textOut })
        }
        const outPart = {
          role: 'agent',
          content_type: 'application/json',
          content: formatted,
        }
        outputs.push(outPart)
        emitRunEvent(run, 'message.completed', outPart)
        if (toolResult?.isError) {
          throw new Error(textOut)
        }
      } else {
        const textStr = typeof part.content === 'string' ? part.content : JSON.stringify(part.content ?? '')
        if (!agent.allowed_tools.includes('chat_command') && !isReadOnlyTextQuery(textStr)) {
          const deniedMsg = {
            role: 'agent',
            content_type: 'text/plain',
            content: `Agent "${agent.name}" is read-only and cannot execute lighting mutation commands.`,
          }
          outputs.push(deniedMsg)
          emitRunEvent(run, 'message.completed', deniedMsg)
          throw new Error(deniedMsg.content)
        }
        const res = await executeAgentCommand(textStr)
        const outPart = {
          role: 'agent',
          content_type: 'text/plain',
          content: res.message,
        }
        outputs.push(outPart)
        emitRunEvent(run, 'message.completed', outPart)
        if (!res.ok) {
          throw new Error(res.message)
        }
      }
    }

    run.output = outputs
    run.status = 'completed'
    run.updated_at = new Date().toISOString()
    emitRunEvent(run, 'run.completed', { status: 'completed', output: outputs })

    if (run.session_id && sessions.has(run.session_id)) {
      sessions.get(run.session_id).history.push({
        run_id: run.run_id,
        agent_name: agent.name,
        input,
        output: outputs,
        status: run.status,
      })
    }
    return run
  } catch (err) {
    run.output = outputs
    run.error = err.message
    if (run.status !== 'cancelled') {
      run.status = 'failed'
      run.updated_at = new Date().toISOString()
      emitRunEvent(run, 'run.failed', { status: 'failed', error: err.message })
    }
    if (run.session_id && sessions.has(run.session_id)) {
      sessions.get(run.session_id).history.push({
        run_id: run.run_id,
        agent_name: agent.name,
        input,
        output: outputs,
        error: err.message,
        status: run.status,
      })
    }
    return run
  }
}

export async function createAcpRun({ agent_name, session_id = null, mode = 'sync', input = [] }) {
  const agent = getAcpAgent(agent_name)
  if (!agent) {
    throw new Error(`Unknown ACP agent "${agent_name}".`)
  }

  const normalizedInput = (Array.isArray(input) ? input : []).map((p) => (
    typeof p === 'string'
      ? { role: 'user', content_type: 'text/plain', content: p }
      : { role: p.role || 'user', content_type: p.content_type || 'text/plain', content: p.content }
  ))

  const resolvedSessionId = session_id || uuidv4()
  const now = new Date().toISOString()
  const run = {
    run_id: uuidv4(),
    agent_name: agent.name,
    session_id: resolvedSessionId,
    mode,
    status: 'created',
    input: normalizedInput,
    output: [],
    error: null,
    events: [],
    created_at: now,
    updated_at: now,
  }

  storeRunBounded(run)
  storeSessionBounded(resolvedSessionId, run.run_id, agent.name)
  emitRunEvent(run, 'run.created', { agent_name: agent.name, mode })

  if (mode === 'async') {
    const timer = setTimeout(() => {
      executeRunWork(run, agent, normalizedInput).catch(() => {})
    }, 0)
    timer.unref?.()
    return run
  }

  await executeRunWork(run, agent, normalizedInput)
  return run
}

export function getAcpRun(runId) {
  return runs.get(runId) || null
}

export function cancelAcpRun(runId) {
  const run = runs.get(runId)
  if (!run) return null
  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    return run
  }
  run.status = run.status === 'created' ? 'cancelled' : 'cancelling'
  run.updated_at = new Date().toISOString()
  emitRunEvent(run, run.status === 'cancelled' ? 'run.cancelled' : 'run.cancelling', { status: run.status })
  return run
}

export function getAcpSession(sessionId) {
  return sessions.get(sessionId) || null
}

export function resetAcpStateForTests() {
  runs.clear()
  sessions.clear()
  runSubscribers.clear()
}
