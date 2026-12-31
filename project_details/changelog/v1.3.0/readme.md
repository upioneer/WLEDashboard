# v1.3.0 Release Walkthrough

## Summary
Version 1.3.0 introduces native Music Assistant WebSocket integration (Phase 1), a local first Track Intelligence and Crate Analyzer DSP engine backed by SQLite (Phase 2), real time Settings quick search, and a custom Background Wallpaper uploader with full display controls.

## Visual Highlights

![Music Assistant and Crate Analyzer Settings](screenshots/settings-music-assistant-crate.png)

![Settings Search and Custom Wallpaper Controls](screenshots/settings-search-wallpaper.png)

## What Is New & Improved

### 1. Music Assistant Native Integration (Phase 1)
* Added `apps/api/src/services/musicAssistantService.js` implementing a native Music Assistant WebSocket client (`/ws`, port `8095`) with token authentication handshake, exponential backoff reconnect, ping and pong heartbeat, and HTTP `/api` fallback.
* Added real time `player_updated`, `queue_updated`, and `queue_time_updated` event tracking, `/imageproxy` artwork URL resolution, next track queue lookahead pre analysis, and per player WLED target group routing.
* Registered `musicassistant` as a first class provider in `mediaSyncService.js` (`Webhook > Music Assistant > Home Assistant > Spotify > Last.fm > ListenBrainz`) and enforced the HTTPS default plus Advanced Mode HTTP whitelist security policy.
* Fixed an async race in `recomputeAndBroadcast` (`recomputeSeq`) so slower artwork downloads cannot overwrite newer playback ticks or pause states.
* Added `GET /api/media/ma/players`, `POST /api/media/ma/test`, and `PATCH /api/media/latency` with per player latency offset calibration and quick phase nudge controls (`-25`, `-10`, `+10`, `+25` ms) inside both Settings and the fullscreen player overlay.

### 2. Track Intelligence & Crate Analyzer (Phase 2)
* Added SQLite `migration_015` creating the `track_analysis` table and `idx_track_analysis_isrc` index.
* Added `apps/api/src/services/trackAnalysisDsp.js` providing a zero dependency pure Node.js DSP engine with native WAV PCM and IEEE float decoding plus optional `ffmpeg` decoding for `.mp3`, `.flac`, `.m4a`, `.aac`, `.ogg`, and `.opus` files.
* Extracts BPM (`65..180`) with onset flux autocorrelation and beat one phase alignment, musical key and Camelot wheel code via Goertzel chromagram and Krumhansl Schmuckler templates, per bar energy curve, beatgrid downbeats, and structural sections (`intro`, `verse`, `buildup`, `drop`, `breakdown`, `outro`).
* Added `apps/api/src/services/trackAnalysisService.js` supporting Tier 2 external metadata fallback (ReccoBeats for Spotify track IDs and optional GetSongBPM API key), single file upload analysis, path traversal safe local library batch scanning, ISRC deduplication, and manual Tap Tempo, key, energy, and beat offset overrides protected from automatic overwrites.
* Raised the Fastify multipart upload limit to `32 MB` and added the Crate Analyzer tab in `Settings > Media Sync` (`MediaIntelPanels.jsx`), plus live BPM, Camelot key, and active section badges in `SpotifyPlayer.jsx`.

### 3. Settings Quick Search
* Added `apps/web/src/lib/settingsSearch.js` and a sticky search bar at the top of Settings filtering all 17 sections instantaneously with multi word matching, match count readout, `Escape` clearing, and empty state feedback.
* Automatically switches to the matching Media Sync provider tab when searching for keywords such as Music Assistant, Crate Analyzer, Spotify, Home Assistant, Last.fm, ListenBrainz, or Webhook.

### 4. Custom Background Wallpaper Uploader & Display Controls
* Added `POST`, `GET`, and `DELETE /api/settings/wallpaper` in `apps/api/src/routes/settings.js` with strict PNG, JPEG, WEBP, and GIF magic byte validation (10 MB cap) and server side storage in `DATA_DIR` so every LAN browser shares the uploaded wallpaper.
* Split Settings **Background & Ambiance** into a top level **Background Type** segmented toggle (`None`, `Pattern`, `Wallpaper`) so patterns and custom wallpapers each have clean dedicated options underneath.
* Added `WALLPAPER_FIT_MODES` (`Fill`, `Fit`, `Stretch`, `Center`, `Tile`), `WALLPAPER_POSITIONS` (`Center`, `Top`, `Bottom`, `Left`, `Right`), opacity (`5%` to `100%`), blur (`0px` to `24px`), and live preview rendering in `AmbientBackground.jsx`.

### 5. Security, Documentation & Agent Rules
* Added `media_ma_token` and `media_getsongbpm_api_key` to `SENSITIVE_SETTING_KEYS` in `configService.js` so default backup exports redact them.
* Updated `guidesData.js` (including the Home Assistant Ingress token workaround for `Error: Invalid client id`), `project_details/playbooks/user_guide.md`, and `project_details/todo.md` (tracking the planned Music and Lighting Director sidebar workspace under Phase 3).
* Updated `.agents/AGENTS.md` with automatic release screenshot capture and dev server shutdown protocols.

## Verification
* **Version Bump (`./bump_version.ps1 1.3.0`):** Updated `package.json`, `apps/api/package.json`, `apps/web/package.json`, and `custom_components/wledashboard/manifest.json` to `1.3.0`.
* **Unit Test Suite (`npm test`):** 294 / 294 tests passing (`@wledashboard/api`: 176 passed, 0 failed; `@wledashboard/web`: 118 passed, 0 failed), including new suites `musicAssistant.test.js`, `trackAnalysis.test.js`, `wallpaper.test.js`, and `settingsSearch.test.js`.
* **Production Build (`npm run build`):** Verified clean Vite build in 5.38s with zero errors.
* **Screenshots:** Captured in isolated Demo Mode via Playwright and verified visually (`settings-music-assistant-crate.png` and `settings-search-wallpaper.png`).
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.2.0 automatically applies idempotent SQLite `migration_015` to create `track_analysis` without affecting existing devices, groups, or settings.
* Docker deployments can upgrade with `docker compose pull && docker compose up -d`. To batch scan a local music folder for Crate Analyzer, mount your library directory into the container (for example `/music`) and configure that path in **Settings > Media Sync > Crate Analyzer**.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
