import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { getDb } from '../db/database.js'
import { safeFetch } from './urlSecurityService.js'
import { logEvent } from './loggerService.js'
import {
  ALL_MUSICAL_KEYS,
  KEY_CAMELOT_MAP,
  analyzePcmSamples,
  buildBeatgrid,
  checkFfmpegAvailable,
  decodeAudioFileToMonoFloat32,
  decodeWavToMonoFloat32,
  synthesizeBlueprintFromMetadata,
  toCamelot,
} from './trackAnalysisDsp.js'

const SUPPORTED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus'])
const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/
const MAX_SCAN_FILES = 2000

const inFlightLookups = new Map()

let scanState = {
  scanning: false,
  dir: '',
  total: 0,
  analyzed: 0,
  skipped: 0,
  failed: 0,
  currentFile: null,
  lastError: null,
  startedAt: null,
  finishedAt: null,
}

function readSetting(key, fallback = '') {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)
    return row ? row.value : fallback
  } catch {
    return fallback
  }
}

function writeSetting(key, value) {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, String(value), String(value))
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function hydrateRow(row) {
  if (!row) return null
  return {
    track_key: row.track_key,
    isrc: row.isrc || null,
    artist: row.artist || '',
    title: row.title || '',
    album: row.album || null,
    duration_ms: row.duration_ms ?? null,
    source: row.source || 'metadata',
    bpm: row.bpm ?? null,
    bpm_confidence: row.bpm_confidence ?? 0,
    beat_offset_ms: row.beat_offset_ms ?? 0,
    beats_per_bar: row.beats_per_bar ?? 4,
    musical_key: row.musical_key || null,
    camelot: row.camelot || toCamelot(row.musical_key),
    mode: row.mode || null,
    energy: row.energy ?? null,
    valence: row.valence ?? null,
    danceability: row.danceability ?? null,
    energy_curve: safeJsonParse(row.energy_curve_json, []),
    sections: safeJsonParse(row.sections_json, []),
    beatgrid: safeJsonParse(row.beatgrid_json, { beat_ms: 0, bar_ms: 0, downbeats_ms: [] }),
    palette: safeJsonParse(row.palette_json, []),
    local_path: row.local_path || null,
    manual_override: row.manual_override === 1,
    analyzed_at: row.analyzed_at,
    updated_at: row.updated_at,
  }
}

export function normalizeTrackKey({ artist = '', title = '', isrc = '', trackId = '' } = {}) {
  const cleanArtist = String(artist || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const cleanTitle = String(title || '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (cleanArtist || cleanTitle) {
    return `${cleanArtist}::${cleanTitle}`
  }
  const cleanIsrc = String(isrc || '').trim().toUpperCase()
  if (cleanIsrc) {
    return `isrc:${cleanIsrc}`
  }
  const cleanId = String(trackId || '').trim()
  return cleanId ? `id:${cleanId}` : ''
}

export function getTrackAnalysis({ trackKey = '', isrc = '', artist = '', title = '' } = {}) {
  const db = getDb()
  const key = trackKey || normalizeTrackKey({ artist, title, isrc })
  if (key) {
    const row = db.prepare('SELECT * FROM track_analysis WHERE track_key = ?').get(key)
    if (row) return hydrateRow(row)
  }
  const cleanIsrc = String(isrc || '').trim().toUpperCase()
  if (cleanIsrc) {
    const row = db.prepare('SELECT * FROM track_analysis WHERE UPPER(isrc) = ? LIMIT 1').get(cleanIsrc)
    if (row) return hydrateRow(row)
  }
  return null
}

export function listTrackAnalyses({ search = '', limit = 50, offset = 0 } = {}) {
  const db = getDb()
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50))
  const safeOffset = Math.max(0, Number(offset) || 0)
  const q = String(search || '').trim().toLowerCase()

  let rows
  let total
  if (q) {
    const like = `%${q}%`
    rows = db.prepare(`
      SELECT * FROM track_analysis
      WHERE LOWER(artist) LIKE ? OR LOWER(title) LIKE ? OR LOWER(COALESCE(isrc, '')) LIKE ? OR LOWER(COALESCE(camelot, '')) LIKE ?
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `).all(like, like, like, like, safeLimit, safeOffset)
    total = db.prepare(`
      SELECT COUNT(*) AS cnt FROM track_analysis
      WHERE LOWER(artist) LIKE ? OR LOWER(title) LIKE ? OR LOWER(COALESCE(isrc, '')) LIKE ? OR LOWER(COALESCE(camelot, '')) LIKE ?
    `).get(like, like, like, like)?.cnt ?? 0
  } else {
    rows = db.prepare(`
      SELECT * FROM track_analysis
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `).all(safeLimit, safeOffset)
    total = db.prepare('SELECT COUNT(*) AS cnt FROM track_analysis').get()?.cnt ?? 0
  }

  return {
    items: rows.map(hydrateRow),
    total,
    limit: safeLimit,
    offset: safeOffset,
  }
}

