# v1.2.0 Release Walkthrough

## Summary
Version 1.2.0 delivers live animated effect and palette previews directly on Dashboard device cards, physical LED density and seamless COB strip rendering, a card level Color Palette selector, sharpened architectural border radii across the UI, frontend and backend performance upgrades, and hardened Docker and pull request CI workflows.

## Visual Highlights

![Dashboard Live Effects and COB Density](screenshots/dashboard-live-effects.png)

![Card Effect and Palette Picker](screenshots/card-effect-palette-picker.png)

## What Is New & Improved

### 1. Dashboard Card Live Effect & Palette Animations
* Extracted all 50 authentic WLED effect simulations and built in palette sampling (`0..19`, including Set Colors, Rivendell, Breeze, Ocean Breeze, and Atlantic) from `PixelStripCanvas.jsx` into a shared, pure, DOM free module (`apps/web/src/lib/effectSimulator.js`).
* Added firmware effect name normalization and aliases (including Scanner, Theater Chase, Fire Flicker, Fireworks 1D, and Aurora) plus proportional multi segment pixel allocation via `allocateSegmentPixels`.
* Upgraded `DeviceOpticalBar.jsx` and `DeviceCard.jsx` to animate non Solid effects live with per segment `effectName`, `pal`, `sx`, `ix`, and `col` state, while honoring `IntersectionObserver` offscreen pausing, a 30 FPS cap, `showLiveCanvases`, and `prefers-reduced-motion` static pattern snapshots.
* Refactored `PixelStripCanvas.jsx` to consume the shared simulator with delta timing so Studio and Dashboard remain consistent with zero duplicated logic.

### 2. Physical LED Density & Seamless COB Bar Visualization
* Added `apps/web/src/lib/opticalDensity.js` to calculate realistic diode pitch, PCB gaps, and optical bleed from physical LED density (`30/m`, `60/m`, `96/m`, and `144/m`).
* Added seamless continuous diffused bar rendering with a luminance core masked to lit regions for COB strips (`>= 160/m`).
* Added `320 LEDs/m (COB)` and `480 LEDs/m (COB)` options to both the Device Card LED density picker and the 3D Spatial View anchor density picker.

### 3. Card Effect Picker Palette Selector
* Exported `WLED_DEFAULT_PALETTES` (`0..19`) and added a live Color Palette dropdown inside the Device Card Effect Picker modal alongside Speed and Intensity.
* Selecting a palette previews live on the card optical bar and dispatches `seg[0].pal` immediately.

### 4. Sharpened Architectural Border Radii
* Tightened global design tokens in `apps/web/src/index.css` (`--radius-xs` through `--radius-xl`, plus `--radius-sm`, `--radius-md`, and `--radius-pill`).
* Aligned 13 CSS modules across cards, panels, modals, optical wells, chips, and badges to a sharper corner profile while keeping circular controls round.

### 5. Frontend Performance & Mobile Navigation Parity
* Added route level `React.lazy` code splitting in `router.jsx` and tab level lazy loading in `StudioView.jsx`, removing the empty `query` bundle chunk.
* Added granular Zustand selectors and `React.memo` on `DeviceCard` and `SortableCard`, plus RAF coalesced WebSocket state batching via `patchLiveStatesBatch()` in `deviceStore.js`.
* Debounced Effect Speed and Intensity sliders in `PresetBrowser.jsx` and `DeviceCard.jsx` during live drags.
* Added `Virtual Strips` and conditional `Advanced` links to `MobileNav.jsx` for navigation parity.

### 6. Backend Performance Optimizations
* Added a 6 hour server side TTL cache with in flight deduplication and stale fallback for upstream WLED GitHub release checks (`GET /api/system/wled-latest`), wired through `systemApi` and `deviceStore.js`.
* Slimmed `mediaSyncService.js` `paletteCache` to store only extracted RGB arrays and artwork metadata instead of retaining up to 200 raw image buffers in memory.
* Consolidated `fetchDeviceState()` to prefer a single `/json` request with fallback to parallel `/json/state` and `/json/info`, and throttled steady state `last_seen_at` SQLite writes to 60 second intervals.
* Added `sendDdpRgbBuffer()` in `ddpService.js` and updated `stripPlayer.js` to preallocate member metadata, RGB buffers, and reusable packet buffers outside the 30 FPS streaming tick.

### 7. Repository, CI & Docker Hardening
* Pruned unused `@tanstack/react-query` from `apps/web/package.json` and synchronized `package-lock.json`.
* Added pull request CI workflow `.github/workflows/ci.yml` running `npm ci`, `npm test`, and `npm run build` on pull requests targeting `master` and `main`.
* Removed the legacy `apps/docker/` directory, hardened the root `Dockerfile` with `su-exec` non root privilege dropping via `docker-entrypoint.sh` (LF line endings) and an explicit `HEALTHCHECK` against `/api/health`, and expanded `.dockerignore`.
* Updated `project_details/todo.md` with completed items and the phased multi platform lighting support roadmap.

## Verification
* **Version Bump (`./bump_version.ps1 1.2.0`):** Updated `package.json`, `apps/api/package.json`, `apps/web/package.json`, and `custom_components/wledashboard/manifest.json` to `1.2.0`.
* **Unit Test Suite (`npm test`):** 277 / 277 tests passing (`@wledashboard/api`: 163 passed, 0 failed; `@wledashboard/web`: 114 passed, 0 failed), including new suites `effectSimulator.test.js`, `opticalDensity.test.js`, `deviceStoreBatch.test.js`, and `perfQuickWins.test.js`.
* **Production Build (`npm run build`):** Verified clean Vite and workspace builds with zero errors.
* **Screenshots:** Captured in isolated Demo Mode via Playwright and verified visually (`dashboard-live-effects.png` and `card-effect-palette-picker.png`).
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.1.3 requires no database migrations or manual configuration changes.
* Docker deployments can upgrade with `docker compose pull && docker compose up -d`. The container entrypoint automatically ensures `/app/data` ownership before dropping privileges to the `node` user.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
