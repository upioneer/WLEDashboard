import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCommandCatalog, NAV_PAGES } from './commandPalette.js'
import { GUIDES, GUIDE_CATEGORIES } from '../views/Guides/guidesData.js'

const sampleDevices = [
  { id: 'dev-1', name: 'Studio Desk Halo', ip_address: '192.168.1.182', is_online: 1, liveState: { on: true, bri: 190 } },
  { id: 'dev-2', name: 'Garden Pathway', ip_address: '192.168.1.185', is_online: 0, liveState: { on: false, bri: 0 } },
]

const sampleStrips = [
  { id: 'strip-1', name: 'Living Room Perimeter Run', total_leds: 360, playing: true },
]

const sampleTimelines = [
  { id: 'tl-1', name: 'Sunset Horizon Sequence', duration_ms: 8000 },
]

test('buildCommandCatalog ranks hardware actions and devices strictly above Guides & Docs', () => {
  const groups = buildCommandCatalog({
    query: 'strip',
    includeKb: true,
    devices: sampleDevices,
    deviceRoomMap: { 'dev-1': 'Creative Studio' },
    strips: sampleStrips,
    timelines: sampleTimelines,
    guides: GUIDES,
    guideCategories: GUIDE_CATEGORIES,
  })

  const labels = groups.map((g) => g.label)
  assert.ok(labels.includes('Quick Actions'))
  assert.ok(labels.includes('Pages'))
  assert.ok(labels.includes('Guides & Docs (Knowledgebase)'))
  assert.ok(labels.indexOf('Quick Actions') < labels.indexOf('Guides & Docs (Knowledgebase)'))
  assert.ok(labels.indexOf('Pages') < labels.indexOf('Guides & Docs (Knowledgebase)'))
})

test('exclude KB omits guide results for normal queries while ? prefix forces Knowledgebase search', () => {
  const withoutKb = buildCommandCatalog({
    query: 'strip',
    includeKb: false,
    devices: sampleDevices,
    strips: sampleStrips,
    guides: GUIDES,
    guideCategories: GUIDE_CATEGORIES,
  })

  assert.equal(withoutKb.some((g) => g.items.some((i) => i.isDocs)), false)

  const forcedDocs = buildCommandCatalog({
    query: '?strip',
    includeKb: false,
    devices: sampleDevices,
    strips: sampleStrips,
    guides: GUIDES,
    guideCategories: GUIDE_CATEGORIES,
  })

  assert.equal(forcedDocs.length, 1)
  assert.equal(forcedDocs[0].label, 'Knowledgebase Results (? Filter Active)')
  assert.ok(forcedDocs[0].items.every((item) => item.isDocs && item.badge === 'DOCS'))
  assert.ok(forcedDocs[0].items.some((item) => item.guideId === 'virtual-strips'))
})

test('Advanced page route only appears when advancedMode is enabled', () => {
  const hidden = buildCommandCatalog({
    query: 'advanced',
    includeKb: false,
    guides: GUIDES,
    advancedMode: false,
  })
  const pageIdsHidden = hidden.flatMap((g) => g.items).filter((i) => i.kind === 'navigate').map((i) => i.path)
  assert.equal(pageIdsHidden.includes('/advanced'), false)

  const visible = buildCommandCatalog({
    query: 'advanced',
    includeKb: false,
    guides: GUIDES,
    advancedMode: true,
  })
  const pageIdsVisible = visible.flatMap((g) => g.items).filter((i) => i.kind === 'navigate').map((i) => i.path)
  assert.equal(pageIdsVisible.includes('/advanced'), true)
  assert.ok(NAV_PAGES.some((p) => p.path === '/guides'))
})

test('Knowledgebase search indexes multi-platform Media Sync, Telegram, and MCP/ACP guides', () => {
  const queries = [
    { q: '?apple music', expectedId: 'multi-platform-media-sync' },
    { q: '?telegram', expectedId: 'telegram-mobile-chat' },
    { q: '?acp', expectedId: 'mcp-acp-agent-integrations' },
  ]
  for (const { q, expectedId } of queries) {
    const groups = buildCommandCatalog({
      query: q,
      includeKb: true,
      guides: GUIDES,
      guideCategories: GUIDE_CATEGORIES,
    })
    assert.ok(
      groups.some((g) => g.items.some((item) => item.guideId === expectedId)),
      `Query "${q}" should match guide "${expectedId}"`,
    )
  }
})