export function deleteTrackAnalysis(trackKey) {
  const info = getDb().prepare('DELETE FROM track_analysis WHERE track_key = ?').run(String(trackKey || ''))
  return info.changes > 0
}

export function upsertTrackAnalysis(record, { respectManualOverride = true } = {}) {
  const db = getDb()
  const trackKey = record.track_key || normalizeTrackKey({
    artist: record.artist,
    title: record.title,
    isrc: record.isrc,
  })
  if (!trackKey) {
    throw new Error('Cannot save track analysis without track_key, artist/title, or isrc')
  }

  if (respectManualOverride) {
    const existing = db.prepare('SELECT manual_override FROM track_analysis WHERE track_key = ?').get(trackKey)
    if (existing && existing.manual_override === 1) {
      return getTrackAnalysis({ trackKey })
    }
  }

  const musicalKey = record.musical_key || null
  const camelot = record.camelot || toCamelot(musicalKey)
  const mode = record.mode || (musicalKey?.toLowerCase().includes('minor') ? 'minor' : musicalKey ? 'major' : null)

  db.prepare(`
    INSERT INTO track_analysis (
      track_key, isrc, artist, title, album, duration_ms, source,
      bpm, bpm_confidence, beat_offset_ms, beats_per_bar,
      musical_key, camelot, mode, energy, valence, danceability,
      energy_curve_json, sections_json, beatgrid_json, palette_json,
      local_path, manual_override, analyzed_at, updated_at
    ) VALUES (
      @track_key, @isrc, @artist, @title, @album, @duration_ms, @source,
      @bpm, @bpm_confidence, @beat_offset_ms, @beats_per_bar,
      @musical_key, @camelot, @mode, @energy, @valence, @danceability,
      @energy_curve_json, @sections_json, @beatgrid_json, @palette_json,
      @local_path, @manual_override, datetime('now'), datetime('now')
    )
    ON CONFLICT(track_key) DO UPDATE SET
      isrc = COALESCE(excluded.isrc, track_analysis.isrc),
      artist = CASE WHEN excluded.artist != '' THEN excluded.artist ELSE track_analysis.artist END,
      title = CASE WHEN excluded.title != '' THEN excluded.title ELSE track_analysis.title END,
      album = COALESCE(excluded.album, track_analysis.album),
      duration_ms = COALESCE(excluded.duration_ms, track_analysis.duration_ms),
      source = excluded.source,
      bpm = excluded.bpm,
      bpm_confidence = excluded.bpm_confidence,
      beat_offset_ms = excluded.beat_offset_ms,
      beats_per_bar = excluded.beats_per_bar,
      musical_key = excluded.musical_key,
      camelot = excluded.camelot,
      mode = excluded.mode,
      energy = excluded.energy,
      valence = excluded.valence,
      danceability = excluded.danceability,
      energy_curve_json = excluded.energy_curve_json,
      sections_json = excluded.sections_json,
      beatgrid_json = excluded.beatgrid_json,
      palette_json = excluded.palette_json,
      local_path = COALESCE(excluded.local_path, track_analysis.local_path),
      manual_override = excluded.manual_override,
      updated_at = datetime('now')
  `).run({
    track_key: trackKey,
    isrc: record.isrc ? String(record.isrc).trim().toUpperCase() : null,
    artist: String(record.artist || '').trim(),
    title: String(record.title || '').trim(),
    album: record.album ? String(record.album).trim() : null,
    duration_ms: record.duration_ms != null ? Math.round(Number(record.duration_ms)) : null,
    source: record.source || 'metadata',
    bpm: record.bpm != null && Number.isFinite(Number(record.bpm)) ? Number(Number(record.bpm).toFixed(1)) : null,
    bpm_confidence: record.bpm_confidence != null ? Number(record.bpm_confidence) : 0,
    beat_offset_ms: Math.round(Number(record.beat_offset_ms) || 0),
    beats_per_bar: Math.max(1, Math.min(16, Math.round(Number(record.beats_per_bar) || 4))),
    musical_key: musicalKey,
    camelot,
    mode,
    energy: record.energy != null && Number.isFinite(Number(record.energy)) ? Number(Math.max(0, Math.min(1, Number(record.energy))).toFixed(3)) : null,
    valence: record.valence != null && Number.isFinite(Number(record.valence)) ? Number(Math.max(0, Math.min(1, Number(record.valence))).toFixed(3)) : null,
    danceability: record.danceability != null && Number.isFinite(Number(record.danceability)) ? Number(Math.max(0, Math.min(1, Number(record.danceability))).toFixed(3)) : null,
    energy_curve_json: JSON.stringify(Array.isArray(record.energy_curve) ? record.energy_curve : []),
    sections_json: JSON.stringify(Array.isArray(record.sections) ? record.sections : []),
    beatgrid_json: JSON.stringify(record.beatgrid || { beat_ms: 0, bar_ms: 0, downbeats_ms: [] }),
    palette_json: JSON.stringify(Array.isArray(record.palette) ? record.palette : []),
    local_path: record.local_path || null,
    manual_override: record.manual_override ? 1 : 0,
  })

  return getTrackAnalysis({ trackKey })
}

