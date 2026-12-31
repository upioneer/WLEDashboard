import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useUIStore } from '../../stores/uiStore.js'
import { mediaApi } from '../../lib/api.js'
import styles from './SpotifyPlayer.module.css'

function resolveActiveSection(mediaState) {
  const sections = mediaState?.analysis?.sections
  if (!Array.isArray(sections) || sections.length === 0) return null
  if (mediaState.elapsed_ms == null) return null
  const elapsed = Number(mediaState.elapsed_ms) + Number(mediaState.latency_offset_ms || 0)
  const hit = sections.find((s) => elapsed >= s.start_ms && elapsed < s.end_ms)
  return hit ? String(hit.label || '').toUpperCase() : null
}

export function SpotifyPlayer() {
  const mediaState = useUIStore(s => s.mediaState || s.spotifyState)
  const addToast = useUIStore(s => s.addToast)
  const [fullscreen, setFullscreen] = useState(false)
  const [nudging, setNudging] = useState(false)

  if (!mediaState || !mediaState.is_playing) {
    return null
  }

  const {
    track_name,
    artist_name,
    album_art,
    artwork_proxy_url,
    source_label,
    source,
    colors,
    player_id,
    latency_offset_ms = 0,
    analysis = null,
  } = mediaState

  const artSrc = artwork_proxy_url || album_art || null
  const providerLabel = source_label || (source ? source.toUpperCase() : 'Media')
  const bpmLabel = analysis?.bpm ? `${Math.round(analysis.bpm)} BPM` : null
  const keyLabel = analysis?.camelot || analysis?.musical_key || null
  const activeSection = resolveActiveSection(mediaState)
  const primaryColor = colors && colors.length > 0
    ? `rgb(${colors[0][0]}, ${colors[0][1]}, ${colors[0][2]})`
    : 'rgba(99, 102, 241, 0.7)'
  const secondaryColor = colors && colors.length > 1
    ? `rgb(${colors[1][0]}, ${colors[1][1]}, ${colors[1][2]})`
    : 'rgba(56, 189, 248, 0.7)'
  const fallbackBg = `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`

  const handleNudge = async (deltaMs) => {
    if (!player_id || nudging) return
    setNudging(true)
    try {
      await mediaApi.setLatency({ player_id, delta_ms: deltaMs })
    } catch (err) {
      addToast?.({ message: `Latency nudge failed: ${err.message}`, type: 'error' })
    } finally {
      setNudging(false)
    }
  }

  // Render fullscreen overlay in a portal
  if (fullscreen) {
    return createPortal(
      <div className={styles.fullscreenOverlay} style={{ '--glow-color': primaryColor }}>
        <div
          className={styles.fsBackground}
          style={artSrc ? { backgroundImage: `url(${artSrc})` } : { background: fallbackBg }}
        />
        <div className={styles.fsGradient} />

        <button
          type="button"
          className={styles.closeBtn}
          onClick={() => setFullscreen(false)}
          aria-label="Close fullscreen"
        >
          X
        </button>

        <div className={styles.fsContent}>
          {artSrc ? (
            <img src={artSrc} alt="Album Art" className={styles.fsAlbumArt} />
          ) : (
            <div className={styles.fsAlbumArtFallback} style={{ background: fallbackBg }}>
              <span>{providerLabel}</span>
            </div>
          )}

          <div>
            <div className={styles.fsPillRow}>
              <div className={styles.fsSourcePill}>{providerLabel}</div>
              {bpmLabel && <div className={styles.fsMetaPill}>{bpmLabel}</div>}
              {keyLabel && <div className={styles.fsMetaPill}>{keyLabel}</div>}
              {activeSection && <div className={styles.fsSectionPill}>{activeSection}</div>}
            </div>
            <h1 className={styles.fsTrackName}>{track_name}</h1>
            <h2 className={styles.fsArtistName}>{artist_name}</h2>
          </div>

          {player_id && (
            <div className={styles.nudgeBar} role="group" aria-label="Audio latency phase nudge">
              <button type="button" className={styles.nudgeBtn} disabled={nudging} onClick={() => handleNudge(-25)}>-25ms</button>
              <button type="button" className={styles.nudgeBtn} disabled={nudging} onClick={() => handleNudge(-10)}>-10ms</button>
              <span className={styles.nudgeReadout}>{latency_offset_ms} ms offset</span>
              <button type="button" className={styles.nudgeBtn} disabled={nudging} onClick={() => handleNudge(10)}>+10ms</button>
              <button type="button" className={styles.nudgeBtn} disabled={nudging} onClick={() => handleNudge(25)}>+25ms</button>
            </div>
          )}

          <div className={styles.visualizer}>
            <div className={styles.bar} />
            <div className={styles.bar} />
            <div className={styles.bar} />
            <div className={styles.bar} />
            <div className={styles.bar} />
          </div>
        </div>
      </div>,
      document.body,
    )
  }

  // Mini player on dashboard
  return (
    <div
      className={styles.container}
      onClick={() => setFullscreen(true)}
      title={`Playing via ${providerLabel} - Click to expand`}
    >
      {artSrc ? (
        <img src={artSrc} alt="Album Art" className={styles.albumArt} style={{ '--shadow-color': primaryColor }} />
      ) : (
        <div
          className={styles.albumArtFallback}
          style={{ background: fallbackBg, '--shadow-color': primaryColor }}
          aria-hidden="true"
        />
      )}
      <div className={styles.trackInfo}>
        <div className={styles.trackHeaderRow}>
          <span className={styles.sourceBadge}>{providerLabel}</span>
          {bpmLabel && <span className={styles.intelBadge}>{bpmLabel}</span>}
          {keyLabel && <span className={styles.intelBadge}>{keyLabel}</span>}
          <p className={styles.trackName}>{track_name}</p>
        </div>
        <p className={styles.artistName}>
          {artist_name}
          {activeSection ? ` / ${activeSection}` : ''}
        </p>
      </div>
    </div>
  )
}
