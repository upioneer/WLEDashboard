import dgram from 'dgram'

const udpSocket = dgram.createSocket('udp4')
udpSocket.on('error', () => {
  // Quiet UDP socket error guard so relay errors do not crash the process
})
udpSocket.unref() // Fire-and-forget relay must not keep the process alive
const DDP_PORT = 4048 // Direct Display Protocol UDP port

/**
 * Send DDP (Direct Display Protocol) RGB frame packet to WLED controller.
 * DDP Header format (10 bytes):
 * Flags (1 byte) | Sequence (1 byte) | Data Type (1 byte) | ID (1 byte) | Offset (4 bytes) | Length (2 bytes)
 *
 * Shared by the audio visualizer relay, the matrix marquee relay, and the
 * virtual strip player. Pixel order is the caller's responsibility (linear
 * or serpentine). Frames larger than one MTU split into offset chunks with
 * PUSH set on the final packet only.
 */
export const DDP_HEADER_BYTES = 10
export const DDP_LEDS_PER_PACKET = 480 // 1440 payload bytes, safely under 1472 MTU

function writeDdpHeader(buf, byteOffset, payloadLen, isLast) {
  buf[0] = isLast ? 0x41 : 0x01 // Flags: VER=1, PUSH on final packet only
  buf[1] = 0x00 // Sequence number
  buf[2] = 0x01 // Data Type: RGB 8-bit
  buf[3] = 0x01 // ID
  buf[4] = (byteOffset >>> 24) & 0xff
  buf[5] = (byteOffset >>> 16) & 0xff
  buf[6] = (byteOffset >>> 8) & 0xff
  buf[7] = byteOffset & 0xff
  buf[8] = (payloadLen >> 8) & 0xff
  buf[9] = payloadLen & 0xff
}

function quietSendError() {
  // Quiet UDP packet drop guard
}

/**
 * Zero-allocation-friendly DDP sender accepting a pre-packed RGB Uint8Array.
 * When a caller supplies a reusable `packetBuf` large enough for a packet,
 * the header and payload are written directly into it without Buffer.concat.
 */
export function sendDdpRgbBuffer(targetIp, rgbBytes, ledCount, { ledOffset = 0, packetBuf = null } = {}) {
  if (!targetIp || !rgbBytes || ledCount <= 0) return

  const totalBytes = Math.min(rgbBytes.length, ledCount * 3)
  const effectiveLeds = Math.floor(totalBytes / 3)
  if (effectiveLeds <= 0) return

  const chunks = Math.max(1, Math.ceil(effectiveLeds / DDP_LEDS_PER_PACKET))
  for (let c = 0; c < chunks; c++) {
    const startLed = c * DDP_LEDS_PER_PACKET
    const chunkStart = startLed * 3
    const chunkEnd = Math.min(effectiveLeds * 3, (startLed + DDP_LEDS_PER_PACKET) * 3)
    const payloadLen = chunkEnd - chunkStart
    const packetLen = DDP_HEADER_BYTES + payloadLen
    const byteOffset = (ledOffset + startLed) * 3
    const isLast = c === chunks - 1

    // Reuse caller-provided packetBuf for single-packet frames (avoids overwrite while multi-chunk sends are queued)
    const canReuse = chunks === 1 && packetBuf && packetBuf.length >= packetLen
    const buf = canReuse ? packetBuf : Buffer.allocUnsafe(packetLen)
    writeDdpHeader(buf, byteOffset, payloadLen, isLast)
    buf.set(rgbBytes.subarray(chunkStart, chunkEnd), DDP_HEADER_BYTES)

    udpSocket.send(buf, 0, packetLen, DDP_PORT, targetIp, quietSendError)
  }
}

export function sendDdpRgbFrame(targetIp, rgbPixels = [], { ledOffset = 0 } = {}) {
  if (!targetIp || !Array.isArray(rgbPixels) || rgbPixels.length === 0) return

  const pixelData = new Uint8Array(rgbPixels.length * 3)
  for (let i = 0; i < rgbPixels.length; i++) {
    const px = rgbPixels[i]
    if (px) {
      pixelData[i * 3]     = px[0]
      pixelData[i * 3 + 1] = px[1]
      pixelData[i * 3 + 2] = px[2]
    }
  }

  sendDdpRgbBuffer(targetIp, pixelData, rgbPixels.length, { ledOffset })
}
