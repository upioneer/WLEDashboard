# v1.1.2 Release Walkthrough

## Summary
Version 1.1.2 delivers a comprehensive bugfix and security hardening pass across the backend API, frontend web application, and Home Assistant integration, alongside non breaking dependency security patches and expanded regression test coverage. Remaining performance, packaging, and feature suggestions from the audit are tracked in `project_details/todo.md`.

## What Is Fixed & Improved

### 1. Backend Data Integrity & Security (`apps/api`)
* Replaced `INSERT OR REPLACE` with `INSERT ... ON CONFLICT DO UPDATE` across all 19 backup tables in `configService.js` so merge and selective restores no longer trigger `ON DELETE CASCADE` on group memberships or `ON DELETE SET NULL` on spatial anchors and matrices.
* Added default secret redaction on `GET /api/config/export` (with opt in `?include_secrets=1`) and post import runtime reload to halt active timelines and strips and refresh device polling.
* Fixed MCP SSE `POST /api/mcp/messages` stream handling by calling `reply.hijack()` before transport writes and passing `req.body` as `parsedBody`.
* Hardened `urlSecurityService.js` against IPv4 mapped IPv6 hex bypasses, DNS rebinding, and oversized chunked responses; added positive spacing checks and `MAX_POINTS` bounds in `studioObjects.js`.
* Enforced IPv4, pixel count (`<= 4096`), and local or registered target validation on audio and matrix DDP relay routes; added single use cryptographic CSRF state validation to Spotify OAuth; removed duplicate multipart upload fields and fixed truncation checks on OTA firmware uploads; added `POST /api/devices/scan` and demo mode effects handling.
* Locked down ACP `fleet-diagnostics` to strictly read only queries; added 5 attempt pairing lockout, `timingSafeEqual` verification, persisted update offsets, and combined timeout signals to Telegram polling.
* Hardened server networking and lifecycle: gated `trustProxy` via `TRUST_PROXY`, preserved 404 JSON on `/api/*`, added `/ws` heartbeat and error cleanup, added SQLite `busy_timeout = 5000`, and unified graceful shutdown across pollers, WLED WebSockets, MQTT, weather, media sync, and SQLite.
* Fixed overlapping timer and socket leaks across `ddpService.js`, `stripPlayer.js`, `automationService.js`, `wledWsService.js`, `mqttService.js`, `deviceService.js`, `weatherService.js`, `spotifyService.js`, `mediaSyncService.js`, and `discoveryService.js`, plus nullable anchor unlinking, demo mode group and room resolution, factory reset defaults, `limit` clamping, and Phase A command leftover parsing.

### 2. Frontend & UX Fixes (`apps/web`)
* Fixed infinite `requestAnimationFrame` leak in `spring.js` after springs settle (and cancelled active RAF on `snap()`) and moved `Toggle` spring updates into `useEffect`.
* Fixed timeline playback target payloads, `animation_id` matching, `stopAnimation` body shape, and schedule `trigger_value` display in `BentoUtilityRow`, `CommandPalette`, and `api.js`.
* Fixed `SpatialCanvas` per render `BoxGeometry` leak, `TransformControls` dependency arrays, settings fetch error fallback, cursor unmount cleanup, and `SpatialView` immutable wizard updates.
* Fixed mobile PWA install modal sharing across `usePWAInstall` and `Settings`, `location` blur flushing, impure state updater cleanup, post restore Zustand store refresh, keyboard and touch cancel commits on `Slider`, HTTP LAN clipboard copy in `AdvancedView`, `AudioVisualizer` unmount and backpressure guards, service worker shell caching, `DeviceCard` command status checks and Identify unmount restore, scoped store rollbacks, safe markdown links in `ReleaseNotesModal`, and form or timer edge cases across Studio, Automation, Device Manager, SearchBar, GroupCard, and LocationMapPicker.

### 3. Home Assistant Integration (`custom_components/wledashboard`)
* Updated `manifest.json` `iot_class` to `local_polling` to match the coordinator polling interval.
* Guarded `liveState` reads against `None`, fixed `supported_color_modes` to `{ColorMode.RGB}`, removed the unsupported `LightEntityFeature.EFFECT` flag while safely wiring `ATTR_EFFECT` to `fx` and `fxName`.
* Fixed `apply_palette` to apply numeric palette IDs (`seg[0].pal`) or resolve custom palette hex colors instead of sending preset slots (`ps`), unregistered domain services on final entry unload, and backed the mDNS rescan button with `POST /api/devices/scan`.

### 4. Dependencies & Regression Tests
* Applied non breaking `npm audit fix` reducing production vulnerabilities from 28 down to 17; remaining major upgrades requiring breaking bumps are tracked in `project_details/todo.md`.
* Added regression suites in `apps/api/test/securityAndBugs.test.js` and `apps/web/src/lib/spring.test.js`.

## Verification
* **Unit Test Suite (`npm test`):** 260 / 260 tests passing (`@wledashboard/api`: 158 passed, 0 failed, 0 skipped; `@wledashboard/web`: 102 passed, 0 failed, 0 skipped).
* **Production Vite Build (`npm run build`):** Built cleanly into `apps/web/dist` at version `1.1.2`.
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.1.1 requires no database migrations or destructive schema changes.
* If your deployment relies on `X-Forwarded-For` behind a reverse proxy for rate limiting, set `TRUST_PROXY=true` in your environment.
* Config backups exported via `GET /api/config/export` now omit API tokens and integration secrets by default; pass `?include_secrets=1` when exporting a full credentialed backup.
* Docker deployments can upgrade with `docker compose pull && docker compose up -d`.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
