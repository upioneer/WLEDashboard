import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaApi } from '../../lib/api.js'
import { Toggle } from '../../components/Toggle/Toggle.jsx'

function parseTargetMap(raw) {
  try {
    const parsed = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function MusicAssistantPanel({
  settings,
  groups,
  styles,
  mediaStatus,
  handleImmediateChange,
  handleDebouncedChange,
  handleBlur,
  addToast,
}) {
  const [showMaToken, setShowMaToken] = useState(false)
  const [maTesting, setMaTesting] = useState(false)
  const [maTestError, setMaTestError] = useState(null)
  const [maPlayers, setMaPlayers] = useState([])
  const [latencyOffsets, setLatencyOffsets] = useState(() => mediaStatus?.latencyOffsets || {})

  useEffect(() => {
    if (mediaStatus?.latencyOffsets) {
      setLatencyOffsets(mediaStatus.latencyOffsets)
    }
  }, [mediaStatus?.latencyOffsets])

  const maConn = mediaStatus?.providers?.musicassistant
  const targetMap = parseTargetMap(settings.media_ma_player_targets)
  const selectedPlayers = String(settings.media_ma_players || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const handleSetLatency = async (playerId, nextOffset, deltaMs) => {
    try {
      const payload = deltaMs !== undefined
        ? { player_id: playerId, delta_ms: deltaMs }
        : { player_id: playerId, offset_ms: nextOffset }
      const res = await mediaApi.setLatency(payload)
      setLatencyOffsets(res.offsets || { ...latencyOffsets, [playerId]: res.offset_ms })
    } catch (err) {
      addToast({ message: `Failed to update latency offset: ${err.message}`, type: 'error' })
    }
  }

  const handleMapGroup = (playerId, groupId) => {
    const next = { ...targetMap }
    if (!groupId) {
      delete next[playerId]
    } else {
      next[playerId] = { groupIds: [groupId], deviceIds: [] }
    }
    handleImmediateChange('media_ma_player_targets', JSON.stringify(next))
  }

  return (
    <div className={styles.fields}>
      <div className={styles.infoBox}>
        <strong>Music Assistant Native WebSocket Integration:</strong>
        <span>
          Connect directly to Music Assistant (<code>/ws</code>, default port <code>8095</code>) for real time playback state, elapsed time clock, album artwork via <code>/imageproxy</code>, next track queue lookahead, and per player WLED room routing. Local unencrypted <code>http://</code> origins require <strong>Advanced Mode</strong> and an explicit entry under <strong>Advanced &gt; Outbound Media Security</strong>.
        </span>
      </div>

      {maConn && (
        <div className={styles.intelStatusRow}>
          <span className={maConn.connected ? styles.statusPillOk : styles.idleText}>
            {maConn.connected
              ? (maConn.authenticated ? 'WebSocket Connected & Authenticated' : 'WebSocket Connected (Pending Auth)')
              : 'WebSocket Disconnected'}
          </span>
          {maConn.error && (
            <span className={styles.statusPillWarn}>{maConn.error}</span>
          )}
        </div>
      )}

      <div className={styles.intelFieldRow}>
        <div>
          <label htmlFor="media_ma_enabled" className={styles.intelLabel}>Enable Music Assistant Sync</label>
          <p className={styles.intelHint}>Maintain a live WebSocket stream to Music Assistant for instant track and clock updates</p>
        </div>
        <Toggle
          id="media_ma_enabled"
          checked={settings.media_ma_enabled === '1'}
          onChange={val => handleImmediateChange('media_ma_enabled', val ? '1' : '0')}
        />
      </div>

      <div className={styles.intelFieldStack}>
        <label htmlFor="media_ma_url" className={styles.intelLabel}>Music Assistant Server URL</label>
        <p className={styles.intelHint}>HTTPS origin recommended (or whitelisted LAN HTTP origin such as http://192.168.1.50:8095)</p>
        <input
          id="media_ma_url"
          type="text"
          className={styles.textInput}
          value={settings.media_ma_url || ''}
          onChange={e => handleDebouncedChange('media_ma_url', e.target.value)}
          onBlur={() => handleBlur('media_ma_url')}
          placeholder="http://music-assistant.local:8095"
        />
      </div>

      <div className={styles.intelFieldStack}>
        <label htmlFor="media_ma_token" className={styles.intelLabel}>Long-Lived Access Token</label>
        <p className={styles.intelHint}>Generated under Music Assistant Settings &gt; Profile &gt; Security (optional for unauthenticated local builds)</p>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            id="media_ma_token"
            type={showMaToken ? 'text' : 'password'}
            className={styles.textInput}
            value={settings.media_ma_token || ''}
            onChange={e => handleDebouncedChange('media_ma_token', e.target.value)}
            onBlur={() => handleBlur('media_ma_token')}
            placeholder="Paste Music Assistant Token"
          />
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{ padding: '0 0.75rem' }}
            onClick={() => setShowMaToken(v => !v)}
          >
            {showMaToken ? 'Hide' : 'Reveal'}
          </button>
        </div>
      </div>

      <div className={styles.intelFieldStack}>
        <label htmlFor="media_ma_players" className={styles.intelLabel}>Monitored Player IDs</label>
        <p className={styles.intelHint}>Comma-separated player IDs, or leave blank to auto-follow whichever player is currently playing</p>
        <input
          id="media_ma_players"
          type="text"
          className={styles.textInput}
          value={settings.media_ma_players || ''}
          onChange={e => handleDebouncedChange('media_ma_players', e.target.value)}
          onBlur={() => handleBlur('media_ma_players')}
          placeholder="Leave empty to auto-detect"
        />
      </div>

      <div className={styles.mqttActionRow} style={{ gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={styles.secondaryBtn}
          disabled={maTesting}
          onClick={async () => {
            setMaTesting(true)
            setMaTestError(null)
            try {
              const res = await mediaApi.testMa({
                url: settings.media_ma_url,
                token: settings.media_ma_token,
              })
              setMaPlayers(res.players || [])
              if (res.latencyOffsets) setLatencyOffsets(res.latencyOffsets)
              addToast({
                message: `Connected to Music Assistant: found ${res.players?.length || 0} player(s)`,
                type: 'success',
              })
            } catch (err) {
              setMaTestError(err.message)
              addToast({ message: err.message, type: 'error' })
            } finally {
              setMaTesting(false)
            }
          }}
        >
          {maTesting ? 'Testing...' : 'Test & Discover Players'}
        </button>
        {maTestError && (
          <span className={styles.statusPillWarn}>{maTestError}</span>
        )}
      </div>

      {maPlayers.length > 0 && (
        <div className={styles.haEntityGrid} role="group" aria-label="Discovered Music Assistant players">
          {maPlayers.map(player => {
            const checked = selectedPlayers.includes(player.player_id)
            const mappedGroupId = targetMap[player.player_id]?.groupIds?.[0] || ''
            const offsetMs = Number(latencyOffsets[player.player_id] || 0)
            return (
              <div key={player.player_id} className={styles.maPlayerCard}>
                <div className={styles.maPlayerTop}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked
                          ? selectedPlayers.filter(id => id !== player.player_id)
                          : [...selectedPlayers, player.player_id]
                        handleImmediateChange('media_ma_players', next.join(', '))
                      }}
                    />
                    <span>
                      <strong>{player.display_name}</strong> <code>({player.player_id})</code>
                    </span>
                  </label>
                  <span className={player.is_playing ? styles.statusPillOk : styles.idleText}>
                    {player.is_playing && player.current_track
                      ? `Playing: ${player.current_track.track_name}`
                      : (player.available ? player.state : 'offline')}
                  </span>
                </div>

                <div className={styles.maPlayerControls}>
                  <label className={styles.intelInlineField}>
                    <span>WLED Target</span>
                    <select
                      className={styles.selectInput}
                      value={mappedGroupId}
                      onChange={e => handleMapGroup(player.player_id, e.target.value)}
                    >
                      <option value="">Global Sync Targets</option>
                      {(groups || []).map(g => (
                        <option key={g.id} value={g.id}>{g.name}</option>
                      ))}
                    </select>
                  </label>

                  <div className={styles.intelInlineField}>
                    <span>Latency Offset (ms)</span>
                    <div className={styles.nudgeInlineRow}>
                      <button type="button" className={styles.nudgeSmallBtn} onClick={() => handleSetLatency(player.player_id, undefined, -25)}>-25</button>
                      <button type="button" className={styles.nudgeSmallBtn} onClick={() => handleSetLatency(player.player_id, undefined, -10)}>-10</button>
                      <input
                        type="number"
                        className={styles.nudgeInput}
                        value={offsetMs}
                        min={-5000}
                        max={5000}
                        step={5}
                        onChange={e => setLatencyOffsets(prev => ({ ...prev, [player.player_id]: Number(e.target.value) }))}
                        onBlur={e => handleSetLatency(player.player_id, Number(e.target.value))}
                        aria-label={`Latency offset ms for ${player.display_name}`}
                      />
                      <button type="button" className={styles.nudgeSmallBtn} onClick={() => handleSetLatency(player.player_id, undefined, 10)}>+10</button>
                      <button type="button" className={styles.nudgeSmallBtn} onClick={() => handleSetLatency(player.player_id, undefined, 25)}>+25</button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function CrateAnalyzerPanel({
  settings,
  styles,
  handleDebouncedChange,
  handleBlur,
  addToast,
}) {
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [capabilities, setCapabilities] = useState(null)
  const [scanStatus, setScanStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadArtist, setUploadArtist] = useState('')
  const [uploadTitle, setUploadTitle] = useState('')
  const [editingKey, setEditingKey] = useState(null)
  const [editDraft, setEditDraft] = useState({})
  const [showGsbKey, setShowGsbKey] = useState(false)
  const tapTimesRef = useRef([])
  const uploadInputRef = useRef(null)

  const loadCrate = useCallback(async (q = search) => {
    setLoading(true)
    try {
      const res = await mediaApi.listAnalyses({ search: q, limit: 50 })
      setItems(res.items || [])
      setTotal(res.total || 0)
      if (res.capabilities) {
        setCapabilities(res.capabilities)
        if (res.capabilities.scanStatus) setScanStatus(res.capabilities.scanStatus)
      }
    } catch (err) {
      addToast({ message: `Failed to load crate: ${err.message}`, type: 'error' })
    } finally {
      setLoading(false)
    }
  }, [search, addToast])

  useEffect(() => {
    loadCrate('')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!scanStatus?.scanning) return undefined
    const timer = setInterval(async () => {
      try {
        const st = await mediaApi.getLibraryScanStatus()
        setScanStatus(st)
        if (!st.scanning) {
          loadCrate(search)
          addToast({
            message: `Library scan complete: ${st.analyzed} analyzed, ${st.skipped} skipped, ${st.failed} failed`,
            type: 'success',
          })
        }
      } catch {}
    }, 1500)
    return () => clearInterval(timer)
  }, [scanStatus?.scanning, loadCrate, search, addToast])

  const handleUploadFile = async (file) => {
    if (!file) return
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      if (uploadArtist.trim()) form.append('artist', uploadArtist.trim())
      if (uploadTitle.trim()) form.append('title', uploadTitle.trim())
      const res = await mediaApi.uploadTrackForAnalysis(form)
      const a = res.analysis
      addToast({
        message: `Analyzed "${a.title}": ${a.bpm ? `${a.bpm} BPM` : 'BPM N/A'}${a.camelot ? ` / ${a.camelot}` : ''}`,
        type: 'success',
      })
      setUploadArtist('')
      setUploadTitle('')
      await loadCrate(search)
    } catch (err) {
      addToast({ message: `Audio analysis failed: ${err.message}`, type: 'error' })
    } finally {
      setUploading(false)
      if (uploadInputRef.current) uploadInputRef.current.value = ''
    }
  }

  const handleTapTempo = () => {
    const now = performance.now()
    const taps = tapTimesRef.current
    if (taps.length > 0 && now - taps[taps.length - 1] > 2500) {
      tapTimesRef.current = [now]
      return
    }
    taps.push(now)
    if (taps.length > 8) taps.shift()
    if (taps.length >= 2) {
      const diffs = []
      for (let i = 1; i < taps.length; i++) diffs.push(taps[i] - taps[i - 1])
      const avgMs = diffs.reduce((s, v) => s + v, 0) / diffs.length
      if (avgMs > 200 && avgMs < 2000) {
        const bpm = Number((60000 / avgMs).toFixed(1))
        setEditDraft(prev => ({ ...prev, bpm }))
      }
    }
  }

  const handleStartEdit = (item) => {
    tapTimesRef.current = []
    setEditingKey(item.track_key)
    setEditDraft({
      bpm: item.bpm ?? '',
      beat_offset_ms: item.beat_offset_ms ?? 0,
      musical_key: item.musical_key || '',
      energy: item.energy ?? 0.6,
    })
  }

  const handleSaveEdit = async (trackKey) => {
    try {
      await mediaApi.saveAnalysisOverride(trackKey, {
        bpm: editDraft.bpm === '' ? null : Number(editDraft.bpm),
        beat_offset_ms: Number(editDraft.beat_offset_ms) || 0,
        musical_key: editDraft.musical_key || null,
        energy: Number(editDraft.energy),
      })
      setEditingKey(null)
      addToast({ message: 'Track analysis override saved', type: 'success' })
      await loadCrate(search)
    } catch (err) {
      addToast({ message: `Failed to save override: ${err.message}`, type: 'error' })
    }
  }

  const handleDelete = async (trackKey) => {
    try {
      await mediaApi.deleteAnalysis(trackKey)
      addToast({ message: 'Removed track from crate cache', type: 'info' })
      await loadCrate(search)
    } catch (err) {
      addToast({ message: `Delete failed: ${err.message}`, type: 'error' })
    }
  }

  const musicalKeys = capabilities?.musicalKeys || []

  return (
    <div className={styles.fields}>
      <div className={styles.infoBox}>
        <strong>Track Intelligence &amp; Crate Analyzer:</strong>
        <span>
          Pre-analyze tracks for BPM, beatgrid downbeats, musical key / Camelot wheel, energy curve, and song sections (intro, verse, buildup, drop, breakdown, outro). Cached locally in SQLite and attached automatically whenever Spotify or Music Assistant plays a matching track.
        </span>
      </div>

      <div className={styles.intelStatusRow}>
        <span className={styles.statusPillOk}>WAV Native DSP Ready</span>
        <span className={capabilities?.ffmpegAvailable ? styles.statusPillOk : styles.statusPillWarn}>
          {capabilities?.ffmpegAvailable
            ? 'FFmpeg Ready (MP3, FLAC, M4A, OGG, OPUS)'
            : 'Install FFmpeg for MP3/FLAC/M4A library scans'}
        </span>
        <span className={styles.idleText}>{total} track(s) in crate</span>
      </div>

      <div className={styles.intelFieldStack}>
        <label htmlFor="media_local_library_dir" className={styles.intelLabel}>Local Music Library Directory</label>
        <p className={styles.intelHint}>Server-side folder path mounted in Docker or local disk for Tier 1 DSP batch scanning</p>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            id="media_local_library_dir"
            type="text"
            className={styles.textInput}
            style={{ flex: 1, minWidth: '220px' }}
            value={settings.media_local_library_dir || ''}
            onChange={e => handleDebouncedChange('media_local_library_dir', e.target.value)}
            onBlur={() => handleBlur('media_local_library_dir')}
            placeholder="/music"
          />
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={scanStatus?.scanning}
            onClick={async () => {
              try {
                const res = await mediaApi.startLibraryScan(settings.media_local_library_dir)
                setScanStatus(res.status)
                addToast({ message: 'Started local library crate scan', type: 'info' })
              } catch (err) {
                addToast({ message: err.message, type: 'error' })
              }
            }}
          >
            {scanStatus?.scanning ? 'Scanning...' : 'Scan Library'}
          </button>
        </div>
        {scanStatus && (scanStatus.scanning || scanStatus.finishedAt || scanStatus.lastError) && (
          <p className={styles.intelHint}>
            {scanStatus.scanning
              ? `Scanning ${scanStatus.analyzed + scanStatus.skipped + scanStatus.failed}/${scanStatus.total}: ${scanStatus.currentFile || ''}`
              : `Last scan: ${scanStatus.analyzed} analyzed, ${scanStatus.skipped} skipped, ${scanStatus.failed} failed`}
            {scanStatus.lastError ? ` (Last error: ${scanStatus.lastError})` : ''}
          </p>
        )}
      </div>

      <div className={styles.intelFieldStack}>
        <label htmlFor="media_getsongbpm_api_key" className={styles.intelLabel}>GetSongBPM API Key (Optional Tier 2 Fallback)</label>
        <p className={styles.intelHint}>Used when a playing streaming track has no local audio file or ReccoBeats match</p>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            id="media_getsongbpm_api_key"
            type={showGsbKey ? 'text' : 'password'}
            className={styles.textInput}
            value={settings.media_getsongbpm_api_key || ''}
            onChange={e => handleDebouncedChange('media_getsongbpm_api_key', e.target.value)}
            onBlur={() => handleBlur('media_getsongbpm_api_key')}
            placeholder="Optional API key"
          />
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{ padding: '0 0.75rem' }}
            onClick={() => setShowGsbKey(v => !v)}
          >
            {showGsbKey ? 'Hide' : 'Reveal'}
          </button>
        </div>
      </div>

      <div className={styles.crateUploadCard}>
        <div className={styles.intelLabel}>Analyze Single Audio File</div>
        <div className={styles.crateUploadRow}>
          <input
            type="text"
            className={styles.textInput}
            placeholder="Artist (optional)"
            value={uploadArtist}
            onChange={e => setUploadArtist(e.target.value)}
          />
          <input
            type="text"
            className={styles.textInput}
            placeholder="Title (optional)"
            value={uploadTitle}
            onChange={e => setUploadTitle(e.target.value)}
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept=".wav,.mp3,.flac,.m4a,.aac,.ogg,.opus"
            style={{ display: 'none' }}
            onChange={e => handleUploadFile(e.target.files?.[0])}
          />
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={uploading}
            onClick={() => uploadInputRef.current?.click()}
          >
            {uploading ? 'Analyzing...' : 'Upload & Analyze'}
          </button>
        </div>
      </div>

      <div className={styles.intelFieldStack}>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            type="text"
            className={styles.textInput}
            style={{ flex: 1 }}
            placeholder="Search analyzed crate by artist, title, ISRC, or Camelot key..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') loadCrate(search) }}
          />
          <button type="button" className={styles.secondaryBtn} onClick={() => loadCrate(search)}>
            {loading ? 'Loading...' : 'Search'}
          </button>
        </div>

        <div className={styles.crateList}>
          {items.length === 0 ? (
            <div className={styles.idleText} style={{ padding: '1rem', textAlign: 'center' }}>
              No analyzed tracks cached yet. Upload an audio file, scan a local folder, or play a track via Music Assistant / Spotify.
            </div>
          ) : items.map(item => (
            <div key={item.track_key} className={styles.crateItem}>
              <div className={styles.crateItemTop}>
                <div className={styles.crateTrackMeta}>
                  <strong>{item.title || item.track_key}</strong>
                  <span>{item.artist || 'Unknown Artist'}</span>
                </div>
                <div className={styles.crateBadges}>
                  <span className={styles.crateBadge}>{item.bpm ? `${item.bpm} BPM` : 'No BPM'}</span>
                  {(item.camelot || item.musical_key) && (
                    <span className={styles.crateBadge}>{item.camelot || item.musical_key}</span>
                  )}
                  {item.energy != null && (
                    <span className={styles.crateBadge}>{Math.round(item.energy * 100)}% E</span>
                  )}
                  <span className={styles.crateSourceBadge}>{item.sections?.length || 0} sec / {item.source}</span>
                  <button type="button" className={styles.nudgeSmallBtn} onClick={() => editingKey === item.track_key ? setEditingKey(null) : handleStartEdit(item)}>
                    {editingKey === item.track_key ? 'Close' : 'Edit'}
                  </button>
                  <button type="button" className={styles.nudgeSmallBtn} onClick={() => handleDelete(item.track_key)}>
                    Remove
                  </button>
                </div>
              </div>

              {editingKey === item.track_key && (
                <div className={styles.crateEditGrid}>
                  <label className={styles.intelInlineField}>
                    <span>BPM</span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        type="number"
                        step="0.1"
                        className={styles.nudgeInput}
                        value={editDraft.bpm}
                        onChange={e => setEditDraft(p => ({ ...p, bpm: e.target.value }))}
                      />
                      <button type="button" className={styles.nudgeSmallBtn} onClick={handleTapTempo}>Tap</button>
                    </div>
                  </label>

                  <label className={styles.intelInlineField}>
                    <span>Key</span>
                    <select
                      className={styles.selectInput}
                      value={editDraft.musical_key}
                      onChange={e => setEditDraft(p => ({ ...p, musical_key: e.target.value }))}
                    >
                      <option value="">Unset</option>
                      {musicalKeys.map(k => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                  </label>

                  <label className={styles.intelInlineField}>
                    <span>Beat-1 Offset (ms)</span>
                    <input
                      type="number"
                      step="5"
                      className={styles.nudgeInput}
                      value={editDraft.beat_offset_ms}
                      onChange={e => setEditDraft(p => ({ ...p, beat_offset_ms: e.target.value }))}
                    />
                  </label>

                  <label className={styles.intelInlineField}>
                    <span>Energy ({Math.round(Number(editDraft.energy || 0) * 100)}%)</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={editDraft.energy}
                      onChange={e => setEditDraft(p => ({ ...p, energy: Number(e.target.value) }))}
                    />
                  </label>

                  <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                    <button type="button" className={styles.secondaryBtn} onClick={() => handleSaveEdit(item.track_key)}>
                      Save Override
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