export function saveManualTrackOverride(trackKey, patch = {}) {
  const existing = getTrackAnalysis({ trackKey })
  const artist = patch.artist !== undefined ? String(patch.artist || '').trim() : (existing?.artist || '')
  const title = patch.title !== undefined ? String(patch.title || '').trim() : (existing?.title || '')
  const durationMs = patch.duration_ms !== undefined
    ? Math.max(1000, Math.round(Number(patch.duration_ms) || 210000))
    : (existing?.duration_ms || 210000)

  const bpm = patch.bpm !== undefined
    ? (patch.bpm === null || patch.bpm === '' ? null : Math.max(20, Math.min(300, Number(patch.bpm))))
    : (existing?.bpm ?? null)
  const beatOffsetMs = patch.beat_offset_ms !== undefined
    ? Math.round(Number(patch.beat_offset_ms) || 0)
    : (existing?.beat_offset_ms ?? 0)
  const beatsPerBar = patch.beats_per_bar !== undefined
    ? Math.max(1, Math.min(16, Math.round(Number(patch.beats_per_bar) || 4)))
    : (existing?.beats_per_bar ?? 4)
  const energy = patch.energy !== undefined
    ? Math.max(0, Math.min(1, Number(patch.energy)))
    : (existing?.energy ?? 0.6)

  let musicalKey = patch.musical_key !== undefined ? (patch.musical_key || null) : (existing?.musical_key || null)
  let camelot = patch.camelot !== undefined ? (patch.camelot || null) : (toCamelot(musicalKey) || existing?.camelot || null)
  if (musicalKey && !camelot) camelot = toCamelot(musicalKey)
  if (!musicalKey && camelot) {
    const matched = Object.entries(KEY_CAMELOT_MAP).find(([, v]) => v === String(camelot).toUpperCase())
    if (matched) musicalKey = matched[0]
  }
  const mode = patch.mode || (musicalKey?.toLowerCase().includes('minor') ? 'minor' : musicalKey ? 'major' : existing?.mode || null)

  const hasExistingSections = Array.isArray(existing?.sections) && existing.sections.length > 0
  const synth = synthesizeBlueprintFromMetadata({
    bpm,
    duration_ms: durationMs,
    beat_offset_ms: beatOffsetMs,
    beats_per_bar: beatsPerBar,
    energy,
    musical_key: musicalKey,
    mode,
  })

  return upsertTrackAnalysis(
    {
      track_key: trackKey,
      isrc: patch.isrc !== undefined ? patch.isrc : (existing?.isrc || null),
      artist,
      title,
      album: patch.album !== undefined ? patch.album : (existing?.album || null),
      duration_ms: durationMs,
      source: 'manual',
      bpm,
      bpm_confidence: bpm ? 1 : 0,
      beat_offset_ms: beatOffsetMs,
      beats_per_bar: beatsPerBar,
      musical_key: musicalKey,
      camelot,
      mode,
      energy,
      valence: patch.valence !== undefined ? patch.valence : (existing?.valence ?? null),
      danceability: patch.danceability !== undefined ? patch.danceability : (existing?.danceability ?? null),
      energy_curve: Array.isArray(existing?.energy_curve) && existing.energy_curve.length > 0 ? existing.energy_curve : synth.energy_curve,
      sections: hasExistingSections ? existing.sections : synth.sections,
      beatgrid: bpm ? buildBeatgrid(bpm, durationMs, beatOffsetMs, beatsPerBar) : { beat_ms: 0, bar_ms: 0, downbeats_ms: [] },
      palette: Array.isArray(patch.palette) ? patch.palette : (existing?.palette || []),
      local_path: existing?.local_path || null,
      manual_override: true,
    },
    { respectManualOverride: false }
  )
}

