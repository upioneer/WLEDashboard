# v1.1.3 Release Walkthrough

## Summary
Version 1.1.3 resolves the two non blocking warnings reported during the v1.1.2 GitHub Actions runs by upgrading the Node.js setup action to a native Node.js 24 runtime and adding official Home Assistant integration categories to the manifest.

## What Is Fixed & Improved

### 1. CI Pipeline & Workflow Maintenance (`.github/workflows/docker-publish.yml`)
* Upgraded `actions/setup-node` from `v4` to `v7` (native Node.js 24 runner runtime), eliminating the GitHub Actions Node.js 20 deprecation warning across all workflow runs.
* Verified the remaining workflow actions (`actions/checkout@v5`, `docker/login-action@v4`, `docker/metadata-action@v6`, and `docker/build-push-action@v7`) already target Node.js 24.

### 2. Home Assistant Integration Metadata (`custom_components/wledashboard`)
* Added `"categories": ["lighting.lighting_systems", "lighting.led_strips_controllers"]` to `custom_components/wledashboard/manifest.json` per the official Home Assistant integration categories taxonomy, clearing the HACS validation warning and improving catalog discoverability.

## Verification
* **Version Bump (`./bump_version.ps1 1.1.3`):** Updated `package.json`, `apps/api/package.json`, `apps/web/package.json`, and `custom_components/wledashboard/manifest.json` to `1.1.3` while preserving the new `categories` field.
* **Unit Test Suite (`npm test`):** 260 / 260 tests passing (`@wledashboard/api`: 158 passed, 0 failed, 0 skipped; `@wledashboard/web`: 102 passed, 0 failed, 0 skipped).
* **Fork Surveillance Audit (`node project_details/playbooks/scan_forks.cjs`):** 0 unauthorized commits ahead detected.

## Operational & Upgrade Notes
* Upgrading from v1.1.2 requires no database migrations or configuration changes.
* Docker deployments can upgrade with `docker compose pull && docker compose up -d`.
* Proxmox VE LXC installations can update from the host shell with `pct exec <CTID> -- update-wledashboard`.
