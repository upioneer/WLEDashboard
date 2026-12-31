/**
 * Pure metadata & search matcher for Settings sections.
 */

export const SETTINGS_SECTIONS = [
  {
    id: 'time',
    title: 'Time & Clock',
    keywords: 'clock sidebar timezone ntp server time schedule automation format',
  },
  {
    id: 'units',
    title: 'Display & Unit System',
    keywords: 'imperial metric feet meters ip click action copy open demo mode sandbox virtual controllers',
  },
  {
    id: 'appearance',
    title: 'Appearance',
    keywords: 'theme dark light palette quick color swatches accents live canvas card density animation',
  },
  {
    id: 'background',
    title: 'Background & Ambiance',
    keywords: 'wallpaper image upload photo background pattern aurora stripes dots grid matrix shapes waves tile stretch fit fill cover center opacity blur alignment',
  },
  {
    id: 'spatial',
    title: 'Spatial View',
    keywords: '3d room floorplan digital twin mouse swap pan rotate intro orbital earth',
  },
  {
    id: 'polling',
    title: 'Network & Polling',
    keywords: 'poll interval mdns scan discovery websocket preferred refresh rate',
  },
  {
    id: 'names',
    title: 'Device Names & LED Counts',
    keywords: 'sync names pull led count wled controller hardware',
  },
  {
    id: 'media',
    title: 'Media Sync & Crate Analyzer',
    keywords: 'media music sync album art priority stale timeout arbitration',
    mediaTabs: [
      { id: 'musicassistant', keywords: 'music assistant ma websocket 8095 player queue latency offset nudge imageproxy' },
      { id: 'analyzer', keywords: 'crate analyzer bpm beatgrid key camelot energy sections wav mp3 flac ffmpeg getsongbpm tap tempo local library scan' },
      { id: 'spotify', keywords: 'spotify oauth client id secret redirect uri' },
      { id: 'homeassistant', keywords: 'home assistant ha media_player apple tv homepod sonos chromecast token' },
      { id: 'scrobble', keywords: 'lastfm last.fm listenbrainz scrobble tidal' },
      { id: 'webhook', keywords: 'webhook push curl now playing api token' },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram Mobile Chat',
    keywords: 'telegram bot chat id pairing code phone remote notifications',
  },
  {
    id: 'agents',
    title: 'AI Agents (MCP & ACP)',
    keywords: 'mcp acp ai agent api token bearer auth endpoint claude',
  },
  {
    id: 'weather',
    title: 'Weather Sync',
    keywords: 'weather openweathermap api key rain snow storm sun cloud palette mapping',
  },
  {
    id: 'mqtt',
    title: 'MQTT & Home Assistant Bridge',
    keywords: 'mqtt broker url home assistant discovery bridge hacs',
  },
  {
    id: 'location',
    title: 'Location',
    keywords: 'map latitude longitude sunrise sunset solar geolocation',
  },
  {
    id: 'mobile',
    title: 'Mobile App (PWA)',
    keywords: 'mobile app pwa install ios android home screen',
  },
  {
    id: 'advanced',
    title: 'Advanced Mode',
    keywords: 'advanced mode http whitelist ssrf diagnostics',
  },
  {
    id: 'backup',
    title: 'Backup & Restore',
    keywords: 'backup export import restore json selective merge replace snapshot',
  },
  {
    id: 'about',
    title: 'About & Special Thanks',
    keywords: 'about version credits contributors github reddit special thanks update',
  },
]

export function filterSettingsSections(query = '') {
  const clean = String(query || '').trim().toLowerCase()
  if (!clean) {
    return {
      matchedIds: new Set(SETTINGS_SECTIONS.map((s) => s.id)),
      totalMatched: SETTINGS_SECTIONS.length,
      suggestedMediaTab: null,
    }
  }

  const tokens = clean.split(/\s+/).filter(Boolean)
  const matchedIds = new Set()
  let suggestedMediaTab = null

  for (const sec of SETTINGS_SECTIONS) {
    const tabText = Array.isArray(sec.mediaTabs)
      ? sec.mediaTabs.map((t) => t.keywords).join(' ')
      : ''
    const haystack = `${sec.title} ${sec.keywords} ${tabText}`.toLowerCase()
    const matchesAll = tokens.every((tok) => haystack.includes(tok))
    if (matchesAll) {
      matchedIds.add(sec.id)
      if (sec.id === 'media' && Array.isArray(sec.mediaTabs)) {
        const bestTab = sec.mediaTabs.find((tab) =>
          tokens.some((tok) => tab.keywords.includes(tok))
        )
        if (bestTab) suggestedMediaTab = bestTab.id
      }
    }
  }

  return {
    matchedIds,
    totalMatched: matchedIds.size,
    suggestedMediaTab,
  }
}
