import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js'
import { createMcpServer, MCP_TOOL_DEFS } from '../services/mcpService.js'
import { isAgentAuthRequired, verifyApiTokenRequest } from '../services/apiAuthService.js'

const sessions = new Map()

function checkAgentAuth(req, reply) {
  if (isAgentAuthRequired() && !verifyApiTokenRequest(req)) {
    reply.code(401).send({ error: 'API token required for MCP access. Provide Authorization: Bearer <token> or X-API-Key.' })
    return false
  }
  return true
}

export async function mcpRoutes(fastify) {
  // GET /api/mcp/tools - Catalog of available MCP tools for AI clients
  fastify.get('/mcp/tools', async () => {
    return { tools: MCP_TOOL_DEFS, count: MCP_TOOL_DEFS.length }
  })

  fastify.get('/mcp/sse', async (req, reply) => {
    if (!checkAgentAuth(req, reply)) return
    console.log('[mcp] New SSE connection established')

    reply.hijack()
    const server = createMcpServer()
    const transport = new SSEServerTransport('/api/mcp/messages', reply.raw)
    await server.connect(transport)

    const sessionId = transport.sessionId
    sessions.set(sessionId, { transport, server })

    reply.raw.on('close', () => {
      console.log(`[mcp] SSE connection closed for session ${sessionId}`)
      sessions.delete(sessionId)
      try { server.close() } catch {}
    })
  })

  fastify.post('/mcp/messages', async (req, reply) => {
    if (!checkAgentAuth(req, reply)) return
    const sessionId = req.query.sessionId
    const entry = sessions.get(sessionId)

    if (!entry) {
      reply.code(404).send({ error: 'Session not found' })
      return
    }

    reply.hijack()
    await entry.transport.handlePostMessage(req.raw, reply.raw, req.body)
  })
}
