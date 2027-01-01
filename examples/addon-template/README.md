# Miruform Add-on Template

A minimal full-stack starter add-on demonstrating all Miruform extension capabilities:
- **Dock category mounting** (`category: 'critique'`)
- **Modal panel & custom stage mode** (automatically surfaced in the stage-mode picker)
- **Lifecycle hooks** (`onDeckOpen`, `onSessionStart`, `onCardChange`, `onRate`, `onSessionEnd`, `onUnload`)
- **Persisted settings** (`api.getSetting` / `api.setSetting`)
- **Scoped server route** (`/api/ext/addon-template/ping`)
- **Electron main-process IPC bridge** (`api.registerIpc` + `api.invokeMain`)

## Quick Start
1. Copy this folder and change `id` and `name` in `manifest.json` (must match `/^[a-z0-9-]+$/`).
2. Open Miruform → **Add-ons** → **Add Add-on (Folder)** and select your folder.
3. If your add-on uses `mainEntry`, restart the Electron desktop app to activate `main.js`.

See [`docs/ADDONS_API.md`](../../docs/ADDONS_API.md) for the full API reference.
