import { z } from 'zod'
import {
  listAcpAgents,
  getAcpAgent,
  createAcpRun,
  getAcpRun,
  cancelAcpRun,
  getAcpSession,
  subscribeAcpRunEvents,
} from '../services/acpService.js'
import { isAgentAuthRequired, verifyApiTokenRequest } from '../services/apiAuthService.js'

const InputPartSchema = z.union([
  z.string(),
  z.object({
    role: z.string().optional(),
    content_type: z.string().optional(),
    content: z.unknown(),
  }),
])

const CreateRunSchema = z.object({
  agent_name: z.string().min(1),
  session_id: z.string().optional(),
  mode: z.enum(['sync', 'async', 'stream']).optional().default('sync'),
  input: z.array(InputPartSchema).min(1),
})

function requireAgentAuth(req, reply) {
  if (isAgentAuthRequired() && !verifyApiTokenRequest(req)) {
    reply.code(401).send({ error: 'API token required for ACP run endpoints. Provide Authorization: Bearer <token> or X-API-Key.' })
    return false
  }
  return true
}

function serializeRun(run) {
  return {
    run_id: run.run_id,
    agent_name: run.agent_name,
    session_id: run.session_id,
    mode: run.mode,
    status: run.status,
    output: run.output,
    error: run.error,
    created_at: run.created_at,
    updated_at: run.updated_at,
  }
}

export async function acpRoutes(fastify) {
  fastify.get('/acp/ping', async () => {
    return { status: 'ok', protocol: 'acp', server: 'WLEDashboard' }
  })

  fastify.get('/acp/agents', async () => {
    return { agents: listAcpAgents() }
  })

  fastify.get('/acp/agents/:name', async (req, reply) => {
    const agent = getAcpAgent(req.params.name)
    if (!agent) {
      return reply.code(404).send({ error: `ACP agent "${req.params.name}" not found.` })
    }
    return agent
  })

  fastify.post('/acp/runs', async (req, reply) => {
    if (!requireAgentAuth(req, reply)) return
    const parsed = CreateRunSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() })
    }
    const agent = getAcpAgent(parsed.data.agent_name)
    if (!agent) {
      return reply.code(404).send({ error: `Unknown ACP agent "${parsed.data.agent_name}".` })
    }
    const run = await createAcpRun(parsed.data)
    if (parsed.data.mode === 'async') {
      return reply.code(202).send(serializeRun(run))
    }
    return serializeRun(run)
  })

  fastify.get('/acp/runs/:runId', async (req, reply) => {
    if (!requireAgentAuth(req, reply)) return
    const run = getAcpRun(req.params.runId)
    if (!run) {
      return reply.code(404).send({ error: 'Run not found' })
    }
    return serializeRun(run)
  })

  fastify.post('/acp/runs/:runId/cancel', async (req, reply) => {
    if (!requireAgentAuth(req, reply)) return
    const run = cancelAcpRun(req.params.runId)
    if (!run) {
      return reply.code(404).send({ error: 'Run not found' })
    }
    return serializeRun(run)
  })

  fastify.get('/acp/runs/:runId/events', async (req, reply) => {
    if (!requireAgentAuth(req, reply)) return
    const run = getAcpRun(req.params.runId)
    if (!run) {
      return reply.code(404).send({ error: 'Run not found' })
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })

    const sendEvent = (evt) => {
      reply.raw.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)
    }

    for (const evt of run.events) {
      sendEvent(evt)
    }

    const isTerminal = ['completed', 'failed', 'cancelled'].includes(run.status)
    if (isTerminal) {
      reply.raw.end()
      reply.hijack()
      return
    }

    const unsubscribe = subscribeAcpRunEvents(run.run_id, (evt) => {
      sendEvent(evt)
      if (['run.completed', 'run.failed', 'run.cancelled'].includes(evt.type)) {
        unsubscribe()
        reply.raw.end()
      }
    })

    reply.raw.on('close', () => {
      unsubscribe()
    })

    reply.hijack()
  })

  fastify.get('/acp/sessions/:sessionId', async (req, reply) => {
    if (!requireAgentAuth(req, reply)) return
    const session = getAcpSession(req.params.sessionId)
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' })
    }
    return session
  })
}
