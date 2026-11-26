# v1.1.0 Release Walkthrough

## Summary
Version 1.1.0 expands WLEDashboard across multi platform music synchronization, outbound URL security hardening, mobile chat control via Telegram, and complete AI agent interoperability over MCP and ACP. This release introduces a pluggable Media Sync engine covering Spotify, Home Assistant Media Players, Last.fm, ListenBrainz, and authenticated push webhooks, backed by an HTTPS only default policy with opt in Advanced Mode HTTP whitelisting, outbound long polled Telegram mobile control with pairing codes, 24 MCP tools, 3 scoped ACP agents, and 3 new end user Knowledgebase guides.

## What Is New & Improved

### 1. Multi Platform Media Sync (Phase 1 & Phase 2)
* Refactored Spotify polling into a unified Media Sync service (`mediaSyncService.js`) feeding one shared `node-vibrant` palette extractor, LRU color cache (200 entries), WLED dispatcher, and WebSocket push feed (`media_update` and backward compatible `spotify_update`).
* **Spotify Tab:** Preserves full OAuth authorization flow, dynamic Redirect URI copy helper, and token refresh handling.
* **Home Assistant Tab (Phase 2):** Polls selected or auto detected playing `media_player.*` entities via Long Lived Access Token, bringing Apple Music (Apple TV, HomePod, AirPlay), Amazon Music (Echo), YouTube Music (Chromecast), TIDAL Connect, Sonos, and Music Assistant into ambient lighting sync. Includes player discovery in Settings and token safe backend artwork proxying at `/api/media/artwork/current`.
* **Last.fm & ListenBrainz Tab (Phase 1):** Polls active scrobbles over HTTPS without requiring OAuth callback tunnels, paired with automatic HTTPS iTunes Search album art fallback when scrobble feeds omit cover images.
* **Push Webhook Tab (Phase 1):** Added `POST /api/media/now-playing` and `DELETE /api/media/now-playing` authenticated with `Authorization: Bearer <api_token>` or `X-API-Key`, configurable stale track timeouts, and source priority arbitration (`Auto Priority` or pinned single provider).
* Updated the floating Now Playing player (`SpotifyPlayer.jsx`) with active provider badges and gradient disc fallbacks when album art is unavailable, while maintaining `spotify_sync_enabled` database and HACS compatibility alongside a `media_sync_enabled` API alias.

![Multi Platform Media Sync in Settings](screenshots/settings-media-sync.png)

### 2. Outbound Media Security & Advanced Mode HTTP Whitelist
* Implemented `urlSecurityService.js` to strictly enforce HTTPS only outbound requests by default across album artwork URLs, Home Assistant servers, and webhook images.
* Automatically blocks cloud metadata endpoints (`169.254.169.254`, link local IPv6 ranges, unspecified addresses), embedded URL credentials, non image content types, oversized payloads, and cross origin HTTP redirect chains while stripping `Authorization` headers on redirects.
* Added an **Outbound Media Security & HTTP Whitelist** panel inside **Advanced > Diagnostics & Hardware** (`AdvancedView.jsx`) so operators with **Advanced Mode** enabled can permit explicit local `http://host[:port]` origins (`media_http_whitelist`), with live validation rejecting wildcards and credentials. Disabling Advanced Mode immediately suspends any saved HTTP exceptions.

![Outbound Media Security and HTTP Whitelist in Advanced Diagnostics](screenshots/advanced-http-whitelist.png)

### 3. Telegram Mobile Chat Integration
* Added a zero port forwarding Telegram chat integration (`telegramService.js`, `routes/telegram.js`) powered by outbound HTTPS long polling to `api.telegram.org`.
* Shared local first natural language and slash command engine (`agentCommandService.js`) supports `/status`, `/devices`, `/groups`, `/rooms`, `/routines`, `/strips`, `/all on`, `/all off`, `/run`, `/strip play|stop`, `/menu` inline quick action buttons, and conversational light commands such as setting rooms, brightness percentages, colors, and WLED effects by name.
* Secured with strict numeric Chat ID allowlists, one time 6 digit `/pair <code>` enrollment tokens (10 minute TTL), a Pending Chat Pairing Requests approval queue in Settings, connection and message test buttons, and automatic bot token redaction in all logs and error responses.

### 4. MCP Capability Parity & ACP Protocol Support
* Expanded `mcpService.js` and `routes/mcp.js` to 24 registered MCP tools spanning devices, master fleet power, named effects, palettes, presets, groups, 3D spatial rooms, routines, Virtual Strips, Media Sync status and webhook pushes, Weather Sync, Telegram notifications, and `chat_command`, using isolated per session SSE server instances.
* Implemented Agent Communication Protocol (ACP) REST and SSE endpoints (`/api/acp/ping`, `/api/acp/agents`, `/api/acp/runs`, `/api/acp/runs/:runId/cancel`, `/api/acp/runs/:runId/events`, and `/api/acp/sessions/:sessionId`) hosting three tool scoped agents (`lighting-controller`, `media-sync-agent`, and `fleet-diagnostics`).
* Added a **Require API Token for MCP & ACP Execution** toggle in Settings (`agent_api_require_auth`) alongside copyable endpoint rows.

![Telegram Mobile Chat and AI Agents Configuration in Settings](screenshots/settings-telegram-agents.png)

### 5. Expanded Knowledgebase & Ctrl+K Discovery
* Added **Media Sync** and **AI Agents & Telegram** guide categories and authored three comprehensive end user guides in `guidesData.js` (*Multi Platform Media Sync*, *Telegram Mobile Chat*, and *AI Agent Integrations: MCP & ACP*), plus updates to the OEM comparison and Home Assistant guides.
* Updated global `Ctrl+K` navigation search keywords so Settings, Advanced Whitelist, Media Sync, Telegram, MCP, and ACP guide topics are immediately searchable from anywhere in the interface.

![Expanded Knowledgebase Documentation Hub](screenshots/guides-media-agents.png)

## Verification
* **Unit Test Suite (`npm test`):** 247 / 247 tests passing (146 API tests + 101 Web tests, 0 failures, 0 skipped), including new automated suites `urlSecurity.test.js`, `mediaSync.test.js`, `telegramAndAgents.test.js`, and expanded checks in `commandPalette.test.js`.
* **Production Vite Build (`npm run build`):** 765 modules transformed cleanly into `apps/web/dist`.
* **Headless Playwright Verification:** Verified against an isolated production API and UI server (`Demo Mode` + live Now Playing webhook + generated Telegram pairing code + HTTP whitelist) across Settings Media Sync tabs, Telegram & AI Agents settings, Advanced Diagnostics HTTP Whitelist, and Guides Documentation Hub with zero console or HTTP errors.
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.0.0 requires no database table migrations or destructive changes; all new configuration keys persist safely in the SQLite `settings` table and are included automatically in configuration backups.
* Existing `spotify_sync_enabled` flags on devices and groups continue working identically across all Media Sync providers without reconfiguring controllers or Home Assistant entities.
* Local plain HTTP addresses configured for Home Assistant Media Sync require both **Advanced Mode** enabled in Settings and the exact `http://host[:port]` origin saved under **Advanced > Diagnostics & Hardware > Outbound Media Security & HTTP Whitelist**.
* Docker deployments can upgrade in place with `docker compose pull && docker compose up -d`.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
