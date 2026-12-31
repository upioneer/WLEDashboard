# PROJECT BACKLOG (TODO)

## COMPLETED: PHASE 1 (Foundation)

* [x] Root npm workspace (package.json)
* [x] bump_version.ps1 script
* [x] API: Fastify server with CORS, rate limiting, WebSocket
* [x] API: SQLite schema with versioned migration runner
* [x] API: Device CRUD routes with Zod validation
* [x] API: Settings routes
* [x] API: mDNS device discovery (bonjour-service)
* [x] API: WLED polling engine with miss-counting and offline detection
* [x] API: WLED command proxy with debounce
* [x] API: WebSocket live state push to frontend
* [x] Web: Vite + React 19 scaffold
* [x] Web: Full CSS design system (tokens, typography, reset, utilities)
* [x] Web: Custom spring physics engine (6 presets, useSpring, useSpringGroup, usePresence, useGestureDrag)
* [x] Web: Color utilities (HSL/RGB/Hex/WLED conversions, glow, blend)
* [x] Web: API client (all endpoints)
* [x] Web: Zustand device store with optimistic updates
* [x] Web: Zustand UI store (sidebar, toasts, modals, header accent)
* [x] Web: WebSocket hook with exponential backoff reconnection
* [x] Web: Button component (4 variants, spring press)
* [x] Web: Toggle component (bouncy spring knob)
* [x] Web: Slider component (dynamic color fill + glow)
* [x] Web: ColorPickerCompact (inline HSL strip)
* [x] Web: SegmentBar (proportional segment color blocks)
* [x] Web: DeviceCard (full device control surface)
* [x] Web: Sidebar (5 nav destinations, collapse, inline SVG icons)
* [x] Web: AppLayout (shell with accent bar)
* [x] Web: Dashboard view (grid, stats, skeleton, empty, error states)
* [x] Web: React Router (all 5 views, placeholder views for future phases)
* [x] Docker: Multi-stage Dockerfile
* [x] Docker: docker-compose.yml (host networking for mDNS)
* [x] Playbooks: dev.md

## COMPLETED: PHASE 2 (Control Depth)

* [x] Toast notification component and system
* [x] Device card context menu (right-click / dots menu: rename, identify, copy IP, remove)
* [x] Device Manager view (`/devices` route with full device CRUD)
* [x] Settings view (`/settings` route with persisted polling/scan intervals)
* [x] Search and filter bar (by name, IP, online/offline status)
* [x] Device reorder with dnd-kit drag-and-drop
* [x] Auto-enrichment of MAC, firmware version, and LED count on first poll
* [x] Playwright screenshot and functional testing automation (`test-v0.2.0.js`)
* [x] pino-pretty devDependency and production transport guard


## COMPLETED: PHASE 3 (Organization)

* [x] Group types (zone, scene, sync, custom)
* [x] Group card component
* [x] Group management (create, edit, delete, nest)
* [x] Dashboard group clustering (devices vs groups mode)
* [x] JSON export/import for devices, groups, settings, and presets
* [x] Fastify Group & Config Backup APIs
* [x] 15/15 passing functional test suite and Playwright screenshot automation


## COMPLETED: PHASE 4 (Automation)

* [x] Schedule builder (fixed time, sunrise, sunset)
* [x] Sunrise/sunset support (suncalc integration)
* [x] Routine timeline builder (multi-step timeline with delay intervals)
* [x] Routine execution engine & 30s background scheduler loop
* [x] 17/17 passing functional test suite and Playwright screenshot automation


## COMPLETED: PHASE 5 (Spatial View)

* [x] Three.js & React Three Fiber WebGL 3D Canvas viewport
* [x] Spatial hierarchy CRUD & SQLite schema tables
* [x] Procedural 3D room geometry renderer with floor plans & wireframe walls
* [x] Real-time emissive LED light strip mesh rendering with live WLED color/brightness sync
* [x] Interactive floating quick-control light overlay
* [x] Spatial hierarchy side editor panel with device-to-anchor bindings
* [x] 9/9 passing functional test suite and Playwright screenshot automation

## COMPLETED: PHASE 6 (Studio)

