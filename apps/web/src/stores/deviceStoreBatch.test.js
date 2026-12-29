import test from 'node:test'
import assert from 'node:assert/strict'
import { useDeviceStore } from './deviceStore.js'

test('patchLiveStatesBatch updates only affected devices and preserves object references', () => {
  const devA = { id: 'a', name: 'A', firmware_ver: '0.14.0', led_count: 30, liveState: { on: false, bri: 0 } }
  const devB = { id: 'b', name: 'B', firmware_ver: '0.14.0', led_count: 60, liveState: { on: true, bri: 120 } }
  const devC = { id: 'c', name: 'C', firmware_ver: '0.14.0', led_count: 90, liveState: { on: true, bri: 200 } }

  useDeviceStore.setState({ devices: [devA, devB, devC] })

  useDeviceStore.getState().patchLiveStatesBatch(new Map([
    ['b', { on: true, bri: 255, info: { ver: '0.15.0', leds: { count: 64 } } }],
  ]))

  const next = useDeviceStore.getState().devices
  assert.equal(next[0], devA, 'Unaffected device A must retain exact object reference')
  assert.equal(next[2], devC, 'Unaffected device C must retain exact object reference')
  assert.notEqual(next[1], devB, 'Updated device B must be replaced with a new object')
  assert.equal(next[1].liveState.bri, 255)
  assert.equal(next[1].firmware_ver, '0.15.0')
  assert.equal(next[1].led_count, 64)

  // Unknown IDs must be a complete no-op keeping the exact same devices array reference
  const arrBefore = useDeviceStore.getState().devices
  useDeviceStore.getState().patchLiveStatesBatch(new Map([['missing', { on: true }]]))
  assert.equal(useDeviceStore.getState().devices, arrBefore)
})
