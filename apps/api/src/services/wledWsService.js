import WebSocket from 'ws'

// deviceId -> { ws, timer, pingTimer, attempts, device, onStateUpdate }
const deviceEntries = new Map()

const RECONNECT_BASE_MS = 1000
const RECONNECT_MAX_MS = 30000
const PING_INTERVAL_MS = 30000

/**
 * Connects or maintains a direct WebSocket connection to a WLED controller.
 * WLED 0.14+ exposes a WebSocket endpoint at ws://<ip>/ws
 */
export function connectWledWebSocket(device, onStateUpdate) {
  if (!device || !device.ip_address) return

  let entry = deviceEntries.get(device.id)
  if (entry?.ws && entry.ws.readyState === WebSocket.OPEN) {
    return
  }
  if (entry?.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
  if (entry?.pingTimer) {
    clearInterval(entry.pingTimer)
    entry.pingTimer = null
  }
  if (entry?.ws) {
    const oldWs = entry.ws
    entry.ws = null
    try { oldWs.close() } catch {}
  }
  if (!entry) {
    entry = { ws: null, timer: null, pingTimer: null, attempts: 0, device, onStateUpdate }
    deviceEntries.set(device.id, entry)
  } else {
    entry.device = device
    entry.onStateUpdate = onStateUpdate
  }
  openSocket(device.id, entry)
}

function clearPingTimer(entry) {
  if (entry?.pingTimer) {
    clearInterval(entry.pingTimer)
    entry.pingTimer = null
  }
}

function openSocket(deviceId, entry) {
  const wsUrl = `ws://${entry.device.ip_address}/ws`
  let ws
  try {
    ws = new WebSocket(wsUrl, { handshakeTimeout: 3000 })
  } catch {
    scheduleReconnect(deviceId, entry)
    return
  }
  entry.ws = ws
  let isAlive = true

  ws.on('open', () => {
    if (entry.ws !== ws) return
    entry.attempts = 0
    isAlive = true
    clearPingTimer(entry)
    entry.pingTimer = setInterval(() => {
      if (entry.ws !== ws || ws.readyState !== WebSocket.OPEN) {
        clearPingTimer(entry)
        return
      }
      if (!isAlive) {
        clearPingTimer(entry)
        try { ws.terminate() } catch {}
        return
      }
      isAlive = false
      try { ws.ping() } catch {}
    }, PING_INTERVAL_MS)
    entry.pingTimer.unref?.()
    console.log(`[wled-ws] Connected directly to WLED device "${entry.device.name}" (${entry.device.ip_address})`)
  })

  ws.on('pong', () => {
    isAlive = true
  })

  ws.on('message', (data) => {
    if (entry.ws !== ws) return
    isAlive = true
    try {
      const payload = JSON.parse(data.toString())
      if (payload.state && entry.onStateUpdate) {
        entry.onStateUpdate(deviceId, payload.state)
      }
    } catch {}
  })

  ws.on('error', () => {
    // Quiet fail fallback to HTTP polling
  })

  ws.on('close', () => {
    if (entry.ws !== ws) return // Ignore stale replaced socket closing asynchronously
    clearPingTimer(entry)
    entry.ws = null
    scheduleReconnect(deviceId, entry)
  })
}

function scheduleReconnect(deviceId, entry) {
  if (!deviceEntries.has(deviceId)) return // intentionally disconnected
  if (entry.timer) return
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** entry.attempts, RECONNECT_MAX_MS)
  entry.attempts += 1
  entry.timer = setTimeout(() => {
    entry.timer = null
    if (!deviceEntries.has(deviceId)) return
    openSocket(deviceId, entry)
  }, delay)
  if (entry.timer.unref) entry.timer.unref()
}

/**
 * Send real-time state command over active WebSocket if available.
 */
export function sendWledWebSocketCommand(deviceId, statePayload) {
  const ws = deviceEntries.get(deviceId)?.ws
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(statePayload))
      return true
    } catch {}
  }
  return false
}

/**
 * Disconnect a device WebSocket connection and stop reconnecting.
 */
export function disconnectWledWebSocket(deviceId) {
  const entry = deviceEntries.get(deviceId)
  if (!entry) return
  deviceEntries.delete(deviceId)
  clearPingTimer(entry)
  if (entry.timer) clearTimeout(entry.timer)
  if (entry.ws) {
    const ws = entry.ws
    entry.ws = null
    try { ws.close() } catch {}
  }
}

/**
 * Disconnect all active WLED WebSocket connections.
 */
export function disconnectAllWledWebSockets() {
  for (const deviceId of [...deviceEntries.keys()]) {
    disconnectWledWebSocket(deviceId)
  }
}

/** Diagnostic snapshot for tests and status endpoints. */
export function getWledWsStatus(deviceId) {
  const entry = deviceEntries.get(deviceId)
  if (!entry) return { connected: false, pendingReconnect: false, attempts: 0 }
  return {
    connected: !!entry.ws && entry.ws.readyState === WebSocket.OPEN,
    pendingReconnect: !!entry.timer,
    attempts: entry.attempts,
  }
}
