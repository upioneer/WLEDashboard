/**
 * Global Command Palette (Ctrl+K) search catalog builder and ranking rules.
 * Controls and live hardware entities always rank before Guides & Docs.
 */

export const NAV_PAGES = [
  { id: 'nav-dashboard', label: 'Dashboard', path: '/', keywords: 'home devices grid bento' },
  { id: 'nav-spatial', label: 'Spatial View', path: '/spatial', keywords: '3d floorplan rooms anchors' },
  { id: 'nav-groups', label: 'Groups', path: '/groups', keywords: 'zones sync clusters' },
  { id: 'nav-automation', label: 'Automation', path: '/automation', keywords: 'schedules routines suncalc timers' },
  { id: 'nav-studio', label: 'Studio', path: '/studio', keywords: 'effects timelines matrix 3d objects marquee palette' },
  { id: 'nav-strips', label: 'Virtual Strips', path: '/strips', keywords: 'ddp stitch multi-controller continuous' },
  { id: 'nav-devices', label: 'Device Manager', path: '/devices', keywords: 'discovery add remove ips firmware' },
  { id: 'nav-guides', label: 'Guides & Docs', path: '/guides', keywords: 'knowledgebase documentation help setup media telegram mcp acp' },
  { id: 'nav-settings', label: 'Settings', path: '/settings', keywords: 'appearance theme preferences backup mqtt media sync spotify lastfm listenbrainz webhook homeassistant telegram bot mcp acp' },
  { id: 'nav-advanced', label: 'Advanced', path: '/advanced', keywords: 'diagnostics system api logs whitelist http security media', requiresAdvanced: true },
]

function matchesQuery(q, fields) {
  if (!q) return true
  return fields.some((field) => typeof field === 'string' && field.toLowerCase().includes(q))
}

function resolveGuideCategoryLabel(categoryId, categories = []) {
  const match = categories.find((c) => c.id === categoryId)
  return match?.label || categoryId || 'Documentation'
}

/**
 * Build ordered search groups for the Command Palette:
 *   1. Quick Actions (power all, strips, timelines, theme/palette actions)
 *   2. Devices (live power toggle targets)
 *   3. Pages (when query is non-empty)
 *   4. Guides & Docs (when includeKb is true OR query starts with '?')
 */