function pitchClassToKey(keyInt, modeInt) {
  const k = Number(keyInt)
  if (!Number.isInteger(k) || k < 0 || k > 11) return { musical_key: null, mode: null, camelot: null }
  const mode = Number(modeInt) === 0 ? 'minor' : 'major'
  const musicalKey = `${PITCH_CLASS_NAMES[k]} ${mode}`
  return { musical_key: musicalKey, mode, camelot: toCamelot(musicalKey) }
}

export async function lookupExternalTrackMetadata(
  { artist = '', title = '', isrc = '', trackId = '' } = {},
  { fetchImpl = globalThis.fetch } = {}
) {
  const cleanTrackId = String(trackId || '').replace(/^spotify:track:/i, '').trim()

  // 1) Try ReccoBeats when a Spotify 22-char track ID is available
  if (SPOTIFY_ID_RE.test(cleanTrackId)) {
    try {
      const url = `https://api.reccobeats.com/v1/audio-features?ids=${encodeURIComponent(cleanTrackId)}`
      const res = await safeFetch(url, { timeoutMs: 5000, maxBytes: 256 * 1024, fetchImpl })
      if (res.ok) {
        const json = res.json()
        const item = Array.isArray(json?.content) ? json.content[0] : (Array.isArray(json) ? json[0] : json)
        if (item && (Number.isFinite(Number(item.tempo)) || item.key !== undefined)) {
          const { musical_key, mode, camelot } = pitchClassToKey(item.key, item.mode)
          return {
            bpm: Number.isFinite(Number(item.tempo)) ? Number(Number(item.tempo).toFixed(1)) : null,
            musical_key,
            mode,
            camelot,
            energy: Number.isFinite(Number(item.energy)) ? Number(item.energy) : null,
            valence: Number.isFinite(Number(item.valence)) ? Number(item.valence) : null,
            danceability: Number.isFinite(Number(item.danceability)) ? Number(item.danceability) : null,
            source: 'metadata_reccobeats',
          }
        }
      }
    } catch {}
  }

  // 2) Optional GetSongBPM API lookup when user supplies an API key
  const gsbKey = String(readSetting('media_getsongbpm_api_key', '') || '').trim()
  const cleanArtist = String(artist || '').trim()
  const cleanTitle = String(title || '').trim()
  if (gsbKey && (cleanArtist || cleanTitle)) {
    try {
      const lookup = cleanArtist && cleanTitle ? `song:${cleanTitle} artist:${cleanArtist}` : (cleanTitle || cleanArtist)
      const type = cleanArtist && cleanTitle ? 'both' : 'song'
      const url = `https://api.getsongbpm.com/search/?api_key=${encodeURIComponent(gsbKey)}&type=${type}&lookup=${encodeURIComponent(lookup)}`
      const res = await safeFetch(url, { timeoutMs: 5000, maxBytes: 256 * 1024, fetchImpl })
      if (res.ok) {
        const json = res.json()
        const first = Array.isArray(json?.search) ? json.search[0] : null
        const bpmNum = Number(first?.tempo)
        if (Number.isFinite(bpmNum) && bpmNum > 20) {
          const rawKey = typeof first?.key_of === 'string' ? first.key_of.trim() : ''
          let musicalKey = null
          if (rawKey) {
            const isMin = rawKey.endsWith('m') && !rawKey.endsWith('maj')
            const root = isMin ? rawKey.slice(0, -1) : rawKey
            musicalKey = `${root} ${isMin ? 'minor' : 'major'}`
          }
          return {
            bpm: Number(bpmNum.toFixed(1)),
            musical_key: musicalKey,
            mode: musicalKey ? (musicalKey.includes('minor') ? 'minor' : 'major') : null,
            camelot: toCamelot(musicalKey),
            energy: null,
            valence: null,
            danceability: null,
            source: 'metadata_getsongbpm',
          }
        }
      }
    } catch {}
  }

  return null
}