* [x] Studio view layout & navigation tabs (Preset Browser, Timeline Animator, Palette Creator)
* [x] Live 60-pixel LED strip HTML5 Canvas simulator (`PixelStripCanvas.jsx`)
* [x] WLED built-in effect catalog browser with speed/intensity sliders and live device/group application
* [x] Timeline keyframe animation editor with playhead scrubber and SQLite persistence
* [x] Multi-stop gradient color palette designer with custom library storage
* [x] 7/7 passing functional test suite and Playwright screenshot automation

## COMPLETED: PHASE 7 (Polish)

* [x] Direct WLED 0.14+ real-time WebSocket state streaming client (`wledWsService.js`)
* [x] WCAG 2.1 AA accessibility audit and keyboard focus/ARIA live region polish
* [x] Tauri native desktop app packaging scaffold (`tauri.conf.json`, `Cargo.toml`)
* [x] Operational user guide, deployment manual, and playbook documentation (`user_guide.md`)
* [x] 4/4 passing functional test suite and Playwright screenshot automation

## COMPLETED: PHASE 8 (HA MQTT Bridge, Audio DDP, 2D Matrix)

* [x] Home Assistant & MQTT Integration Bridge with auto-discovery and bi-directional control (`mqttService.js` & `routes/mqtt.js`)
* [x] Real-time audio-reactive Web Audio FFT frequency visualizer with 40 FPS DDP UDP streaming (`AudioVisualizer.jsx` & `audioService.js`)
* [x] 2D LED Matrix Canvas editor with pixel tools, multi-size support, and SQLite drawing library storage (`MatrixEditor.jsx` & `matrixService.js`)
* [x] 7/7 passing functional test suite and Playwright screenshot automation

## COMPLETED: PHASE 9 (Release Candidate / Beta v0.9.0)

* [x] Modal overlay z-index layering fix (`z-index: 100000`) and Drei Html zIndexRange scoping (`[10, 0]`)
* [x] Interactive floating room card controls fix (`sendCommand` parameter resolution & `onPointerDown` event propagation guard)
* [x] 3D Navigation Controls Legend overlay component added to Spatial View canvas
* [x] Panel widening (440px), single-line Edit Room button formatting, and text truncation polish
* [x] Automated Playwright test playbooks & screenshot generation (`screenshot-v0.9.0.js`)

## COMPLETED: PHASE 10 (Virtual Scrolling & 3D Setup Wizard)

* [x] Implement Virtual Scrolling for the Dashboard (handling 100+ devices)
* [x] Implement the Setup Wizard for the 3D Procedural Layout Engine

## COMPLETED: PHASE 11 (AI Control & Media Sync)

* [x] Fastify MCP (Model Context Protocol) / ACP Server integration
* [x] Expose MCP tools (`get_devices`, `set_state`, `apply_palette`) for AI Natural Language Control
* [x] Spotify "Now Playing" API OAuth & Webhook integration
* [x] Real-time album art dominant color extraction (via `node-vibrant`) and WLED palette application

## PLANNED: PHASE 12 (Weather & Community Hub)

* [x] Dynamic Weather Sync (OpenWeatherMap API, Live Status Widget, Condition Simulator, and Automation Triggers)
* [ ] Pixel Art & Preset Community Hub

## PLANNED: PHASE 13 (Autonomous Container Upgrades & Ephemeral Swapper Protocol)

* [ ] Native Node.js Docker Engine API client communicating via Unix domain socket (`/var/run/docker.sock`)
* [ ] Ephemeral Swapper Protocol service (`apps/api/src/services/dockerSwapperService.js`) to decouple updater execution from retiring container
* [ ] Capability detection endpoint (`GET /api/system/upgrade-capabilities`) supporting 3 operational tiers (Socket, Volume Trigger File, Manual Guided Fallback)
* [ ] Strict volume preservation enforcement (`v=false`) on container deletion to guarantee persistent SQLite databases are never purged
* [ ] Settings view 1 click in app update button with confirmation modal and live reconnection health check
* [ ] Semi autonomous host trigger file watcher (`/app/data/.update_trigger`) for restricted container environments without socket mounts

## COMPLETED: PHASE 14 (Full Global Backup & Restore)

