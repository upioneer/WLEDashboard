# v0.32.0 Release Walkthrough

## Summary
Version 0.32.0 is a major functional milestone introducing a universal Command Override Engine so manual selections always win over active Studio effects, Virtual Strips, and timelines. It also ships a real backend Studio Timeline Playback Engine, custom palette hardware push, Dashboard control depth upgrades (live effect names, searchable Effect Picker, multi segment drawers, master All On and All Off, and an actionable Compact List), Virtual Strips v2 with drag and drop member reordering and 12 patterns, richer Automations with Day of Week recurrence and solar offsets, and a broad reliability and Backup/Restore sweep.

## What Is New & Improved

### 1. Universal Command Override Engine & Core Bug Fixes
* Added a centralized backend Command Arbiter so any manual power, brightness, color, or effect command immediately yields running Virtual Strip DDP streams and Studio Timelines without restoring stale snapshots, automatically attaching `lor: 1` when exiting live DDP override.
* Standardized decisive solid color overrides (`fx: 0`, `fxName: 'Solid'`, `pal: 0`, `pl: -1`) across Dashboard Device Cards, Group Cards, Compact List, 3D Spatial View, MCP tools, MQTT bridge, Spotify Sync, and Weather Sync so previously active Studio effects, palettes, or playlists never mask manual color picks.
* Removed misplaced `lor: 0` flags from manual UI controls and wired external command eviction into the Studio sandbox so leaving Studio never reverts manual adjustments made elsewhere.
* Fixed optimistic segment wiping in Group commands and Demo Mode virtualization, microphone `MediaStream` cleanup on Audio Visualizer unmount, draw mode DDP stop cleanup on Matrix Editor unmount, WebSocket disconnect cleanup on device deletion, and immediate poller restart on device IP changes.
* Upgraded Backup/Restore (`schema_version` `0.32.0`, 19 tables across 8 selective restore categories) and Factory Reset to cover `virtual_strips`, `studio_objects`, marquee `kind` and `params_json`, matrix `serpentine`, and schedule recurrence fields.

### 2. Dashboard Control Depth
* Replaced raw `"Effect N"` labels and numeric effect inputs on Device Cards with resolved live WLED effect names (cached per controller `/effects` with Studio catalog fallback) and a searchable Effect Picker modal with live Speed and Intensity sliders plus a one click Reset to Solid action.
* Added an expandable per segment control drawer on multi segment controllers offering individual segment power toggles, brightness sliders, and solid color overrides.
* Added Dashboard header master **All On** and **All Off** controls for instant whole home toggling across online controllers.
* Upgraded the Compact List view with inline color pickers, resolved effect pills, and live brightness sliders on every row.

![Dashboard Searchable Effect Picker](project_details/changelog/v0.32.0/screenshots/dashboard-effect-picker.png)

![Actionable Compact List And Master Power Controls](project_details/changelog/v0.32.0/screenshots/dashboard-compact-list.png)

### 3. Live Studio Timeline Playback & Custom Palette Hardware Push
* Built a real backend Timeline Playback Engine (`GET /api/studio/animations/status`, `POST /api/studio/animations/:id/play`, `POST /api/studio/animations/stop`) with real time WebSocket `timeline_update` push, Device/Group/Virtual Strip target routing, looping support, and Command Arbiter preemption.
* Upgraded Timeline Animator with Live Hardware Playback controls, pinned `PixelStripCanvas` keyframe synchronization during scrubbing and preview, an inline keyframe editor (time, color, brightness, WLED effect, speed, intensity, optional strip override), and Update vs Save As New workflows.
* Fixed Studio keyframe Zod validation that previously stripped `fxName` and virtual strip override fields on save.
* Added direct Push to Hardware (Device or Group via WLED palette slot 5) to Palette Creator, and integrated saved Custom Palettes directly into the Preset Browser palette dropdown.

![Studio Live Timeline Animator And Inline Keyframe Editor](project_details/changelog/v0.32.0/screenshots/studio-timeline-live.png)

### 4. Virtual Strips v2
* Added drag and drop member reordering via sortable grip handles while preserving strict per device LED range bookends and per member direction reversal.
* Added **Edit Existing Virtual Strip**, real time hot swapping of pattern, color, speed, and direction while streaming (resolving a tick closure bug), WebSocket `strip_update` state sync, secondary color (`color2`) pickers, and Forward/Reverse direction controls.
* Expanded the Virtual Strip pattern catalog from 6 to 12 deterministic patterns: Solid, Chase, Wipe, Rainbow, Gradient, Theater Chase, Breathe, Comet, Scanner, Sparkle, Fire, and Twinkle.
* Added an animated 1D pattern preview canvas with vertical member stitch markers on every Virtual Strip card.

![Virtual Strips v2 With Live Preview And Drag Reordering](project_details/changelog/v0.32.0/screenshots/virtual-strips-v2.png)

### 5. Richer Automations & Scheduler Reliability
* Fixed the SQLite UTC timestamp comparison bug that caused active schedules to double fire within the same minute.
* Fixed Automation Zod validation schemas so Weather triggers, Virtual Strip targets, and Studio Timeline targets save cleanly.
* Added idempotent `migration_014` supporting Day of Week recurrence (`days_of_week`) and Sunrise/Sunset minute offsets (`offset_minutes` from negative 180 to positive 180 minutes).
* Upgraded Schedule and Routine editors to support Solid Color, named WLED Effects, WLED Preset IDs (1 to 250), Virtual Strips, and Studio Timelines, plus Up and Down routine step reordering.
* Replaced stray emojis on the Automation view with clean inline SVG trigger icons and upgraded schedule and routine cards to show human readable target names, day recurrence tags, and rich action summaries.

![Rich Schedule Editor With Solar Offsets And Active Days](project_details/changelog/v0.32.0/screenshots/automation-rich-schedules.png)

## Verification
* API test suite: 132/132 passing, including new coverage for Command Arbiter preemption (`lor: 1` injection without stale restore), live Virtual Strip hot swapping, all 12 strip patterns, Studio Timeline playback and preemption, single fire scheduler deduplication, Day of Week and solar offset evaluation, and 19 table Backup/Restore roundtrips.
* Web test suite: 92/92 passing, including `buildSolidColorPayload`, `buildEffectPayload`, deep `mergeLiveState`, `renderStripPreviewFrame` across all 12 patterns, and Virtual Strip drag reordering helpers.
* Production Vite build completed cleanly in 5.86s.
* Headless Playwright end to end verification confirmed Dashboard overrides and Effect Picker, Actionable Compact List, Studio Timeline and Custom Palette push, Virtual Strips v2 preview and Edit flows, Automation rich schedule and routine creation, and Settings Backup Categories with zero console or runtime errors.
* Fork surveillance audit (`npm run scan:forks`) reported 0 unauthorized commits ahead.

## Operational Notes
* Upgrading to v0.32.0 is non destructive. Idempotent `migration_014` adds `days_of_week` and `offset_minutes` columns to `schedules` with safe defaults for both fresh installs and upgraded volumes.
* Docker deployments can upgrade in place with `docker compose pull && docker compose up -d`.
* Proxmox LXC containers can upgrade from the host shell via `pct exec <CTID> -- update-wledashboard`.
* Unraid updates pull and recreate the container while preserving application data in `/app/data`.