function resolveSafeLocalAudioPath(candidatePath) {
  if (!candidatePath || typeof candidatePath !== 'string') return null
  const libDir = String(readSetting('media_local_library_dir', '') || '').trim()
  if (!libDir) return null
  const resolvedBase = path.resolve(libDir)
  const resolvedTarget = path.resolve(candidatePath)
  const basePrefix = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(basePrefix)) {
    return null
  }
  const ext = path.extname(resolvedTarget).toLowerCase()
  if (!SUPPORTED_AUDIO_EXTS.has(ext)) return null
  return resolvedTarget
}

export async function resolveTrackIntelligence(trackInfo = {}, { fetchImpl = globalThis.fetch } = {}) {
  const artist = String(trackInfo.artist || trackInfo.artist_name || '').trim()
  const title = String(trackInfo.title || trackInfo.track_name || '').trim()
  const isrc = trackInfo.isrc ? String(trackInfo.isrc).trim().toUpperCase() : ''
  const trackId = trackInfo.track_id || trackInfo.trackId || ''
  const trackKey = normalizeTrackKey({ artist, title, isrc, trackId })
  if (!trackKey) return null

  const cached = getTrackAnalysis({ trackKey, isrc, artist, title })
  if (cached) return cached

  if (inFlightLookups.has(trackKey)) {
    return inFlightLookups.get(trackKey)
  }

  const run = (async () => {
    // Tier 1: Local DSP analysis if local_path is inside configured library directory
    const safeLocal = resolveSafeLocalAudioPath(trackInfo.local_path)
    if (safeLocal) {
      try {
        await fs.access(safeLocal)
        const { samples, sampleRate } = await decodeAudioFileToMonoFloat32(safeLocal)
        const analyzed = analyzePcmSamples(samples, sampleRate)
        return upsertTrackAnalysis({
          track_key: trackKey,
          isrc: isrc || null,
          artist,
          title,
          album: trackInfo.album || trackInfo.album_name || null,
          source: 'local_dsp',
          local_path: safeLocal,
          palette: Array.isArray(trackInfo.palette) ? trackInfo.palette : [],
          ...analyzed,
        })
      } catch (err) {
        logEvent('warn', 'media', `Local DSP analysis failed for ${path.basename(safeLocal)}: ${err.message}`)
      }
    }

    // Tier 2: External streaming metadata lookup fallback
    const meta = await lookupExternalTrackMetadata(
      { artist, title, isrc, trackId },
      { fetchImpl }
    )
    if (meta && (meta.bpm || meta.musical_key)) {
      const synth = synthesizeBlueprintFromMetadata({
        bpm: meta.bpm,
        duration_ms: trackInfo.duration_ms || 210000,
        energy: meta.energy ?? 0.6,
        musical_key: meta.musical_key,
        mode: meta.mode,
      })
      return upsertTrackAnalysis({
        track_key: trackKey,
        isrc: isrc || null,
        artist,
        title,
        album: trackInfo.album || trackInfo.album_name || null,
        source: meta.source || 'metadata',
        bpm: meta.bpm,
        bpm_confidence: meta.bpm ? 0.75 : 0,
        beat_offset_ms: 0,
        beats_per_bar: 4,
        musical_key: meta.musical_key,
        camelot: meta.camelot,
        mode: meta.mode,
        energy: meta.energy ?? synth.energy,
        valence: meta.valence,
        danceability: meta.danceability,
        energy_curve: synth.energy_curve,
        sections: synth.sections,
        beatgrid: synth.beatgrid,
        duration_ms: trackInfo.duration_ms || synth.duration_ms,
        palette: Array.isArray(trackInfo.palette) ? trackInfo.palette : [],
      })
    }

    return null
  })()

  inFlightLookups.set(trackKey, run)
  try {
    return await run
  } finally {
    inFlightLookups.delete(trackKey)
  }
}