* [x] Expand `configService.js` (`exportConfig` / `importConfig`) to cover all 17 SQLite tables (`devices`, `groups`, `group_members`, `group_children`, `settings`, `presets`, `schedules`, `routines`, `routine_steps`, `dwellings`, `floors`, `rooms`, `anchors`, `animations`, `palettes`, `matrices`, `matrix_drawings`)
* [x] Bump export schema version identifier to match current app release (`0.22.0`)
* [x] Settings view Backup & Restore section with 1 click JSON download trigger (`GET /api/config/export`) and file picker upload trigger (`POST /api/config/import`) with merge vs replace mode toggle
* [x] Import validation: schema version compatibility check ("Backup is vX.Y.Z and you are currently on vA.B.C"), pre import row count preview grid, and post import success confirmation toast

## COMPLETED: PHASE 15 (Selective and Granular Backup Restore)

* [x] Granular module opt in checkboxes in the restore preview modal allowing users to selectively deploy specific subsets of backup data (such as devices only, devices and groups, spatial layouts only, routines and automations, or studio palettes)
* [x] Dependency graph validator ensuring parent references (such as groups referencing devices, or anchors referencing rooms and devices) remain coherent during partial restore operations
* [x] Selective Merge and Replace execution modes scoped down to user selected data categories without touching unselected tables

## FUTURE BACKLOG (Rainy Day)