export function buildCommandCatalog({
  query = '',
  includeKb = true,
  devices = [],
  deviceRoomMap = {},
  strips = [],
  timelines = [],
  guides = [],
  guideCategories = [],
  advancedMode = false,
  cardColorAccents = false,
} = {}) {
  const raw = typeof query === 'string' ? query : ''
  const forceDocs = raw.startsWith('?')
  const q = (forceDocs ? raw.slice(1) : raw).trim().toLowerCase()
  const groups = []

  if (!forceDocs) {
    const onlineCount = devices.filter((d) => d.is_online === 1).length
    const actions = [
      {
        id: 'act-all-off',
        kind: 'masterPower',
        turnOn: false,
        title: 'Turn All Online Devices OFF',
        sub: `Master Power • ${onlineCount} online ${onlineCount === 1 ? 'controller' : 'controllers'}`,
        badge: 'ACTION',
      },
      {
        id: 'act-all-on',
        kind: 'masterPower',
        turnOn: true,
        title: 'Turn All Online Devices ON',
        sub: `Master Power • ${onlineCount} online ${onlineCount === 1 ? 'controller' : 'controllers'}`,
        badge: 'ACTION',
      },
      {
        id: 'act-toggle-accents',
        kind: 'toggleCardAccents',
        title: 'Toggle Card Glow & Perimeter Ring (Corporate Clean / Ambient)',
        sub: `Current: ${cardColorAccents ? 'Ambient Tinted' : 'Corporate Clean (Neutral)'}`,
        badge: 'THEME',
      },
      {
        id: 'act-reset-palette',
        kind: 'resetQuickPalette',
        title: 'Reset Card Quick Color Palette',
        sub: 'Restore the 6 quick swatches across all cards',
        badge: 'PALETTE',
      },
      ...strips.map((st) => ({
        id: `act-strip-${st.id}`,
        kind: 'toggleStrip',
        stripId: st.id,
        playing: Boolean(st.playing),
        title: `${st.playing ? 'Stop' : 'Play'} Virtual Strip: ${st.name}`,
        sub: `Virtual Strip • ${st.total_leds ?? 0} LEDs`,
        badge: 'STRIP',
      })),
      ...timelines.map((tl) => ({
        id: `act-timeline-${tl.id}`,
        kind: 'playTimeline',
        timelineId: tl.id,
        title: `Play Timeline: ${tl.name}`,
        sub: `Studio Timeline • ${tl.duration_ms ?? 0}ms`,
        badge: 'TIMELINE',
      })),
      {
        id: 'act-open-settings',
        kind: 'navigate',
        path: '/settings',
        title: 'Open Settings -> Appearance & Command Palette',
        sub: 'Toggle Card Glow, Live Canvases, or Knowledgebase indexing',
        badge: 'SETTINGS',
      },
    ].filter((a) => matchesQuery(q, [a.title, a.sub, a.badge]))

    if (actions.length > 0) {
      groups.push({ label: 'Quick Actions', items: actions })
    }

    const deviceItems = devices
      .filter((d) => matchesQuery(q, [d.name, deviceRoomMap[d.id], d.ip_address]))
      .map((d) => {
        const isOnline = d.is_online === 1
        const isOn = Boolean(d.liveState?.on)
        const room = deviceRoomMap[d.id] || 'Unassigned'
        const briPct = d.liveState?.bri != null ? Math.round((d.liveState.bri / 255) * 100) : 0
        const stateText = !isOnline ? 'Offline' : isOn ? `ON ${briPct}%` : 'Standby'
        return {
          id: `dev-${d.id}`,
          kind: 'device',
          deviceId: d.id,
          offline: !isOnline,
          title: d.name,
          sub: `${room} • ${d.ip_address} • ${stateText}`,
          badge: isOnline ? 'TOGGLE' : 'OFFLINE',
          dotColor: !isOnline ? '#f43f5e' : isOn ? '#10b981' : '#64748b',
        }
      })

    if (deviceItems.length > 0) {
      groups.push({ label: 'Devices', items: deviceItems })
    }

    if (q.length > 0) {
      const pageItems = NAV_PAGES
        .filter((p) => (!p.requiresAdvanced || advancedMode) && matchesQuery(q, [p.label, p.path, p.keywords]))
        .slice(0, 5)
        .map((p) => ({
          id: p.id,
          kind: 'navigate',
          path: p.path,
          title: `Go to ${p.label}`,
          sub: p.path,
          badge: 'VIEW',
        }))

      if (pageItems.length > 0) {
        groups.push({ label: 'Pages', items: pageItems })
      }
    }
  }

  if (includeKb || forceDocs) {
    const limit = forceDocs ? 8 : (q ? 5 : 3)
    const guideItems = guides
      .filter((g) => {
        const sectionTitles = Array.isArray(g.sections) ? g.sections.map((s) => s.title) : []
        const tags = Array.isArray(g.tags) ? g.tags : []
        const catLabel = resolveGuideCategoryLabel(g.category, guideCategories)
        return matchesQuery(q, [g.title, g.summary, g.category, catLabel, ...tags, ...sectionTitles])
      })
      .slice(0, limit)
      .map((g) => ({
        id: `doc-${g.id}`,
        kind: 'guide',
        guideId: g.id,
        title: g.title,
        sub: `Guides & Docs • ${resolveGuideCategoryLabel(g.category, guideCategories)}`,
        badge: 'DOCS',
        isDocs: true,
      }))

    if (guideItems.length > 0) {
      groups.push({
        label: forceDocs ? 'Knowledgebase Results (? Filter Active)' : 'Guides & Docs (Knowledgebase)',
        items: guideItems,
      })
    }
  }

  return groups
}