export function parseArtistTitleFromFilename(filename) {
  const base = path.basename(String(filename || ''), path.extname(String(filename || '')))
  const cleaned = base.replace(/^\d+[\s._-]+/, '').trim()
  const parts = cleaned.split(/\s+-\s+/)
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(' - ').trim(),
    }
  }
  return { artist: '', title: cleaned }
}

export async function analyzeUploadedAudioBuffer(buffer, filename = 'upload.wav', meta = {}) {
  const ext = path.extname(String(filename || 'upload.wav')).toLowerCase()
  if (!SUPPORTED_AUDIO_EXTS.has(ext)) {
    throw new Error(`Unsupported audio format "${ext || 'unknown'}". Allowed: ${[...SUPPORTED_AUDIO_EXTS].join(', ')}`)
  }

  let decoded
  if (ext === '.wav') {
    decoded = decodeWavToMonoFloat32(buffer)
  } else {
    const tmpFile = path.join(os.tmpdir(), `wled-analyze-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`)
    try {
      await fs.writeFile(tmpFile, buffer)
      decoded = await decodeAudioFileToMonoFloat32(tmpFile)
    } finally {
      await fs.unlink(tmpFile).catch(() => {})
    }
  }

  const parsed = parseArtistTitleFromFilename(filename)
  const artist = String(meta.artist || parsed.artist || '').trim()
  const title = String(meta.title || parsed.title || filename).trim()
  const trackKey = normalizeTrackKey({ artist, title, isrc: meta.isrc || '' })
  const analyzed = analyzePcmSamples(decoded.samples, decoded.sampleRate)

  return upsertTrackAnalysis(
    {
      track_key: trackKey,
      isrc: meta.isrc || null,
      artist,
      title,
      album: meta.album || null,
      source: 'local_dsp',
      ...analyzed,
    },
    { respectManualOverride: false }
  )
}

async function collectAudioFiles(rootDir, results = []) {
  if (results.length >= MAX_SCAN_FILES) return results
  const entries = await fs.readdir(rootDir, { withFileTypes: true })
  for (const entry of entries) {
    if (results.length >= MAX_SCAN_FILES) break
    const fullPath = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      await collectAudioFiles(fullPath, results).catch(() => {})
    } else if (entry.isFile() && SUPPORTED_AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
      results.push(fullPath)
    }
  }
  return results
}