* [x] Consider user preference toggle in Settings / Spatial View to swap mouse button actions (Left Click Pan vs Right Click Rotate)
* [ ] PixelForge support and integration for 2D matrix art and animated GIF assets
* [ ] Robust WLED strip segment control mastered on the dashboard
* [ ] Segment control in the 3D spatial visualizer with declared bend angles at specified pixel counts
* [x] Proxmox VE Helper Script for 1 click LXC automated container deployment
* [ ] GhostPoly inspired procedural blueprint to 3D room spatial mesh extrusion
* [x] Unraid deployment support (Community Applications template + install/unraid guide + compose yml), mirroring TrueNAS helper approach. Yml must carry commented bridge vs host guidance inline. All Unraid docs (install readme, inbuilt Guides, docs) must cover bridge limitations and host/br0 workarounds. Repo side complete; Community Applications listing submission is an external PR and still pending, same as TrueNAS
* [ ] NEXT RELEASE: submit Unraid Community Applications template PR to the official channel and track reviewer feedback
* [ ] NEXT RELEASE: submit Proxmox VE helper script PR to the official channel and track reviewer feedback
* [ ] LATER: affiliate product links on blueprint shopping lists (disclosed, health checked), once the list format survives real builds
* [x] Dashboard clock display showing current time/date (sidebar footer chip, shipped v0.25.1)
* [x] Time sync: decided by design, host driven (Docker/Proxmox/Unraid NTP), documented in Guides, no in-app NTP or manual entry
* [x] Automation time source policy: decided by design, server local time only, surfaced via sidebar clock plus Settings readout (no source switch; schedule timezone selector deferred for lack of demand)
* [ ] DEEP BACKLOG: import WLED firmware segments as first class entities (GH #3 closed as not immediately entertained; a read only mirror or partial happy medium may be worth scoping later)
* [x] Studio marquee maker: text input plus color/theme, speed, and standard/custom matrix sizes with live preview and DDP push (friendly wedge before word clock). Row support: user selectable row count with maxRows = floor((H - 2) / 6) at 3x5 font (6px pitch) as shipped, even buffer distribution, per row text inputs and per row colors; variable fonts later (shipped v0.26.0)
* [ ] Studio word clock designer: letter grid plus time grammar packs with live preview and DDP push to stock WLED matrices (clean room rewrite inspired by the MIT word clock usermod, no firmware flash required)
* [ ] Buzzer control surface plus automation action: detect buzzer API capable devices, sound picker with test/stop, routine and schedule chime actions with quiet hours (requires user flashed buzzer build; ship with setup guide)

## PLANNED: PERFORMANCE IMPROVEMENTS

* [x] Route level `React.lazy` code splitting for `SpatialView` and Studio tabs to cut initial bundle size
* [x] Granular Zustand selectors and `React.memo` on `DeviceCard` plus throttled WebSocket state batching to eliminate fleet wide re render cascades
* [ ] Rewrite 2D Matrix Editor grid onto an HTML5 `<canvas>` element instead of hundreds of individual DOM cells
* [x] Server side TTL cache for GitHub latest WLED firmware release checks (avoid per browser rate limits)
* [x] Debounce Studio speed and intensity slider commands while scrubbing live devices
* [x] Zero allocation 30 FPS DDP streaming loop with cached Virtual Strip member metadata
* [x] Consolidate device polling to a single `/json` request with fallback and reduce per poll SQLite `last_seen_at` write churn
* [x] Cache extracted RGB arrays only inside `mediaSyncService` `paletteCache` to shrink heap footprint

## PLANNED: INFRASTRUCTURE, PACKAGING & DEPENDENCY HYGIENE

* [x] Remove legacy broken `apps/docker/` scaffold
* [x] Harden root `Dockerfile` with a non root user, explicit `HEALTHCHECK`, and a complete `.dockerignore`
* [ ] Add multi architecture `linux/amd64` and `linux/arm64` Docker builds in `.github/workflows/docker-publish.yml`
* [x] Add pull request CI workflow running `npm test` and `npm run build`
* [ ] Align dev port to `8301` across `docker-compose.yml` and Vite proxy configuration
* [x] Prune unused dependencies (`@tanstack/react-query`) from workspace manifests
* [ ] Decide whether to finish or remove the `src-tauri` desktop packaging scaffold and empty placeholder folders
* [ ] Plan major dependency upgrades to clear remaining `npm audit` findings (`@fastify/static@11`, `fastify@5.12.10`, `zod@4`, `uuid@14`, `vite@8`, `react-router-dom@7.18.8`, `node-vibrant`)

## PLANNED: FEATURE FINISHING & NEW CAPABILITIES

* [x] Add `MobileNav` navigation parity for Virtual Strips and Advanced Mode views
* [ ] Implement True Sync Groups so grouped devices mirror state changes bidirectionally
* [ ] Virtual Strips v2: auto stop duration timer, per member fallback behaviors, and 2D matrix spanning
* [ ] Home Assistant and MQTT v1.2 parity: expose Virtual Strips and Media Sync entities, fetch `effect_list` so `LightEntityFeature.EFFECT` can be re enabled cleanly, and redact MQTT broker credentials in status responses
* [ ] Automation Engine v2: webhook trigger endpoints, state condition guards, and holiday calendar dates
* [ ] Lightweight `apps/cli` companion tool for headless fleet control and scripting
* [x] Dashboard card LED density visualization in `DeviceOpticalBar` (distinct diode pitch and optical bleed for 30/m, 60/m, 96/m, and 144/m, plus seamless diffused COB bars at 160/m and above)
* [x] Dashboard card live effect and palette animations via shared `effectSimulator` module with card palette selector and COB density picker options
* [x] Settings quick search bar filtering all 17 sections and auto selecting matching Media Sync tabs
* [x] Custom Background Wallpaper uploader (PNG, JPEG, WEBP, GIF) with Fill, Fit, Stretch, Center, and Tile modes plus alignment, opacity, and blur controls

## PLANNED: MULTI PLATFORM LIGHTING SUPPORT

### Phase 1: Device Provider Abstraction & Capability Model
* [ ] Introduce modular `apps/api/src/providers/` driver registry with `wled` as default provider plus `provider` and `provider_meta_json` columns on `devices`
* [ ] Define normalized per device capability flags (`power`, `brightness`, `rgb`, `cct`, `segments`, `effects`, `streaming`, `ota`) so Dashboard cards, Groups, 3D Spatial View, Automation, Media Sync, Weather Sync, Telegram, and MCP/ACP adapt automatically
* [ ] Maintain a live Multi Platform Lighting Support guide in `apps/web/src/views/Guides/guidesData.js`, `project_details/playbooks/user_guide.md`, and `README.md` with a capability matrix documenting setup, supported features, and platform limitations as each provider ships

### Phase 2: Native High Fit Local Providers
* [ ] Philips Hue provider: local `CLIP API v2` HTTPS REST plus Server Sent Events push state, mDNS discovery, Bridge button pairing flow in Settings, and optional Entertainment API DTLS streaming (update docs with Bridge pairing, Zigbee mesh benefits, and Entertainment area prerequisites)
* [ ] LIFX provider: hub free native LAN UDP port `56700`, `GetService` discovery, individual bulbs plus native `SetColorZones` multi zone strip control (update docs with broadcast discovery notes and multi zone streaming usage)
* [ ] Govee LAN provider: hub free UDP JSON ports `4001`, `4002`, and `4003` for power, brightness, RGB, and CCT (update docs explicitly calling out manual LAN Control opt in inside the Govee app, model variability, and official local segment and streaming limitations)

### Phase 3: Extended Addressable & Universal Ecosystems
* [ ] Nanoleaf OpenAPI provider: local HTTP port `16021` plus UDP `extControl` panel streaming and mDNS pairing (update docs with physical button pairing and panel layout notes)
* [ ] Home Assistant `light.*` entity bridge provider: reuse existing HA connection settings to bring HA managed lights into WLEDashboard groups, spatial view, and sync engines (update docs with token scope and polling latency expectations)
* [ ] Matter controller provider via `matter.js`: `OnOff`, `LevelControl`, and `ColorControl` clusters over local IPv6/UDP with PIN/QR or multi admin commissioning (update docs with commissioning prerequisites and cluster limitations)
* [ ] Optional Twinkly local provider: UDP port `5555` discovery, HTTP challenge response authentication, and realtime frame streaming (update docs noting unofficial reverse engineered protocol caveats)

## PLANNED: MUSIC ASSISTANT INTEGRATION & LIGHTING DIRECTOR

### Phase 1: Music Assistant Native Integration
* [x] Native Music Assistant WebSocket client (`/ws` on port `8095` with bearer token auth) and REST `/api` helper integrated as a first class provider in `mediaSyncService.js` alongside Spotify, Home Assistant, Last.fm, ListenBrainz, and Webhook
* [x] Real time `player_updated` and `queue_updated` event ingestion tracking `elapsed_time`, playback state, album art via `/imageproxy`, and next track queue lookahead
* [x] Player discovery (`players/all`, `player_queues/all`), per player WLED group or room target mapping, and Settings UI configuration card with connection test and player selector
* [x] Per player audio latency offset calibration (milliseconds) plus quick phase nudge controls (minus and plus ms buttons in UI) to align light cues with speaker buffering (AirPlay, Sonos, Cast, Snapcast)

### Phase 2: Track Intelligence & Crate Analyzer
* [x] Persistent SQLite `track_analysis` cache keyed by ISRC, normalized `artist::title`, or local file fingerprint storing BPM, beatgrid downbeats, musical key and mode (Camelot wheel), bar energy curve, and structural sections (intro, verse, buildup, drop, breakdown, outro)
* [x] Tier 1 local audio deep analysis worker (native WAV PCM decoder plus optional FFmpeg decode for MP3, FLAC, M4A, OGG, and OPUS) to batch analyze local music libraries and Music Assistant queue lookahead tracks
* [x] Tier 2 metadata lookup fallback for streaming tracks (Spotify and Music Assistant cloud providers) resolving track metadata against third party BPM, key, and energy APIs combined with `node-vibrant` album art palettes plus manual BPM, Tap Tempo, key, and beat offset overrides

### Phase 3: Lighting Director Choreography Engine
* [ ] Unified calibrated beat clock driven by either Music Assistant or Spotify playback state
* [ ] DMX inspired fixture roles per device or group (`ambient_wash`, `accent`, `blinder`, `sweep`) so high energy drops punch accents while ambient washes transition smoothly
* [ ] Selectable Director Styles (`Chill Lounge`, `Groove`, `Club`, `Spatial Sweep`) driving BPM scaled WLED JSON effects, key matched palettes, 30 FPS DDP Virtual Strip sweeps, and 3D room anchor choreography
* [ ] Optional export of generated track cue sheets into Studio Timeline Editor so favorite tracks can be hand customized and saved
* [ ] Dedicated Music and Lighting Director sidebar workspace (housing Music Assistant playlist crate selection, live beatgrid and section monitor, fixture role assignment, and Director Styles while keeping credentials and server setup inside Settings)

### Phase 4: Sendspin Direct Audio Sync (Stretch)
* [ ] Lightweight Music Assistant Sendspin audio receiver allowing headless server side audio reception for automatic zero drift beat phase locking and browser free live FFT reactive overlays

### Documentation & Support Matrix
* [ ] Document Music Assistant setup, token generation, player latency calibration, local versus streaming analysis capabilities, and limitations in `apps/web/src/views/Guides/guidesData.js`, `project_details/playbooks/user_guide.md`, and `README.md` as each phase ships

