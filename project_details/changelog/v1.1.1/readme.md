# v1.1.1 Release Walkthrough

## Summary
Version 1.1.1 resolves the live v1.1.0 Telegram and natural language command parser regression where targeted commands toggled all reachable controllers instead of the named target, while introducing configurable partial match confirmation UX, unified Virtual Strip natural language control, multi target lists, slash power shortcuts, and alphabetical fleet listings.

## What Is Fixed & Improved

### 1. Fixed Telegram Fleet Wide Power Misfire & Safe Refusal
* Hardened the whole fleet power matcher inside `agentCommandService.js` so `all\s+` is no longer optional on `turn on` or `turn off` phrases. Commands such as `"turn off tv bar"`, `"turn on Office Right"`, and `"turn off office"` now strictly route into target resolution rather than triggering master fleet power.
* Added a safe `missing_target` refusal for bare power commands lacking a target name (such as `"turn off"` or `"/off"`), guiding users to name a controller, group, room, or strip or explicitly run `/all off`.

### 2. Unified Target Resolution Across Devices, Groups, 3D Rooms & Virtual Strips
* Extended `buildAllTargetCandidates` and `applyPayloadToTarget` to resolve Virtual Strips alongside individual Devices, Groups, and 3D Spatial Rooms in natural language commands.
* Powering off a Virtual Strip cleanly halts active DDP playback via `stopStrip` without restoring stale brightness and powers off all online member devices, while pattern and color phrases start Virtual Strip playback via `playStrip`.

### 3. Two Phase Name Safe Parsing, Slash Shortcuts & Sorted Listings
* Implemented `findExactPhraseTargets` using longest normalized phrase matching before scanning remaining text for power, brightness, colors, or WLED effects so controller names containing effect or color words (such as `"Sunrise Strip"`) never falsely trigger effects or colors.
* Added comma and `"and"` multi target list parsing along with `/on <name(s)>` and `/off <name(s)>` slash shortcuts and natural alphabetical sorting across `/devices`, `/groups`, `/rooms`, `/routines`, and `/strips`.

### 4. Configurable Partial Match UX (Onboarding, Tap Buttons, /mode & Settings)
* Added persisted setting `telegram_ambiguous_mode` defaulting to `'confirm'` (**Ask First**) with an opt in `'auto'` (**Fast Auto Match**) mode in `telegramService.js`.
* Automatically sends an interactive post pairing onboarding prompt (`sendTelegramOnboarding`) with inline buttons (`tgmode:confirm`, `tgmode:auto`) upon `/pair <code>` completion and on manual Chat ID approval via `POST /telegram/chats/approve` when the bot is enabled and configured.
* Added `/mode [confirm|ask|auto|fast|toggle]`, quick `/menu` toggle access, and single use 5 minute inline disambiguation keyboards (`tgact:<actId>:<idx|all|cancel>`) allowing users to select a single match, apply to all matching targets, or cancel.
* Exposed `ambiguous_mode` on `POST /telegram/configure`, added the `Partial & Multi-Match Mode` selector under **Telegram Mobile Chat** in `Settings.jsx`, updated the end user `telegram-mobile-chat` guide in `guidesData.js`, and expanded automated regression coverage in `telegramAndAgents.test.js`.

## Verification
* **Unit Test Suite (`npm test`):** 249 / 249 tests passing (`@wledashboard/api`: 148 passed, 0 failed, 0 skipped; `@wledashboard/web`: 101 passed, 0 failed, 0 skipped), including expanded regression cases reproducing the exact fleet misfire transcript, Virtual Strip playback stop and power control, name safe target extraction, onboarding callbacks, and `/mode` switching.
* **Production Vite Build (`npm run build`):** Built cleanly into `apps/web/dist` at version `1.1.1`.
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.1.0 requires no database migrations or destructive schema changes; `telegram_ambiguous_mode` persists cleanly inside the SQLite `settings` table.
* Existing paired Telegram chats default safely to **Ask First** confirmation buttons and can switch to **Fast Auto Match** anytime with `/mode auto` or via Settings.
* Docker deployments can upgrade with `docker compose pull && docker compose up -d`.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
