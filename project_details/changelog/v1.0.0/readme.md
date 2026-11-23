# v1.0.0 Release Walkthrough

## Summary
Version 1.0.0 marks a major architectural and visual milestone for WLEDashboard, elevating the interface from a personal utility dashboard into an enterprise grade lighting operations console. This release introduces the 12 column Bento Live Stage Dashboard, a neutral Corporate Clean default visual system with an opt in Card Glow and Perimeter Ring toggle, an application wide `Ctrl+K` Command and Knowledgebase Palette, a non obstructive editable 6 slot Quick Color Palette with shared Recent Custom Colors, optical LED diffuser bars synced strictly to device and stream power state, and full preservation of device control workflows including IP clipboard copy and web UI launch.

## What Is New & Improved

### 1. Bento Live Stage Dashboard Architecture
* Rebuilt the main Dashboard view around a 12 column Bento grid with responsive breakpoints (`span6` for promoted Hero cards, `span4` for standard controller tiles on desktop).
* Added a compact `Pin` and `Hero` toggle button on online device cards (persisted via local preferences) so operators can promote key controllers to 2x stage cards.
* Added a dedicated `BentoStripCard` hero panel (`span6`) displaying live DDP streaming status (`DDP 30 FPS` or `Stopped`), an animated 60 pixel canvas strip preview, proportional stitched controller labels with reverse indicators, and one click quick pattern switching across `comet`, `gradient`, `rainbow`, and `fire`.
* Added a 3 card bottom utility row (`BentoUtilityRow`) delivering real time **Fleet Telemetry** (`active/total` ratio, active LED count, estimated bus draw in Amperes, firmware health summary), **Quick Orchestration** (direct Timeline Play/Stop and Automation Schedule Run triggers), and **Synchronized Zones** (live Group toggles).

![Bento Live Stage Corporate Dashboard](screenshots/bento-dashboard-corporate.png)

### 2. Corporate Clean Visual System & Opt In Glow Setting
* Tightened global design tokens, corner radii (`5px`, `7px`, `10px`), monospace telemetry kickers, neutral sidebar active indicators with a crisp left rail, neutral slider tracks, and restrained header actions.
* Added an **Appearance & Command Palette** section in Settings containing **Card Background Gradient & Color Perimeter Ring** (disabled by default for neutral enterprise surfaces; toggles active device perimeter border tinting and radial ambient background washes on demand across Device Cards, Group Cards, and the Virtual Strip Hero Card).
* Preserved and refined the blurred `Unreachable` offline overlay (`backdrop-filter: blur(2.5px)`) with `.topBar` CSS layering guaranteed above the blur veil so controller names remain sharp and identifiable while offline controls stay dimmed.

![Corporate Clean Appearance and Command Settings](screenshots/settings-appearance-command.png)

### 3. Global `Ctrl+K` Command & Knowledgebase Palette
* Added a global `CommandPalette` mounted at application shell level (`Ctrl+K` / `Cmd+K` shortcut, plus topbar and sidebar search triggers) with full keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`).
* Implemented deterministic search ranking in `commandPalette.js` so live hardware controls (`Quick Actions`, `Devices`, `Virtual Strips`, `Studio Timelines`, `Pages`) always rank ahead of documentation matches.
* Indexed all 11 built in Guides & Docs entries under a clearly badged `DOCS` section linking directly to `/guides?topic=...`.
* Added a `?` query prefix filter to search Knowledgebase guides directly on demand, plus a synchronized **Include Knowledgebase (Guides & Docs) in Ctrl+K Search** setting mirrored in both Settings and the modal header toggle pill.

![Global Command and Knowledgebase Palette](screenshots/command-palette-ctrl-k.png)

### 4. Editable 6 Slot Quick Color Palette & Shared Recent Custom Colors
* Redesigned `ColorPickerCompact` into a compact, zero bloat row of 6 customizable quick select swatches alongside a single `+` button (which turns into a live color indicator dot when a device runs a custom hex outside the 6 presets).
* Clicking `+` or right clicking any swatch opens a portaled floating popover (`Color & Palette`) containing a native color picker, uppercase `#RRGGBB` input with `Apply`, **Recent Custom Colors** (last 5 custom colors shared globally across all cards), inline 6 slot palette customization across all cards, and a **Reset Palette** button mirrored in Settings.

![Editable Quick Color Palette and Recent Custom Colors](screenshots/color-palette-popover.png)

### 5. Optical LED Diffuser Bars & Complete Power Synchronization
* Replaced flat bar strips on device cards with recessed canvas `DeviceOpticalBar` wells governed by **Show Live Pixel Canvases on Cards** in Settings.
* Synchronized Dashboard **All Off** (`handleMasterPower`) and `Ctrl+K` master off actions so powering down controllers also stops active Virtual Strips and running Studio timelines, turning representative LED bars dark (`#151821`) and clearing active Virtual Strip perimeter rings and ambient washes back to neutral immediately.
* Preserved full `DeviceCard` functionality including `IpChip` (`Open in New Tab`, `Copy IP Address`, configurable default click behavior, `Ctrl/Cmd+Click`), interactive `Sync` and `Weather` toggles, multi segment drawers, inline LED count/density/effect editors, context menus, and drag and drop manual sorting.

## Verification
* Unit test suite (`npm test`): 232 / 232 tests passing (132 API tests + 100 Web tests, 0 failures), including new test coverage in `colorPalette.test.js` and `commandPalette.test.js`.
* Production Vite build (`npm run build`): 765 modules transformed cleanly into `apps/web/dist` in 6.60s.
* Headless Playwright verification against an isolated production API + UI instance (`Demo Mode` enabled with active Virtual Strip playback at 1440x900) confirmed Corporate Clean defaults, Hero pinning, blurred offline card layering (`topBar` above `offlineOverlay`), custom hex persistence to Recent Custom Colors, slot customization and palette reset, restored `IpChip` clipboard/open actions, `Card Glow & Ring` toggle behavior, synchronized `All Off` strip stoppage, and `Ctrl+K` hardware first ranking with `?` prefix Knowledgebase routing, with zero console or page errors.
* Fork surveillance audit (`node project_details/playbooks/scan_forks.cjs`): 0 unauthorized commits ahead across all 3 tracked forks.

## Operational Notes
* Upgrading to v1.0.0 requires no destructive database changes and preserves all existing controllers, groups, automations, spatial layouts, presets, and studio assets.
* Workspace preferences (`Card Background Gradient & Color Perimeter Ring`, `Show Live Pixel Canvases on Cards`, custom 6 slot quick palette, shared recent custom colors, pinned Hero cards, and `Ctrl+K` Knowledgebase indexing) persist seamlessly per browser via local storage.
* Docker deployments can upgrade in place with `docker compose pull && docker compose up -d`.
* Proxmox LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
