import test from 'node:test'
import assert from 'node:assert/strict'
import { createSpring, SPRING_PRESETS } from './spring.js'

test('createSpring stops scheduling requestAnimationFrame after settling', (t) => {
  const origRaf = globalThis.requestAnimationFrame
  const origCancel = globalThis.cancelAnimationFrame

  let nextId = 1
  const pending = new Map()
  let rafCalls = 0
  let cancelledCalls = 0

  globalThis.requestAnimationFrame = (cb) => {
    rafCalls += 1
    const id = nextId++
    pending.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    if (pending.delete(id)) cancelledCalls += 1
  }

  t.after(() => {
    globalThis.requestAnimationFrame = origRaf
    globalThis.cancelAnimationFrame = origCancel
  })

  const spring = createSpring(0, SPRING_PRESETS.snappy)
  const values = []
  spring.onUpdate((v) => values.push(v))

  spring.setTarget(10)
  let now = 0
  for (let i = 0; i < 300 && pending.size > 0; i++) {
    const entries = [...pending.entries()]
    pending.clear()
    now += 16
    for (const [, cb] of entries) cb(now)
  }

  assert.equal(pending.size, 0, 'Spring must not keep scheduling RAF callbacks after settling')
  assert.equal(spring.value, 10)
  assert.equal(spring.velocity, 0)
  assert.ok(rafCalls > 1 && rafCalls < 300)

  // snap() must cancel an in-flight RAF loop
  spring.setTarget(100)
  assert.equal(pending.size, 1)
  spring.snap(50)
  assert.equal(pending.size, 0)
  assert.equal(cancelledCalls, 1)
  assert.equal(spring.value, 50)
  assert.equal(spring.velocity, 0)
})
