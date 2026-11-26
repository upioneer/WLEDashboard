import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useUIStore } from '../../stores/uiStore.js'
import styles from './SpotifyPlayer.module.css'

export function SpotifyPlayer() {
  const mediaState = useUIStore(s => s.mediaState || s.spotifyState)
  const [fullscreen, setFullscreen] = useState(false)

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
  } = mediaState

  const artSrc = artwork_proxy_url || album_art || null
  const providerLabel = source_label || (source ? source.toUpperCase() : 'Media')
  const primaryColor = colors && colors.length > 0
    ? `rgb(${colors[0][0]}, ${colors[0][1]}, ${colors[0][2]})`
    : 'rgba(99, 102, 241, 0.7)'
  const secondaryColor = colors && colors.length > 1
    ? `rgb(${colors[1][0]}, ${colors[1][1]}, ${colors[1][2]})`
    : 'rgba(56, 189, 248, 0.7)'
  const fallbackBg = `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`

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
            <div className={styles.fsSourcePill}>{providerLabel}</div>
            <h1 className={styles.fsTrackName}>{track_name}</h1>
            <h2 className={styles.fsArtistName}>{artist_name}</h2>
          </div>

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
          <p className={styles.trackName}>{track_name}</p>
        </div>
        <p className={styles.artistName}>{artist_name}</p>
      </div>
    </div>
  )
}
