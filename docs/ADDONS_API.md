# Miruform Add-ons Developer Guide

Miruform add-ons are local packages containing a `manifest.json` and optional `clientEntry` (renderer UI), `serverEntry` (Express backend routes), and `mainEntry` (Electron main-process IPC/menu/window) scripts.

> **Trust Model:** Add-ons run directly in the studio process with full local privileges (similar to Obsidian or VS Code local extensions). Install only code you wrote or trust.

---

## 1. Directory Structure & `manifest.json`

```text
my-addon/
├── manifest.json
├── client.js   # optional: renderer UI, toolbar, panels, stage modes, shortcuts
├── server.js   # optional: Express routes under /api/ext/<id>/*
└── main.js     # optional: Electron main-process IPC, menu items, child windows
```

```json
{
  "id": "my-addon",
  "name": "My Add-on",
  "version": "1.0.0",
  "clientEntry": "client.js",
  "serverEntry": "server.js",
  "mainEntry": "main.js"
}
```

**Validation rules:**
- `id` must match `/^[a-z0-9-]+$/` (lowercase alphanumeric and hyphens only).
- `name` and `version` must be non-empty strings.
- All entry paths must resolve inside the add-on directory (path traversal and symlink escapes are rejected).

---

## 2. Client API (`clientEntry`)

Register your feature with `window.StudioExtensions.registerFeature((api) => { ... })`. Miruform automatically binds `api` to your add-on's `extId` so disabling, reloading, or removing the add-on cleanly tears down everything it registered.

### Toolbar Actions (with Dock Categories)

```js
api.registerToolbarAction({
  id: 'my-tool',
  label: 'My Tool',
  category: 'tonal', // 'tonal' | 'critique' | 'canvas' | 'all' (default: 'all')
  iconSvg: '<svg width="14" height="14" viewBox="0 0 24 24">...</svg>',
  shortcutHint: 'Shift+M',
  onClick: () => { /* ... */ }
});
```

- Setting `category` to `'tonal'`, `'critique'`, or `'canvas'` mounts the button directly into that dock group so it stays visible when filtering the toolbar.
- Omitting `category` (or setting `'all'`) mounts the button into the default **Add-ons** slot.

### Panels

```js
const panel = api.registerPanel({
  id: 'my-panel',
  title: 'My Panel',
  mount: (containerEl) => {
    containerEl.textContent = 'Panel content';
  }
});
panel.open();   // also panel.close(), panel.toggle()
```

### Stage Modes & Built-in Stage Picker

When one or more stage modes are registered, Miruform automatically renders a floating `#ext-stage-picker` pill bar in the image stage so users can switch between **Reference** and any registered stage mode without custom wiring.

```js
api.registerStageMode({
  id: 'my-stage',
  label: '3D View',
  onEnter: (stageHostEl, context) => {
    stageHostEl.textContent = 'Custom stage active';
  },
  onExit: () => {
    // Cleanup canvases, animation frames, etc.
  }
});

// Programmatic control:
api.enterStageMode('my-stage', { source: 'toolbar' });
api.exitStageMode();
api.getStageModes();       // [{ id, label, extId }, ...]
api.getActiveStageMode();  // active mode id or null
```

### Deck Mode Tabs (Alongside Study & Reference Board)

Register a dedicated top-level tab right alongside **Study (SRS)** and **Reference Board** inside a deck's segmented tabs bar (instead of putting buttons in the session tools dock):

```js
api.registerDeckTab({
  id: 'my-tab',
  label: '3D Viewer',
  title: '3D Reference Viewer',
  iconSvg: '<svg width="14" height="14" viewBox="0 0 24 24">...</svg>',
  mount: (viewEl) => { /* optional one-time setup */ },
  onActivate: (viewEl) => { /* mount / resume when user opens tab */ },
  onDeactivate: () => { /* pause / dispose when user switches away */ }
});

api.activateDeckTab('my-tab');
```

Tabs are automatically removed on `unloadExtension` (switching cleanly back to **Study (SRS)** if active).

### Keyboard Shortcuts

Shortcuts are scoped to your `extId` and automatically deduplicated by `(extId, key, shift, ctrlOrCmd)` on hot reload, then removed on unload.

```js
api.registerShortcut({
  key: 'm',
  shift: true,
  ctrlOrCmd: false,
  description: 'Toggle My Tool',
  handler: (event) => { /* ... */ }
});
```

### Lifecycle Hooks

All lifecycle listeners are automatically unsubscribed when the add-on is disabled, reloaded, or removed. Each registration returns an unsubscribe function.

