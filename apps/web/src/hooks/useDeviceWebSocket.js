import { useEffect, useRef } from 'react'
import { useDeviceStore } from '../stores/deviceStore.js'
import { useUIStore } from '../stores/uiStore.js'
import { useStripStore } from '../stores/stripStore.js'
import { useStudioStore } from '../stores/studioStore.js'

function getWebSocketUrl() {
  if (typeof window === 'undefined') return ''
  if (import.meta.env?.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/ws`
}

/**
 * Maintains a persistent WebSocket connection to the API.
 * Receives live state_update, strip_update, timeline_update, spotify_update,
 * and weather_update messages and patches the relevant stores.
 * Reconnects automatically with exponential backoff.
 */
export function useDeviceWebSocket() {
  const patchLiveStatesBatch = useDeviceStore(s => s.patchLiveStatesBatch)
  const wsRef = useRef(null)
  const retryRef = useRef(null)
  const retryDelay = useRef(1000)

  useEffect(() => {
    let unmounted = false
    const pendingStates = new Map()
    let flushRafId = null
    let flushTimerId = null

    function flushPendingStates() {
      flushRafId = null
      flushTimerId = null
      if (unmounted || pendingStates.size === 0) return
      const batch = new Map(pendingStates)
      pendingStates.clear()
      patchLiveStatesBatch(batch)
    }

    function queueStateUpdate(deviceId, state) {
      pendingStates.set(deviceId, state)
      if (flushRafId !== null || flushTimerId !== null) return
      const canRaf = typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || !document.hidden)
      if (canRaf) {
        flushRafId = requestAnimationFrame(flushPendingStates)
      } else {
        flushTimerId = setTimeout(flushPendingStates, 50)
      }
    }

    function scheduleRetry() {
      if (unmounted) return
      clearTimeout(retryRef.current)
      retryRef.current = setTimeout(() => {
        retryDelay.current = Math.min(retryDelay.current * 2, 30000)
        connect()
      }, retryDelay.current)
    }

    function connect() {
      if (unmounted) return
      if (wsRef.current?.readyState === WebSocket.OPEN || wsRef.current?.readyState === WebSocket.CONNECTING) return

      try {
        const url = getWebSocketUrl()
        if (!url) return

        const ws = new WebSocket(url)
        wsRef.current = ws

        ws.onopen = () => {
          if (unmounted) {
            ws.close()
            return
          }
          retryDelay.current = 1000
          console.log('[ws] Connected to API')
        }

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data)
            if (msg.type === 'state_update') {
              queueStateUpdate(msg.deviceId, msg.state)
            } else if (msg.type === 'media_update' || msg.type === 'spotify_update') {
              useUIStore.getState().setMediaState(msg.state)
            } else if (msg.type === 'weather_update') {
              useUIStore.getState().setWeatherState(msg.state)
            } else if (msg.type === 'strip_update') {
              useStripStore.getState().applyStripUpdate(msg)
            } else if (msg.type === 'timeline_update') {
              useStudioStore.getState().setTimelineStatus(msg.status ?? msg)
            }
          } catch {}
        }

        ws.onclose = () => {
          wsRef.current = null
          scheduleRetry()
        }

        ws.onerror = () => {
          try { ws.close() } catch {}
        }
      } catch (err) {
        console.warn('[ws] Failed to initiate WebSocket connection:', err)
        wsRef.current = null
        scheduleRetry()
      }
    }

    connect()

    return () => {
      unmounted = true
      clearTimeout(retryRef.current)
      if (flushRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(flushRafId)
      }
      if (flushTimerId !== null) {
        clearTimeout(flushTimerId)
      }
      pendingStates.clear()
      if (wsRef.current) {
        try {
          wsRef.current.close()
        } catch {}
        wsRef.current = null
      }
    }
  }, [patchLiveStatesBatch])
}
