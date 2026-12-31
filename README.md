# WLEDashboard

<!-- [![GitHub Release](https://img.shields.io/github/v/release/upioneer/WLEDashboard?color=3b82f6&logo=github&label=Release)](https://github.com/upioneer/WLEDashboard/releases) -->
[![License: Proprietary](https://img.shields.io/badge/License-Proprietary-red)](LICENSE.md)
[![Docker Image](https://img.shields.io/badge/Docker-ghcr.io-2496ED?logo=docker&logoColor=white)](https://github.com/upioneer/WLEDashboard/pkgs/container/wledashboard)
[![Proxmox LXC](https://img.shields.io/badge/Proxmox-LXC%20Script-E57000?logo=proxmox&logoColor=white)](install/proxmox/README.md)
[![HACS Integration](https://img.shields.io/badge/HACS-Custom-41BDF5?logo=homeassistant&logoColor=white)](custom_components/wledashboard/)
[![Website](https://img.shields.io/badge/Website-wledashboard.com-8b5cf6?logo=googlechrome&logoColor=white)](https://wledashboard.com)

A high performance, local first control surface for WLED devices. Control 1 to 100+ LED controllers from a single responsive interface with spring physics animations, group management, and automatic mDNS network discovery.

> [!NOTE]
> **Default Port Relocation (v0.21.0+)**: Default application networking has moved from port `3001` to port `8301` to eliminate port collisions with common homelab services such as Z Wave JS UI, Grafana, and Uptime Kuma.
>
> * **New Deployments**: Access WLEDashboard directly at `http://<host-ip>:8301`.
> * **Existing / Upgrading Installations**: Update the `ports` mapping in your `docker-compose.yml` to `"8301:8301"`.
> * **Preserving Existing Port 3001 Bookmarks**: If you wish to retain existing browser bookmarks, Home Assistant dashboard links, or reverse proxy routes on port 3001, map host port 3001 to container port 8301 in your `docker-compose.yml`:
>   ```yaml
>   ports:
>     - "3001:8301"
>   ```

## UI Highlights

### Interactive Demo Mode

Explore the full dashboard, device controls, 3D spatial floorplans, and simulated OTA firmware updates in an in-memory virtualized hardware sandbox with zero physical microcontrollers attached.

![Interactive Demo Mode](project_details/changelog/v0.23.0/screenshots/demo_preview_dashboard.png)

### Virtual Sandbox & Safe Isolation

Safely evaluate features, test multi-room configurations, and flash virtual firmware with complete isolation. Real physical devices and database records remain hidden and untouched while exploring the sandbox.

![Demo Mode Activation Modal](project_details/changelog/v0.23.0/screenshots/demo_preview_modal.png)

### Dashboard

Orchestrate your WLED fleet from a 12 column Bento Live Stage designed for clarity and operational scale. Promote priority controllers to 2x Hero panels, monitor a live stitched Virtual Strip stream alongside Fleet Telemetry and synchronized Groups, inspect recessed optical LED diffuser bars, and manage controllers on clean neutral surfaces with blurred Unreachable states.

![WLEDashboard Main Dashboard](project_details/changelog/v1.0.0/screenshots/bento-dashboard-corporate.png)

### Live Effect Cards & LED Density

Watch non Solid WLED effects and palettes animate directly on every Dashboard card using the shared simulator engine. Physical strip density visually scales from spaced 30/m diodes through denser 60/m and 144/m strips up to seamless continuous COB diffuser bars at 320/m and 480/m.

![Dashboard Live Effects and COB Density](project_details/changelog/v1.2.0/screenshots/dashboard-live-effects.png)

### Card Effect & Palette Picker

Click any device card effect chip to search firmware effects, tune speed and intensity sliders with live debounced updates, and switch color palettes directly from the modal with instant visual preview on the card strip.

![Card Effect and Palette Picker](project_details/changelog/v1.2.0/screenshots/card-effect-palette-picker.png)

### Music Assistant & Crate Analyzer

Connect natively to Music Assistant over WebSocket for real time playback state, queue lookahead, per player WLED room routing, and audio latency phase nudge controls. Analyze tracks into a local SQLite crate for BPM, beatgrid downbeats, Camelot musical key, energy curve, and song sections.

![Music Assistant and Crate Analyzer Settings](project_details/changelog/v1.3.0/screenshots/settings-music-assistant-crate.png)

### Settings Search & Custom Wallpapers

Filter all 17 Settings sections instantly from a sticky search bar that jumps straight to matching Media Sync tabs. Upload a custom PNG, JPEG, WEBP, or GIF wallpaper shared across your LAN with Fill, Fit, Stretch, Center, and Tile modes plus alignment, opacity, and blur controls.

![Settings Search and Custom Wallpaper Controls](project_details/changelog/v1.3.0/screenshots/settings-search-wallpaper.png)

### Group Management

Organize devices into physical zones, synchronized scenes, and custom lighting clusters. Control group power, group brightness, and group colors simultaneously with automatic device command distribution.

![WLEDashboard Groups View](project_details/changelog/v0.31.0/screenshots/groups-flat.png)

### Group Editor Modal

Easily build and customize lighting groups with custom color palettes, group type classifications (Zone, Scene, Sync, Custom), device member selection, and nested child group clustering.

![Group Editor Modal](project_details/changelog/v0.18.0/screenshots/03-group-modal.png)

### Automation & Schedules

Automate lighting based on fixed times or astronomical sunrise/sunset triggers (`suncalc`). Build multi-step routine timelines with custom delay intervals between step actions.

![Automation & Schedules](project_details/changelog/v0.18.0/screenshots/04-automation-view.png)

### 3D Spatial Viewport

Experience your lighting in 3D space with Three.js and React Three Fiber. View procedural room geometries, wireframe wall bounds, and real-time emissive LED light strips that pulse and glow matching actual device color and brightness. Includes a stunning holographic Earth orbital sequence.

![3D Spatial Viewport](project_details/changelog/v0.23.0/screenshots/demo_preview_spatial.png)

### Studio 3D Objects Designer

Design custom 3D physical lighting installations across 8 geometric topologies including cone trees, rings, spheres, arches, and spirals. Preview real-time LED string routing, visualize muted structural scaffolding, and calculate accurate power injection and wire gauge requirements.

![Studio 3D Objects Designer](project_details/changelog/v0.25.0/screenshots/studio_3d_objects.png)

### Effect Studio & Preset Browser

Explore 50 authentic WLED effect simulations on a pinned live 60-pixel LED strip canvas, toggle between multi-column cards and compact dropdown/list view, design custom 2D matrix artwork with zoom and eraser controls, and compose multi-track keyframe timelines.

![Effect Studio and Preset Browser](project_details/changelog/v0.25.0/screenshots/studio_preset_list_view.png)

### How-To & Architecture Documentation Hub

In-depth documentation hub integrated directly into the application with interactive tables, mobile installation instructions, group synchronization mechanics, and Home Assistant setup guides.

![Documentation Hub](project_details/changelog/v0.18.0/screenshots/07-guides-docs.png)

### Mobile Progressive Web App (PWA)

Install WLEDashboard directly to your mobile home screen on iOS and Android for a seamless full-screen native experience without browser navigation bars or address controls.

![Mobile Progressive Web App](project_details/changelog/v0.18.0/screenshots/08-mobile-dashboard.png)

### Selective Backup Restore

Restore exactly what you need from any backup with per category opt in checkboxes covering devices, groups, presets, settings, automations, spatial layouts, and studio content. A dependency validator keeps parent references coherent by skipping orphaned child records automatically, in both merge and replace modes.

![Selective Backup Restore](project_details/changelog/v0.24.0/screenshots/settings-restore-scope.png)

### Sidebar Clock & Time Settings

Keep server time visible with a live clock in the sidebar footer, configurable in three styles and any display timezone. The Time & Clock settings section shows the server clock that drives schedules and automations, which follow the host NTP synchronized clock on every platform with no separate setup.

![Sidebar Clock & Time Settings](project_details/changelog/v0.25.1/screenshots/settings-time-clock.png)

### Studio Marquee Maker

Turn any LED matrix into a scrolling text sign with up to 10 rows of per row colored text in a crisp 3x5 pixel font, live scroll preview with speed and direction controls, serpentine wiring support for zigzag panels, one click DDP push to real controllers, and savable marquee presets that reload from the gallery.

![Studio Marquee Maker](project_details/changelog/v0.26.0/screenshots/studio_marquee_maker.png)

### Refresh State Control

Force a live state read past every cache with one click from any device card menu. The new refresh endpoint polls the controller directly and resyncs the dashboard, with honest feedback when a device is unreachable.

![Refresh State Control](project_details/changelog/v0.27.0/screenshots/dashboard-refresh.png)

### Saved Matrix Recall

Store reusable LED panels with size, target device, and serpentine wiring, then recall the whole setup in one click from the marquee tab. Saved matrices make pushing scrolling signs to known hardware instant, with honest unbound states when a device is removed.

![Saved Matrix Recall](project_details/changelog/v0.27.0/screenshots/studio-saved-matrix.png)

### Studio Instant Preview

Pick a device or group target once, then click any effect card, row, palette, color, or slider to preview it on real hardware immediately with no Apply step. The primary color rides along so lights match the simulator, Keep changes and Restore now live beside the picker with the sandboxed device names, and Reset preview reselects Solid while restoring every touched light.

![Studio Instant Preview](project_details/changelog/v0.29.0/screenshots/studio-immediate-apply.png)

### Alphabetical Effect Browser

Every effect card grid, compact row list, dropdown, palette, device, group, and timezone picker now sorts A to Z with natural number ordering, so Strip 2 lands before Strip 10 and large collections stay scannable.

![Alphabetical Effect Browser](project_details/changelog/v0.29.0/screenshots/studio-effects-sorted.png)

### Firmware Faithful Effect Simulations

The 60 pixel simulator now matches real WLED firmware behavior verified against upstream source. Dynamic renders stepped random rainbow confetti, Android shows its primary window over a palette gradient, Chase Random steps its background per sweep, and Running and Saw use exact wave counts.

![Firmware Faithful Effect Simulations](project_details/changelog/v0.29.0/screenshots/studio-dynamic-sim.png)

### 3D Objects Designer Refresh

The 3D Objects tab now speaks the same design language as the rest of the app, with standard cards, inputs, violet primary actions, and a spring Toggle for the structure guide, wrapped around the same live LED layout preview and power blueprint.

![3D Objects Designer Refresh](project_details/changelog/v0.29.0/screenshots/studio-objects-restyled.png)

### Ambient Background Patterns

Dress the whole dashboard shell in one of seven subtle ambient patterns, from Aurora glow to Matrix rain. Color follows a custom pick or live device and group state, motion respects reduced motion settings, and the treatment shows on every view including Studio.

![Ambient Background Patterns](project_details/changelog/v0.30.0/screenshots/dashboard-bg.png)

### Device Name Sync

Pull the friendly name stored on each WLED controller into the dashboard with one click. Select specific devices or sync them all from the new Settings section, with honest per device reporting when a controller is unreachable or returns an empty name.

![Device Name Sync](project_details/changelog/v0.30.0/screenshots/settings-names.png)

### Virtual Strips v2

Chain controllers into continuous 1D runs where 12 patterns travel smoothly from member to member over DDP. Reorder members with drag and drop grips, edit existing strips in place, hot swap colors and speed live while playing, toggle travel direction, and inspect stitched controller boundaries on an animated 1D preview bar.

![Virtual Strips v2](project_details/changelog/v0.32.0/screenshots/virtual-strips-v2.png)

### Dashboard Effect Picker & Multi Segment Controls

Device cards now display resolved live WLED effect names instead of raw numeric IDs and open a searchable Effect Picker with Speed and Intensity sliders plus a one click Reset to Solid override. Multi segment strips reveal an expandable per segment control drawer, and any manual color pick cleanly preempts active Studio effects, playlists, or DDP streams.

![Dashboard Searchable Effect Picker](project_details/changelog/v0.32.0/screenshots/dashboard-effect-picker.png)

### Actionable Compact List & Master Power Controls

Control an entire fleet at high density with Dashboard header All On and All Off master actions alongside an upgraded Compact List featuring inline color pickers, resolved effect pills, firmware update badges, power toggles, and live brightness sliders on every row.

![Actionable Compact List and Master Controls](project_details/changelog/v0.32.0/screenshots/dashboard-compact-list.png)

### Live Studio Timeline Playback

Compose and edit keyframes inline and play Studio timelines directly to real devices, groups, or Virtual Strips with optional looping, pinned simulator synchronization, and real time WebSocket playback status.

![Live Studio Timeline Playback](project_details/changelog/v0.32.0/screenshots/studio-timeline-live.png)

### Richer Automations & Solar Offsets

Build schedules and multi step routines targeting Solid Colors, named WLED Effects, WLED Preset IDs, Virtual Strips, or Studio Timelines. Configure Day of Week recurrence pills, Sunrise and Sunset minute offsets, Weather triggers, and Up and Down routine step reordering.

![Richer Automations and Schedule Editor](project_details/changelog/v0.32.0/screenshots/automation-rich-schedules.png)

### Global Command & Knowledgebase Palette

Press Ctrl+K anywhere in the application to jump directly to devices, toggle Virtual Strips, play Studio timelines, navigate routes, or query all 14 built in Knowledgebase guides. Operational commands always rank above documentation matches, and the modal toggle lets you include or exclude documentation results live.

![Global Command and Knowledgebase Palette](project_details/changelog/v1.0.0/screenshots/command-palette-ctrl-k.png)

### Editable Quick Color Palette & Recent Custom Colors

Keep device cards uncluttered with 6 customizable quick select swatches plus a single compact trigger opening a floating palette editor. Apply exact hex values, reuse up to 5 shared Recent Custom Colors across other cards, customize any global swatch slot, or reset back to defaults in one click.

![Editable Quick Color Palette and Recent Custom Colors](project_details/changelog/v1.0.0/screenshots/color-palette-popover.png)

### Corporate Clean Appearance & Command Settings

Switch between a restrained neutral corporate workspace or opt in live color perimeter rings and ambient card gradients inside Settings. Configure optical pixel strip animations, edit or reset the shared 6 slot card color palette, set IP chip click actions, and control Knowledgebase indexing for global search.

![Corporate Clean Appearance and Command Settings](project_details/changelog/v1.0.0/screenshots/settings-appearance-command.png)

### Multi Platform Media Sync

Synchronize real time album artwork color palettes across Spotify, Home Assistant Media Players (covering Apple Music AirPlay, Amazon Echo, Google Cast, Sonos, and TIDAL Connect), Last.fm, ListenBrainz, and an authenticated local Now Playing push webhook with priority arbitration and automatic HTTPS artwork fallback.

![Multi Platform Media Sync](project_details/changelog/v1.1.0/screenshots/settings-media-sync.png)

### Telegram Mobile Chat & AI Agents (MCP & ACP)

Control lights, groups, 3D spatial rooms, routines, and Virtual Strips from mobile using an outbound long polled Telegram bot with 6 digit pairing codes and Chat ID allowlists, or integrate AI assistants across 24 MCP tools and REST/SSE ACP agents.

![Telegram Mobile Chat and AI Agents](project_details/changelog/v1.1.0/screenshots/settings-telegram-agents.png)

### Outbound Media Security & HTTP Whitelist

Enforce HTTPS only outbound artwork and server fetches by default with SSRF protection, while granting Advanced Mode administrators an explicit origin allowlist under Diagnostics for trusted LAN HTTP endpoints.

![Outbound Media Security and HTTP Whitelist](project_details/changelog/v1.1.0/screenshots/advanced-http-whitelist.png)

### Expanded Media & Agent Documentation Hub

Browse step by step setup guides covering Multi Platform Media Sync platform routing, Telegram BotFather mobile pairing, and MCP and ACP endpoint automation directly inside the searchable Documentation Hub.

![Expanded Media and Agent Documentation Hub](project_details/changelog/v1.1.0/screenshots/guides-media-agents.png)

---

## Core Features

* **Local First Architecture**: SQLite storage with WAL journal mode. Zero cloud dependency, zero external account required, all data stays on your local network.
* **Automatic Device Discovery**: mDNS network scanning (`_wled._tcp`) automatically discovers WLED controllers on your local network and populates MAC addresses, firmware versions, and LED counts.
* **3D Spatial Viewport**: WebGL 3D canvas powered by Three.js & React Three Fiber. Render 3D floor plans, spatial light anchors, and real-time emissive light strip meshes.
* **Spring Physics Motion**: Dynamic damped harmonic oscillator spring engine drives interactive UI controls, toggle switches, hover elevations, and card transitions.
* **Group Management & Nesting**: Organize controllers into Zone, Scene, Sync, or Custom groups. Support for nested child groups and concurrent group command execution.
* **Automation & Schedules Engine**: Astronomical sunrise/sunset calculations (`suncalc`), time-based schedules, step-by-step routine timelines, and a 30s background scheduler loop.
* **Dashboard Group Clustering**: Instant toggle between individual device grid view and group cluster cards for high density setups.
* **JSON Configuration Backup**: Full export and import capabilities for backing up, restoring, or transferring dashboard state and device configurations.
* **Fastify & WebSocket Backend**: Fast Node.js API server with low latency WebSocket connection pushing live WLED state updates instantly to all connected clients.
* **Docker Ready**: Multi stage Docker container support with host networking for seamless local network mDNS multicast discovery.

---

## Architecture Overview

```
+-------------------------------------------------------------+
|                      WLEDashboard Web                       |
|   (Vite + React 19 + Zustand + Spring Physics Engine)       |
+------------------------------+------------------------------+
                               |
                               | HTTP / WebSocket
                               v
+-------------------------------------------------------------+
|                      WLEDashboard API                       |
|   (Fastify + SQLite WAL + mDNS Discovery + Polling Engine)  |
+------------------------------+------------------------------+
                               |
                               | LAN JSON API (/json/state)
                               v
+-------------------------------------------------------------+
|                     WLED Controllers                        |
|        [Device 1]       [Device 2]       [Device 3+]        |
+-------------------------------------------------------------+
```

---

## Deployment (Docker Compose)

WLEDashboard provides pre-built container images published to the GitHub Container Registry (`ghcr.io/upioneer/wledashboard:latest`). To ensure a consistent, zero-configuration environment across all operating systems, deployment via Docker Compose is the recommended installation method.

### Using Docker Compose (Recommended)

Create a `docker-compose.yml` file (or use the one included in the repository root):

```yaml
services:
  wledashboard:
    image: ghcr.io/upioneer/wledashboard:latest
    container_name: wledashboard
    restart: unless-stopped
    ports:
      - "8301:8301"
    volumes:
      - wledashboard_data:/app/data
    environment:
      - NODE_ENV=production

volumes:
  wledashboard_data:
```

Start the container in detached mode:

```bash
docker compose up -d
```

### Using Docker CLI

```bash
docker run -d \
  --name wledashboard \
  -p 8301:8301 \
  -e NODE_ENV=production \
  -e PORT=8301 \
  -e DATA_DIR=/app/data \
  -v wledashboard_data:/app/data \
  --restart unless-stopped \
  ghcr.io/upioneer/wledashboard:latest
```

Access the application in your browser at `http://localhost:8301`.

* Persistence: All configuration, groups, and device states persist in the `wledashboard_data` volume mounted to `/app/data`.
* Local Discovery: Standard bridge port mapping routes web traffic on port 8301 (preventing collisions with Z-Wave JS UI, Grafana, or Uptime Kuma). On Linux bare metal hosts or LXC containers where mDNS broadcast discovery across subnets is required, `network_mode: host` can optionally be configured.

### Updating WLEDashboard (Zero Downtime)

To update to the latest release without losing any configuration or database records:

```bash
docker compose pull && docker compose up -d
```

* Preserving Bookmarks: If upgrading from versions prior to v0.21.0 and you wish to keep browser bookmarks on port 3001, map `3001:8301` under the ports section in your `docker-compose.yml`.
* Automated Updates with Watchtower (Opt-In): The included `docker-compose.yml` provides a commented `com.centurylinklabs.watchtower.enable=true` label. Uncomment this label if you run Watchtower and wish to automate background container updates.

---

## Deployment (Proxmox VE LXC)

Deploy WLEDashboard as an unprivileged Debian 12 LXC container on Proxmox VE with automated systemd service management and dedicated bridge networking:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/upioneer/WLEDashboard/master/install/proxmox/wledashboard.sh)"
```

* Turnkey Execution: Provisions an LXC container with 1 CPU core, 2048MB RAM, and 1024MB Swap for build headroom (runtime consumption is only ~45MB to 90MB).
* Native Service: Runs as a managed `systemd` service (`wledashboard.service`) listening on port 8301 with auto-restart on boot.
* Direct Host Shell Access: Drop into the container root shell from your Proxmox host via `pct enter <CTID>` (or connect to serial console via `pct console <CTID>`).
* Ad-Hoc Host Commands: Execute commands directly without entering the container using `pct exec <CTID> -- <command>`.
* One-Command Container Updates: To update the LXC installation in the future, run `pct exec <CTID> -- update-wledashboard` from the Proxmox host shell.

---

## Roadmap

* **MagicPlan / Polygon Floorplan Imports**: Interpret complex geometric shapes, L-shaped rooms, and non-rectangular walls to accurately reconstruct advanced 3D spatial layouts from popular floorplan apps.
* **Community Preset Hub**: Browse, download, and share custom pixel art and dynamic WLED effect presets with the community.
* **Multi-Instance Dashboard Sync**: Synchronize configuration across multiple browser tabs and devices in real-time.

---

## License & Terms of Use

Copyright (c) 2026 Jasen Henry. All Rights Reserved.

WLEDashboard is proprietary software. You are welcome to deploy, self-host, and run WLEDashboard for personal, non-commercial home automation.

* **No Redistribution**: Copying, mirroring, redistributing, or publishing the source code, container images, or binaries without explicit written permission is strictly prohibited.
* **No Unauthorized Modifications**: Creating public derivatives, unauthorized forks with modifications, or redistributed builds is not permitted under the copyright terms.
* **Terms & Inquiries**: For full legal provisions, review [LICENSE.md](LICENSE.md). For commercial licensing or inquiries, please contact the repository owner.