| Method | Payload | When It Fires |
| :--- | :--- | :--- |
| `api.onDeckOpen(fn)` | `{ deckId, deck }` | User opens a deck detail view |
| `api.onSessionStart(fn)` | `{ deckId, deck, mode, queueLength, tagFilter }` | Study session begins |
| `api.onCardChange(fn)` | `{ deckId, image, mode }` | Next reference card is shown |
| `api.onRate(fn)` | `{ deckId, image, difficulty, duration, stats }` | User rates the current card |
| `api.onSessionEnd(fn)` | `{ deckId, stats }` | Study session ends |
| `api.onUnload(fn)` | *(none)* | Add-on is disabled, hot-reloaded, or deleted |

Use `api.onUnload(() => { ... })` to remove any custom `<style>` tags, `<svg>` defs, timers, or DOM classes your add-on injected directly.

### Persisted Settings (Client)

Settings are stored per add-on in `USERDATA_DIR/extensions/state.json` and survive reloads and restarts.

```js
const theme = await api.getSetting('theme', 'atelier');
await api.setSetting('theme', 'ink');
const all = await api.getAllSettings();
```

### Calling Electron Main-Process IPC (`invokeMain`)

In Electron desktop mode, `client.js` can invoke handlers registered by your add-on's `main.js` via `api.invokeMain(channel, ...args)` (backed by `window.electronAPI.invokeExtension(extId, channel, ...args)`):

```js
try {
  const info = await api.invokeMain('ping', { from: 'renderer' });
  console.log(info);
} catch (err) {
  // Expected when running in plain browser (non-Electron) mode
}
```

Channel names must match `/^[a-zA-Z0-9:_-]+$/` and are automatically namespaced to `ext:<extId>:<channel>`.

### Helpers
- `api.extId`: Your resolved extension ID.
- `api.esc(str)`: HTML-escaping helper.
- `api.getActiveDeck()`: Returns the currently active deck object (or `null`).

---

## 3. Server API (`serverEntry`)

Export `registerFeature(api)` (or a default function) from `server.js`:

```js
module.exports = {
  registerFeature(api) {
    // Mounted at /api/ext/<id>/status (Origin-gated)
    api.registerRoute('GET', '/status', (req, res) => {
      res.json({
        ok: true,
        preset: api.getSetting('preset', 'default')
      });
    });

    // Optional: grant read-only /api/image access to an extra folder.
    // Automatically revoked when this add-on is disabled, reloaded, or deleted.
    // api.registerAllowedFolder('/absolute/path/to/assets');
  }
};
```

**Server `api` surface:**
- `api.registerRoute(method, subPath, handler)` — supports `'GET'`, `'POST'`, `'PUT'`, `'PATCH'`, `'DELETE'`.
- `api.registerAllowedFolder(dirPath)` — grants read-only image serving for `dirPath`; tracked per `extId` and revoked on disable/unload.
- `api.getSetting(key, defaultValue)` — synchronous read from `state.json`.
- `api.setSetting(key, value)` — synchronous atomic write to `state.json`.
- `api.getAllSettings()` — returns a shallow copy of the add-on's settings object.
- `api.userDataDir` — path to Miruform's `userdata` directory.

---

## 4. Electron Main API (`mainEntry`)

Export `registerMainFeature(api)` from `main.js`. Main-process add-ons load on desktop startup (disabled add-ons in `state.json` are skipped) and require an app restart when installed, toggled, or updated.

```js
module.exports = {
  registerMainFeature(api) {
    // Registered as IPC channel `ext:<id>:ping`
    api.registerIpc('ping', async (_event, payload) => {
      return { ok: true, echo: payload, extId: 'my-addon' };
    });
  }
};
```

---

## 5. Management REST Endpoints

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/extensions` | List installed add-ons (includes `enabled: boolean`) |
| `POST /api/extensions/install` | Install or update from `{ folderPath }` or `{ zipBase64, fileName }` |
| `POST /api/extensions/reload` | Reload user-installed add-ons |
| `POST /api/extensions/:extId/enabled` | Toggle `{ enabled: true \| false }` without deleting files |
| `GET /api/extensions/:extId/settings` | Read persisted settings for `extId` |
| `PUT /api/extensions/:extId/settings` | Update `{ key, value }` or merge `{ settings: { ... } }` |
| `DELETE /api/extensions/:extId` | Unload, delete files, and clean up `state.json` |

---

## 6. UI & Performance Guidelines

- **CSP compliance:** Never use inline `<script>` tags or `on*=` HTML attributes in injected markup; attach listeners with `addEventListener`.
- **Zero idle GPU usage:** Avoid `@keyframes` animations in injected styles so the studio keeps a 0.0% idle GPU footprint.
- **Clean unload:** Always clean up injected `<style>` / `<svg>` elements or `setInterval` timers inside `api.onUnload(...)`.
