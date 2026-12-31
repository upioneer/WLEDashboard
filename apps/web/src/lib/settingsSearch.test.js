import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SECTIONS, filterSettingsSections } from './settingsSearch.js'

test('empty query matches all 17 Settings sections', () => {
  const res = filterSettingsSections('')
  assert.equal(res.totalMatched, SETTINGS_SECTIONS.length)
  assert.equal(res.totalMatched, 17)
  assert.equal(res.suggestedMediaTab, null)
})

test('multi-word search narrows accurately and suggests matching Media Sync tabs', () => {
  const ma = filterSettingsSections('music assistant')
  assert.ok(ma.matchedIds.has('media'))
  assert.equal(ma.suggestedMediaTab, 'musicassistant')

  const crate = filterSettingsSections('crate bpm')
  assert.ok(crate.matchedIds.has('media'))
  assert.equal(crate.suggestedMediaTab, 'analyzer')

  const wp = filterSettingsSections('wallpaper tile')
  assert.deepEqual([...wp.matchedIds], ['background'])

  const backup = filterSettingsSections('backup restore')
  assert.deepEqual([...backup.matchedIds], ['backup'])

  const tg = filterSettingsSections('telegram')
  assert.deepEqual([...tg.matchedIds], ['telegram'])

  const mqtt = filterSettingsSections('mqtt')
  assert.ok(mqtt.matchedIds.has('mqtt'))
})

test('non-matching query returns empty set', () => {
  const none = filterSettingsSections('xyznonexistentterm')
  assert.equal(none.totalMatched, 0)
  assert.equal(none.matchedIds.size, 0)
  assert.equal(none.suggestedMediaTab, null)
})
