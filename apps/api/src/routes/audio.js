import { z } from 'zod'
import { sendDdpRgbFrame } from '../services/ddpService.js'
import { isBlockedMetadataOrUnspecified, isPrivateOrLocalHost } from '../services/urlSecurityService.js'
import { listDevices } from '../services/deviceService.js'

const StreamDdpSchema = z.object({
  target_ip: z.string().ip({ version: 'v4' }),
  pixels: z.array(z.array(z.number().min(0).max(255)).length(3)).max(4096),
})

function isAllowedDdpTarget(ip) {
  if (isBlockedMetadataOrUnspecified(ip)) return false
  if (isPrivateOrLocalHost(ip)) return true
  try {
    return listDevices().some((d) => d.ip_address === ip)
  } catch {
    return false
  }
}

export async function audioRoutes(fastify) {
  // POST /api/audio/stream-ddp
  fastify.post('/audio/stream-ddp', async (req, reply) => {
    const parsed = StreamDdpSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() })

    if (!isAllowedDdpTarget(parsed.data.target_ip)) {
      return reply.code(400).send({ error: 'DDP target IP must be a local/private address or a registered device' })
    }

    sendDdpRgbFrame(parsed.data.target_ip, parsed.data.pixels)
    return reply.code(200).send({ status: 'sent' })
  })
}