export function getLibraryScanStatus() {
  return { ...scanState }
}

export async function startLocalLibraryScan(dirOverride) {
  if (scanState.scanning) {
    return { started: false, status: getLibraryScanStatus() }
  }

  const dir = String(dirOverride ?? readSetting('media_local_library_dir', '') ?? '').trim()
  if (!dir) {
    throw new Error('Configure a local music library directory first.')
  }

  const resolvedDir = path.resolve(dir)
  const stat = await fs.stat(resolvedDir).catch(() => null)
  if (!stat || !stat.isDirectory()) {
    throw new Error(`Directory not found: ${resolvedDir}`)
  }

  scanState = {
    scanning: true,
    dir: resolvedDir,
    total: 0,
    analyzed: 0,
    skipped: 0,
    failed: 0,
    currentFile: null,
    lastError: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  }

  const run = async () => {
    try {
      const files = await collectAudioFiles(resolvedDir)
      scanState.total = files.length
      for (const filePath of files) {
        scanState.currentFile = path.basename(filePath)
        try {
          const { artist, title } = parseArtistTitleFromFilename(filePath)
          const trackKey = normalizeTrackKey({ artist, title })
          const existing = getTrackAnalysis({ trackKey })
          if (existing && (existing.manual_override || existing.source === 'local_dsp')) {
            scanState.skipped += 1
            continue
          }
          const { samples, sampleRate } = await decodeAudioFileToMonoFloat32(filePath)
          const analyzed = analyzePcmSamples(samples, sampleRate)
          upsertTrackAnalysis({
            track_key: trackKey,
            artist,
            title,
            source: 'local_dsp',
            local_path: filePath,
            ...analyzed,
          })
          scanState.analyzed += 1
        } catch (err) {
          scanState.failed += 1
          scanState.lastError = `${path.basename(filePath)}: ${err.message}`
        }
      }
    } catch (err) {
      scanState.lastError = err.message
    } finally {
      scanState.scanning = false
      scanState.currentFile = null
      scanState.finishedAt = new Date().toISOString()
    }
  }

  run().catch(() => {})
  return { started: true, status: getLibraryScanStatus() }
}

export async function getAnalyzerCapabilities() {
  const ffmpegAvailable = await checkFfmpegAvailable()
  return {
    wavNative: true,
    ffmpegAvailable,
    supportedFormats: [...SUPPORTED_AUDIO_EXTS],
    musicalKeys: ALL_MUSICAL_KEYS,
    libraryDir: readSetting('media_local_library_dir', ''),
    scanStatus: getLibraryScanStatus(),
  }
}

// ─── Per-Player Audio Latency Offsets ─────────────────────────────────────────

export function getAllLatencyOffsets() {
  const parsed = safeJsonParse(readSetting('media_latency_offsets', '{}'), {})
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

export function getPlayerLatencyOffset(playerId) {
  if (!playerId) return 0
  const map = getAllLatencyOffsets()
  const raw = Number(map[playerId])
  return Number.isFinite(raw) ? Math.max(-5000, Math.min(5000, Math.round(raw))) : 0
}

export function setPlayerLatencyOffset(playerId, offsetMs) {
  if (!playerId) throw new Error('playerId is required')
  const clamped = Math.max(-5000, Math.min(5000, Math.round(Number(offsetMs) || 0)))
  const map = getAllLatencyOffsets()
  map[String(playerId)] = clamped
  writeSetting('media_latency_offsets', JSON.stringify(map))
  return { player_id: String(playerId), offset_ms: clamped, offsets: map }
}

export function nudgePlayerLatency(playerId, deltaMs) {
  const current = getPlayerLatencyOffset(playerId)
  return setPlayerLatencyOffset(playerId, current + Math.round(Number(deltaMs) || 0))
}
