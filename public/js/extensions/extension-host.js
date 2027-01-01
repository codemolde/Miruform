// ==================== EXTENSION HOST SUBSYSTEM ====================
const ExtensionHost = {
  toolbarActions: new Map(),
  panels: new Map(),
  stageModes: new Map(),
  deckTabs: new Map(),
  shortcuts: [],
  loadedScriptIds: new Set(),
  activeStageModeId: null,
  activeDeckTabId: null,
  eventListeners: new Map(),
  extensionResources: new Map(),
  _settingsCache: new Map(),
  _loadingExtId: null,

  _ensureExtRecord(extId) {
    const key = (typeof extId === 'string' && extId) ? extId : '__anonymous__';
    if (!this.extensionResources.has(key)) {
      this.extensionResources.set(key, {
        toolbarActionIds: new Set(),
        panelIds: new Set(),
        stageModeIds: new Set(),
        deckTabIds: new Set(),
        unloadCallbacks: new Set()
      });
    }
    return this.extensionResources.get(key);
  },

  _resolveCurrentExtId(explicitExtId) {
    if (typeof explicitExtId === 'string' && explicitExtId.trim()) {
      return explicitExtId.trim();
    }
    if (typeof document !== 'undefined' && document.currentScript && document.currentScript.dataset && document.currentScript.dataset.extensionId) {
      return document.currentScript.dataset.extensionId;
    }
    if (typeof this._loadingExtId === 'string' && this._loadingExtId) {
      return this._loadingExtId;
    }
    return '__anonymous__';
  },

  async loadClientExtensions(options = {}) {
    if (typeof fetch !== 'function') return;
    const { onlyId = null, forceReload = false } = options || {};
    try {
      const res = await fetch('/api/extensions');
      if (!res.ok) return;
      const extensions = await res.json();
      if (!Array.isArray(extensions)) return;

      const pendingLoads = [];
      for (const ext of extensions) {
        if (!ext || !ext.id || typeof ext.id !== 'string') continue;
        if (!/^[a-z0-9-]+$/.test(ext.id)) continue;
        if (onlyId && ext.id !== onlyId) continue;

        if (ext.enabled === false) {
          if (this.loadedScriptIds.has(ext.id) || this.extensionResources.has(ext.id)) {
            this.unloadExtension(ext.id);
          }
          continue;
        }

        if (!ext.hasClient) continue;
        if (!forceReload && this.loadedScriptIds.has(ext.id)) continue;

        try {
          if (forceReload && (this.loadedScriptIds.has(ext.id) || this.extensionResources.has(ext.id))) {
            this.unloadExtension(ext.id);
          } else if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
            const existingScripts = document.querySelectorAll(`script[data-extension-id="${ext.id}"]`);
            existingScripts.forEach(s => {
              if (s && s.parentNode && typeof s.parentNode.removeChild === 'function') {
                s.parentNode.removeChild(s);
              }
            });
          }

          const script = document.createElement('script');
          const cacheBust = forceReload ? `?t=${Date.now()}` : '';
          script.src = `/api/ext/${encodeURIComponent(ext.id)}/client.js${cacheBust}`;
          script.defer = true;
          script.dataset.extensionId = ext.id;
          const loadPromise = new Promise((resolve) => {
            if (typeof script.addEventListener !== 'function') {
              resolve();
              return;
            }
            script.addEventListener('load', () => resolve());
            script.addEventListener('error', (e) => {
              this.loadedScriptIds.delete(ext.id);
              console.warn(`[Extensions] Failed to load client script for '${ext.id}':`, e);
              resolve();
            });
          });
          const targetHead = document.head || (document.getElementsByTagName ? document.getElementsByTagName('head')[0] : null) || document.body;
          if (targetHead && typeof targetHead.appendChild === 'function') {
            targetHead.appendChild(script);
            this.loadedScriptIds.add(ext.id);
            pendingLoads.push(loadPromise);
          }
        } catch (scriptErr) {
          console.warn(`[Extensions] Error attaching script for '${ext.id}':`, scriptErr);
        }
      }
      if (pendingLoads.length > 0 && (onlyId || forceReload)) {
        await Promise.all(pendingLoads);
      }
    } catch (err) {
      console.warn('[Extensions] Error fetching /api/extensions:', err);
    }
  },

  registerFeature(extIdOrFn, maybeFn) {
    let explicitExtId = null;
    let initFn = extIdOrFn;
    if (typeof extIdOrFn === 'string' && typeof maybeFn === 'function') {
      explicitExtId = extIdOrFn;
      initFn = maybeFn;
    }
    if (typeof initFn !== 'function') {
      console.warn('[Extensions] registerFeature argument must be a function');
      return;
    }
    const extId = this._resolveCurrentExtId(explicitExtId);
    const prevLoadingId = this._loadingExtId;
    this._loadingExtId = extId;
    try {
      const api = this.createScopedApi(extId);
      initFn(api);
    } catch (err) {
      console.warn(`[Extensions] Error executing extension '${extId}' initFn:`, err);
    } finally {
      this._loadingExtId = prevLoadingId;
    }
  },

  createScopedApi(extId = '__anonymous__') {
    const ownerId = this._resolveCurrentExtId(extId);
    return {
      extId: ownerId,
      registerToolbarAction: (action) => this.registerToolbarAction(action, ownerId),
      registerPanel: (panel) => this.registerPanel(panel, ownerId),
      registerStageMode: (mode) => this.registerStageMode(mode, ownerId),
      registerDeckTab: (tab) => this.registerDeckTab(tab, ownerId),
      activateDeckTab: (id) => {
        if (typeof UI !== 'undefined' && typeof UI.switchDeckTab === 'function') {
          UI.switchDeckTab(`ext:${id}`);
        } else {
          this.activateDeckTab(id);
        }
      },
      enterStageMode: (id, context = {}) => this.enterStageMode(id, context),
      exitStageMode: () => this.exitStageMode(),
      getStageModes: () => Array.from(this.stageModes.values()).map(m => ({ id: m.id, label: m.label, extId: m.extId })),
      getActiveStageMode: () => this.activeStageModeId,
      registerShortcut: (shortcut) => this.registerShortcut(shortcut, ownerId),
      onDeckOpen: (handler) => this.on('deckOpen', handler, ownerId),
      onSessionStart: (handler) => this.on('sessionStart', handler, ownerId),
      onSessionEnd: (handler) => this.on('sessionEnd', handler, ownerId),
      onCardChange: (handler) => this.on('cardChange', handler, ownerId),
      onRate: (handler) => this.on('rate', handler, ownerId),
      onUnload: (handler) => {
        if (typeof handler !== 'function') return () => {};
        const rec = this._ensureExtRecord(ownerId);
        rec.unloadCallbacks.add(handler);
        return () => rec.unloadCallbacks.delete(handler);
      },
      invokeMain: async (channel, ...args) => {
        if (!ownerId || ownerId === '__anonymous__' || !/^[a-z0-9-]+$/.test(ownerId)) {
          throw new Error('invokeMain requires a valid extension ID');
        }
        const bridge = (typeof window !== 'undefined' && window.electronAPI) ? window.electronAPI : null;
        if (!bridge || typeof bridge.invokeExtension !== 'function') {
          throw new Error('Electron main-process extension IPC bridge is unavailable in this environment');
        }
        return bridge.invokeExtension(ownerId, channel, ...args);
      },
      getSetting: (key, defaultValue) => this.getExtensionSetting(ownerId, key, defaultValue),
      setSetting: (key, value) => this.setExtensionSetting(ownerId, key, value),
      getAllSettings: () => this.getExtensionSettings(ownerId),
      esc: (str) => (typeof UI !== 'undefined' && UI._esc ? UI._esc(str) : _escapeHtml(str)),
      getActiveDeck: () => (typeof DeckManager !== 'undefined' && DeckManager.getActiveDeck ? DeckManager.getActiveDeck() : null)
    };
  },

  async getExtensionSettings(extId) {
    if (!extId || extId === '__anonymous__' || !/^[a-z0-9-]+$/.test(extId)) return {};
    if (this._settingsCache.has(extId)) {
      return { ...this._settingsCache.get(extId) };
    }
    if (typeof fetch !== 'function') return {};
    try {
      const res = await fetch(`/api/extensions/${encodeURIComponent(extId)}/settings`);
      if (!res.ok) return {};
      const data = await res.json();
      const settings = (data && data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings))
        ? data.settings
        : {};
      this._settingsCache.set(extId, { ...settings });
      return { ...settings };
    } catch (err) {
      console.warn(`[Extensions] Failed to load settings for '${extId}':`, err);
      return {};
    }
  },

  async getExtensionSetting(extId, key, defaultValue) {
    const settings = await this.getExtensionSettings(extId);
    return Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : defaultValue;
  },

  async setExtensionSetting(extId, key, value) {
    if (!extId || extId === '__anonymous__' || !/^[a-z0-9-]+$/.test(extId)) {
      throw new Error('setSetting requires a valid extension ID');
    }
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('Setting key must be a non-empty string');
    }
    if (typeof fetch !== 'function') {
      const current = this._settingsCache.get(extId) || {};
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      this._settingsCache.set(extId, next);
      return { ...next };
    }
    const res = await fetch(`/api/extensions/${encodeURIComponent(extId)}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const settings = (data && data.settings && typeof data.settings === 'object') ? data.settings : {};
    this._settingsCache.set(extId, { ...settings });
    return { ...settings };
  },

  on(eventName, handler, extId = '__anonymous__') {
    if (typeof eventName !== 'string' || !eventName || typeof handler !== 'function') {
      return () => {};
    }
    const ownerId = this._resolveCurrentExtId(extId);
    if (!this.eventListeners.has(eventName)) {
      this.eventListeners.set(eventName, new Set());
    }
    const entry = { extId: ownerId, handler };
    this.eventListeners.get(eventName).add(entry);
    return () => {
      const set = this.eventListeners.get(eventName);
      if (set) set.delete(entry);
    };
  },

  off(eventName, handler) {
    const set = this.eventListeners.get(eventName);
    if (!set) return;
    for (const entry of Array.from(set)) {
      if (entry.handler === handler) {
        set.delete(entry);
      }
    }
  },

  emit(eventName, payload = {}) {
    const set = this.eventListeners.get(eventName);
    if (!set || set.size === 0) return;
    for (const entry of Array.from(set)) {
      try {
        entry.handler(payload);
      } catch (err) {
        console.warn(`[Extensions] Error in '${eventName}' listener for '${entry.extId}':`, err);
      }
    }
  },

  unloadExtension(extId) {
    if (!extId || typeof extId !== 'string') return;

    const rec = this.extensionResources.get(extId);
    if (rec) {
      for (const cb of Array.from(rec.unloadCallbacks)) {
        try {
          cb();
        } catch (err) {
          console.warn(`[Extensions] Error in onUnload callback for '${extId}':`, err);
        }
      }

      for (const actionId of rec.toolbarActionIds) {
        const existingAction = this.toolbarActions.get(actionId);
        if (existingAction && existingAction.extId && existingAction.extId !== extId) continue;
        this.toolbarActions.delete(actionId);
        if (typeof document !== 'undefined') {
          const btn = document.getElementById(`btn-ext-${actionId}`);
          if (btn && btn.parentNode && typeof btn.parentNode.removeChild === 'function') {
            btn.parentNode.removeChild(btn);
          }
        }
      }

      for (const panelId of rec.panelIds) {
        const panel = this.panels.get(panelId);
        if (panel && panel.extId && panel.extId !== extId) continue;
        if (panel && panel.hostEl && panel.hostEl.parentNode && typeof panel.hostEl.parentNode.removeChild === 'function') {
          panel.hostEl.parentNode.removeChild(panel.hostEl);
        }
        this.panels.delete(panelId);
      }

      let stageChanged = false;
      for (const modeId of rec.stageModeIds) {
        const existingMode = this.stageModes.get(modeId);
        if (existingMode && existingMode.extId && existingMode.extId !== extId) continue;
        if (this.activeStageModeId === modeId) {
          this.exitStageMode();
        }
        if (this.stageModes.delete(modeId)) {
          stageChanged = true;
        }
      }
      if (stageChanged) {
        this.renderStageModePicker();
      }

      if (rec.deckTabIds && rec.deckTabIds.size > 0) {
        let wasActiveExtTab = false;
        for (const tabId of rec.deckTabIds) {
          const entry = this.deckTabs.get(tabId);
          if (this.activeDeckTabId === tabId) {
            wasActiveExtTab = true;
            if (entry && entry.onDeactivate) {
              try { entry.onDeactivate(); } catch (e) {}
            }
            this.activeDeckTabId = null;
          }
          if (entry && entry.btnEl && entry.btnEl.parentNode && typeof entry.btnEl.parentNode.removeChild === 'function') {
            entry.btnEl.parentNode.removeChild(entry.btnEl);
          }
          if (entry && entry.viewEl && entry.viewEl.parentNode && typeof entry.viewEl.parentNode.removeChild === 'function') {
            entry.viewEl.parentNode.removeChild(entry.viewEl);
          }
          this.deckTabs.delete(tabId);
        }
        if (wasActiveExtTab && typeof UI !== 'undefined' && typeof UI.switchDeckTab === 'function') {
          UI.switchDeckTab('study');
        }
      }
    }

    // Remove shortcuts owned by extId
    this.shortcuts = this.shortcuts.filter(sc => sc.extId !== extId);

    // Remove event listeners owned by extId
    for (const set of this.eventListeners.values()) {
      for (const entry of Array.from(set)) {
        if (entry.extId === extId) {
          set.delete(entry);
        }
      }
    }

    // Clean up empty default Add-ons toolbar slot if no buttons remain inside it
    if (typeof document !== 'undefined') {
      const slot = document.querySelector('.ext-toolbar-slot');
      if (slot) {
        const grid = (typeof slot.querySelector === 'function') ? slot.querySelector('#ext-toolbar-grid') : null;
        const remaining = grid ? (grid.children ? grid.children.length : 0) : 0;
        if (remaining === 0 && slot.parentNode && typeof slot.parentNode.removeChild === 'function') {
          slot.parentNode.removeChild(slot);
        }
      }
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll(`script[data-extension-id="${extId}"]`).forEach(s => {
          if (s && s.parentNode && typeof s.parentNode.removeChild === 'function') {
            s.parentNode.removeChild(s);
          }
        });
      }
    }

    this.loadedScriptIds.delete(extId);
    this.extensionResources.delete(extId);
    this._settingsCache.delete(extId);
  },

  registerToolbarAction(action, extId = '__anonymous__') {
    if (!action || typeof action !== 'object') {
      console.warn('[Extensions] registerToolbarAction: invalid action configuration');
      return;
    }
    const { id, label, iconSvg, shortcutHint, onClick, category } = action;
    if (!id || typeof id !== 'string') {
      console.warn('[Extensions] registerToolbarAction: missing action id');
      return;
    }
    const ownerId = this._resolveCurrentExtId(extId);
    const existingAction = this.toolbarActions.get(id);
    if (existingAction && existingAction.extId !== ownerId) {
      console.warn(`[Extensions] Toolbar action id '${id}' is already owned by '${existingAction.extId}'; skipping registration from '${ownerId}'.`);
      return;
    }
    const validCategories = ['tonal', 'critique', 'canvas', 'all'];
    const normalizedCat = (typeof category === 'string' && validCategories.includes(category.toLowerCase()))
      ? category.toLowerCase()
      : 'all';

    const entry = {
      id,
      extId: ownerId,
      category: normalizedCat,
      label: label || id,
      iconSvg: iconSvg || '',
      shortcutHint: shortcutHint || '',
      onClick: typeof onClick === 'function' ? onClick : null
    };
    this.toolbarActions.set(id, entry);
    this._ensureExtRecord(ownerId).toolbarActionIds.add(id);

    this.renderToolbarAction(entry);
  },

  ensureToolbarSlot() {
    if (typeof document === 'undefined') return null;
    let slot = document.querySelector('.ext-toolbar-slot');
    if (slot) return slot;

    const toolsContainer = document.getElementById('dock-tools-container');
    if (!toolsContainer) return null;

    slot = document.createElement('div');
    slot.className = 'dock-tool-group ext-toolbar-slot';
    slot.id = 'group-cat-extensions';
    slot.dataset.cat = 'all';

    const heading = document.createElement('div');
    heading.className = 'dock-group-heading';
    const span = document.createElement('span');
    span.textContent = 'Add-ons';
    heading.appendChild(span);
    slot.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'dock-group-grid';
    grid.id = 'ext-toolbar-grid';
    slot.appendChild(grid);

    toolsContainer.appendChild(slot);
    return slot;
  },

  _resolveToolbarGrid(category) {
    if (typeof document === 'undefined') return null;
    if (category && category !== 'all') {
      const catGroup = document.getElementById(`group-cat-${category}`);
      if (catGroup) {
        const catGrid = (typeof catGroup.querySelector === 'function') ? catGroup.querySelector('.dock-group-grid') : null;
        return catGrid || catGroup;
      }
    }
    const slot = this.ensureToolbarSlot();
    if (!slot) return null;
    return (typeof slot.querySelector === 'function' && (slot.querySelector('#ext-toolbar-grid') || slot.querySelector('.dock-group-grid'))) || slot;
  },

  renderToolbarAction(action) {
    if (!action || typeof document === 'undefined') return;
    const grid = this._resolveToolbarGrid(action.category);
    if (!grid) return;

    const existingBtn = document.getElementById(`btn-ext-${action.id}`);
    if (existingBtn && existingBtn.parentNode && typeof existingBtn.parentNode.removeChild === 'function') {
      existingBtn.parentNode.removeChild(existingBtn);
    }

    const escFn = (typeof UI !== 'undefined' && UI._esc) ? UI._esc : _escapeHtml;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `btn-ext-${escFn(action.id)}`;
    btn.className = 'btn btn-hud ext-toolbar-action';
    if (btn.dataset) {
      btn.dataset.extId = action.extId || '__anonymous__';
      btn.dataset.extActionId = action.id;
      btn.dataset.extCategory = action.category || 'all';
    }
    btn.title = `${escFn(action.label)}${action.shortcutHint ? ' [' + escFn(action.shortcutHint) + ']' : ''}`;

    let iconHtml = '';
    if (action.iconSvg && typeof action.iconSvg === 'string') {
      iconHtml = `<span class="hud-icon">${action.iconSvg}</span>`;
    } else {
      iconHtml = `<span class="hud-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m12 8 4 4-4 4M8 12h8"/></svg></span>`;
    }

    btn.innerHTML = `${iconHtml} <span class="hud-label">${escFn(action.label)}</span>`;

    btn.addEventListener('click', (ev) => {
      if (typeof UI !== 'undefined' && UI.triggerHotkeyFeedback) {
        UI.triggerHotkeyFeedback(btn.id);
      }
      if (typeof action.onClick === 'function') {
        try {
          action.onClick(ev);
        } catch (err) {
          console.warn(`[Extensions] Error executing toolbar action '${action.id}':`, err);
        }
      }
    });

    if (typeof grid.appendChild === 'function') {
      grid.appendChild(btn);
    }
  },

  renderAllToolbarActions() {
    for (const action of this.toolbarActions.values()) {
      this.renderToolbarAction(action);
    }
  },

  registerPanel(panel, extId = '__anonymous__') {
    if (!panel || typeof panel !== 'object') {
      console.warn('[Extensions] registerPanel: invalid panel configuration');
      return null;
    }
    const { id, title, mount } = panel;
    if (!id || typeof id !== 'string') {
      console.warn('[Extensions] registerPanel: missing panel id');
      return null;
    }

    const ownerId = this._resolveCurrentExtId(extId);
    const existingPanel = this.panels.get(id);
    if (existingPanel && existingPanel.extId !== ownerId) {
      console.warn(`[Extensions] Panel id '${id}' is already owned by '${existingPanel.extId}'; skipping registration from '${ownerId}'.`);
      return null;
    }
    const escFn = (typeof UI !== 'undefined' && UI._esc) ? UI._esc : _escapeHtml;
    let hostEl = document.getElementById(`ext-panel-${id}`);
    let bodyEl = null;

    if (!hostEl && typeof document !== 'undefined' && document.body) {
      hostEl = document.createElement('div');
      hostEl.id = `ext-panel-${escFn(id)}`;
      hostEl.className = 'modal-overlay ext-panel-host hidden';
      if (hostEl.dataset) hostEl.dataset.extId = ownerId;

      const surfaceEl = document.createElement('div');
      surfaceEl.className = 'ext-panel-surface';

      const headerEl = document.createElement('div');
      headerEl.className = 'ext-panel-header';

      const titleEl = document.createElement('h3');
      titleEl.className = 'ext-panel-title';
      titleEl.textContent = title || id;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn btn-icon ext-panel-close';
      closeBtn.title = 'Close Panel';
      closeBtn.innerHTML = (typeof UI !== 'undefined' && UI.getIconSvg) ? UI.getIconSvg('✕', 14) : '✕';
      closeBtn.addEventListener('click', () => {
        hostEl.classList.add('hidden');
      });

      headerEl.appendChild(titleEl);
      headerEl.appendChild(closeBtn);

      bodyEl = document.createElement('div');
      bodyEl.className = 'ext-panel-body';

      surfaceEl.appendChild(headerEl);
      surfaceEl.appendChild(bodyEl);
      hostEl.appendChild(surfaceEl);

      hostEl.addEventListener('click', (e) => {
        if (e.target === hostEl) {
          hostEl.classList.add('hidden');
        }
      });

      if (typeof document.body.appendChild === 'function') {
        document.body.appendChild(hostEl);
      }
    } else if (hostEl) {
      if (hostEl.dataset) hostEl.dataset.extId = ownerId;
      bodyEl = (typeof hostEl.querySelector === 'function') ? hostEl.querySelector('.ext-panel-body') : null;
    }

    if (bodyEl && typeof mount === 'function') {
      try {
        mount(bodyEl);
      } catch (err) {
        console.warn(`[Extensions] Error mounting panel '${id}':`, err);
      }
    }

    const panelEntry = {
      id,
      extId: ownerId,
      title: title || id,
      hostEl,
      containerEl: bodyEl,
      open: () => hostEl && hostEl.classList && hostEl.classList.remove('hidden'),
      close: () => hostEl && hostEl.classList && hostEl.classList.add('hidden'),
      toggle: () => hostEl && hostEl.classList && hostEl.classList.toggle('hidden')
    };
    this.panels.set(id, panelEntry);
    this._ensureExtRecord(ownerId).panelIds.add(id);
    return panelEntry;
  },

  registerStageMode(stageMode, extId = '__anonymous__') {
    if (!stageMode || typeof stageMode !== 'object') {
      console.warn('[Extensions] registerStageMode: invalid stage mode configuration');
      return;
    }
    const { id, label, onEnter, onExit } = stageMode;
    if (!id || typeof id !== 'string') {
      console.warn('[Extensions] registerStageMode: missing stage mode id');
      return;
    }

    const ownerId = this._resolveCurrentExtId(extId);
    const existingMode = this.stageModes.get(id);
    if (existingMode && existingMode.extId !== ownerId) {
      console.warn(`[Extensions] Stage mode id '${id}' is already owned by '${existingMode.extId}'; skipping registration from '${ownerId}'.`);
      return;
    }
    this.stageModes.set(id, {
      id,
      extId: ownerId,
      label: label || id,
      onEnter: typeof onEnter === 'function' ? onEnter : null,
      onExit: typeof onExit === 'function' ? onExit : null
    });
    this._ensureExtRecord(ownerId).stageModeIds.add(id);
    this.renderStageModePicker();
  },

  renderStageModePicker() {
    if (typeof document === 'undefined') return;
    const imageStage = document.getElementById('image-stage') || document.getElementById('session-image-container');
    let picker = document.getElementById('ext-stage-picker');

    if (this.stageModes.size === 0) {
      if (picker && picker.parentNode && typeof picker.parentNode.removeChild === 'function') {
        picker.parentNode.removeChild(picker);
      }
      return;
    }

    if (!imageStage) return;

    if (!picker) {
      picker = document.createElement('div');
      picker.id = 'ext-stage-picker';
      picker.className = 'ext-stage-picker';
      if (typeof picker.setAttribute === 'function') {
        picker.setAttribute('role', 'tablist');
        picker.setAttribute('aria-label', 'Stage Mode');
      }
      if (typeof imageStage.appendChild === 'function') {
        imageStage.appendChild(picker);
      }
    }

    picker.innerHTML = '';

    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'ext-stage-picker-btn' + (!this.activeStageModeId ? ' active' : '');
    refBtn.textContent = 'Reference';
    if (refBtn.dataset) refBtn.dataset.stageModeId = '';
    refBtn.addEventListener('click', () => this.exitStageMode());
    if (typeof picker.appendChild === 'function') picker.appendChild(refBtn);

    for (const mode of this.stageModes.values()) {
      const modeBtn = document.createElement('button');
      modeBtn.type = 'button';
      modeBtn.className = 'ext-stage-picker-btn' + (this.activeStageModeId === mode.id ? ' active' : '');
      modeBtn.textContent = mode.label;
      if (modeBtn.dataset) modeBtn.dataset.stageModeId = mode.id;
      modeBtn.addEventListener('click', () => this.enterStageMode(mode.id));
      if (typeof picker.appendChild === 'function') picker.appendChild(modeBtn);
    }
  },

  enterStageMode(id, context = {}) {
    const mode = this.stageModes.get(id);
    if (!mode) return false;

    if (this.activeStageModeId && this.activeStageModeId !== id) {
      this.exitStageMode();
    }

    let stageHost = document.querySelector('.ext-stage-host');
    const imageStage = document.getElementById('image-stage') || document.getElementById('session-image-container');
    if (!stageHost && imageStage) {
      stageHost = document.createElement('div');
      stageHost.className = 'ext-stage-host';
      stageHost.id = 'ext-stage-host';
      if (typeof imageStage.appendChild === 'function') {
        imageStage.appendChild(stageHost);
      }
    }

    const imageFrame = document.getElementById('image-frame');
    if (imageFrame && imageFrame.classList) {
      imageFrame.classList.add('ext-dormant');
    }

    if (stageHost) {
      if (stageHost.classList) stageHost.classList.remove('hidden');
      stageHost.innerHTML = '';
    }

    this.activeStageModeId = id;
    if (mode.onEnter && stageHost) {
      try {
        mode.onEnter(stageHost, context);
      } catch (err) {
        console.warn(`[Extensions] Error in stage mode '${id}' onEnter:`, err);
      }
    }
    this.renderStageModePicker();
    return true;
  },

  exitStageMode() {
    if (!this.activeStageModeId) return;
    const mode = this.stageModes.get(this.activeStageModeId);
    if (mode && mode.onExit) {
      try {
        mode.onExit();
      } catch (err) {
        console.warn(`[Extensions] Error in stage mode '${this.activeStageModeId}' onExit:`, err);
      }
    }

    const stageHost = document.querySelector('.ext-stage-host');
    if (stageHost) {
      if (stageHost.classList) stageHost.classList.add('hidden');
      stageHost.innerHTML = '';
    }

    const imageFrame = document.getElementById('image-frame');
    if (imageFrame && imageFrame.classList) {
      imageFrame.classList.remove('ext-dormant');
    }

    this.activeStageModeId = null;
    this.renderStageModePicker();
  },

  registerDeckTab(tab, extId = '__anonymous__') {
    if (!tab || typeof tab !== 'object') {
      console.warn('[Extensions] registerDeckTab: invalid tab configuration');
      return null;
    }
    const { id, label, title, iconSvg, mount, onActivate, onDeactivate } = tab;
    if (!id || typeof id !== 'string') {
      console.warn('[Extensions] registerDeckTab: missing tab id');
      return null;
    }

    const ownerId = this._resolveCurrentExtId(extId);
    const escFn = (typeof UI !== 'undefined' && UI._esc) ? UI._esc : _escapeHtml;

    const existing = this.deckTabs.get(id);
    if (existing) {
      if (existing.btnEl && existing.btnEl.parentNode && typeof existing.btnEl.parentNode.removeChild === 'function') {
        existing.btnEl.parentNode.removeChild(existing.btnEl);
      }
      if (existing.viewEl && existing.viewEl.parentNode && typeof existing.viewEl.parentNode.removeChild === 'function') {
        existing.viewEl.parentNode.removeChild(existing.viewEl);
      }
    }

    let btnEl = null;
    let viewEl = null;
    if (typeof document !== 'undefined') {
      const tabsBar = typeof document.querySelector === 'function' ? document.querySelector('.deck-mode-tabs-bar') : null;
      const deckDetail = document.getElementById('view-deck-detail');

      if (tabsBar) {
        btnEl = document.createElement('button');
        btnEl.type = 'button';
        btnEl.id = `tab-btn-ext-${escFn(id)}`;
        btnEl.className = 'deck-mode-tab ext-deck-tab';
        if (typeof btnEl.setAttribute === 'function') {
          btnEl.setAttribute('role', 'tab');
          btnEl.setAttribute('aria-selected', 'false');
          btnEl.setAttribute('aria-controls', `deck-view-ext-${escFn(id)}`);
        }
        if (btnEl.dataset) {
          btnEl.dataset.extId = ownerId;
          btnEl.dataset.extTabId = id;
        }
        btnEl.title = title || label || id;
        const iconMarkup = (iconSvg && typeof iconSvg === 'string')
          ? `<span class="tab-icon">${iconSvg}</span>`
          : '';
        btnEl.innerHTML = `${iconMarkup}<span>${escFn(label || id)}</span>`;
        btnEl.addEventListener('click', () => {
          if (typeof UI !== 'undefined' && typeof UI.switchDeckTab === 'function') {
            UI.switchDeckTab(`ext:${id}`);
          } else {
            this.activateDeckTab(id);
          }
        });
        if (typeof tabsBar.appendChild === 'function') tabsBar.appendChild(btnEl);
      }

      if (deckDetail) {
        viewEl = document.createElement('div');
        viewEl.id = `deck-view-ext-${escFn(id)}`;
        viewEl.className = 'deck-tab-view ext-deck-tab-view hidden';
        if (typeof viewEl.setAttribute === 'function') {
          viewEl.setAttribute('role', 'tabpanel');
          viewEl.setAttribute('aria-labelledby', `tab-btn-ext-${escFn(id)}`);
        }
        if (viewEl.dataset) {
          viewEl.dataset.extId = ownerId;
          viewEl.dataset.extTabId = id;
        }
        if (typeof deckDetail.appendChild === 'function') deckDetail.appendChild(viewEl);
      }
    }

    const entry = {
      id,
      extId: ownerId,
      label: label || id,
      btnEl,
      viewEl,
      onActivate: typeof onActivate === 'function' ? onActivate : null,
      onDeactivate: typeof onDeactivate === 'function' ? onDeactivate : null
    };
    this.deckTabs.set(id, entry);
    this._ensureExtRecord(ownerId).deckTabIds.add(id);

    if (viewEl && typeof mount === 'function') {
      try {
        mount(viewEl);
      } catch (err) {
        console.warn(`[Extensions] Error mounting deck tab '${id}':`, err);
      }
    }
    return entry;
  },

  deactivateDeckTabs() {
    for (const [tabId, entry] of this.deckTabs.entries()) {
      const wasActive = this.activeDeckTabId === tabId;
      if (entry.btnEl) {
        if (entry.btnEl.classList) entry.btnEl.classList.remove('active');
        if (typeof entry.btnEl.setAttribute === 'function') entry.btnEl.setAttribute('aria-selected', 'false');
      }
      if (entry.viewEl && entry.viewEl.classList) {
        entry.viewEl.classList.add('hidden');
        entry.viewEl.classList.remove('active');
      }
      if (wasActive && entry.onDeactivate) {
        try {
          entry.onDeactivate();
        } catch (err) {
          console.warn(`[Extensions] Error deactivating deck tab '${tabId}':`, err);
        }
      }
    }
    this.activeDeckTabId = null;
  },

  activateDeckTab(tabId) {
    const target = this.deckTabs.get(tabId);
    if (!target) return false;
    if (this.activeDeckTabId && this.activeDeckTabId !== tabId) {
      this.deactivateDeckTabs();
    }
    for (const [id, entry] of this.deckTabs.entries()) {
      const isTarget = id === tabId;
      if (entry.btnEl) {
        if (entry.btnEl.classList) entry.btnEl.classList.toggle('active', isTarget);
        if (typeof entry.btnEl.setAttribute === 'function') entry.btnEl.setAttribute('aria-selected', String(isTarget));
      }
      if (entry.viewEl && entry.viewEl.classList) {
        entry.viewEl.classList.toggle('hidden', !isTarget);
        entry.viewEl.classList.toggle('active', isTarget);
      }
    }
    const alreadyActive = this.activeDeckTabId === tabId;
    this.activeDeckTabId = tabId;
    if (!alreadyActive && target.onActivate && target.viewEl) {
      try {
        target.onActivate(target.viewEl);
      } catch (err) {
        console.warn(`[Extensions] Error activating deck tab '${tabId}':`, err);
      }
    }
    return true;
  },

  registerShortcut(shortcut, extId = '__anonymous__') {
    if (!shortcut || typeof shortcut !== 'object') {
      console.warn('[Extensions] registerShortcut: invalid shortcut configuration');
      return;
    }
    const { key, shift, ctrlOrCmd, description, handler } = shortcut;
    if (!key || typeof key !== 'string') {
      console.warn('[Extensions] registerShortcut: missing key');
      return;
    }
    if (typeof handler !== 'function') {
      console.warn('[Extensions] registerShortcut: handler must be a function');
      return;
    }

    const ownerId = this._resolveCurrentExtId(extId);
    const normalizedKey = key.toLowerCase();
    const isShift = Boolean(shift);
    const isCtrlOrCmd = Boolean(ctrlOrCmd);

    const existingIdx = this.shortcuts.findIndex(
      sc => sc.extId === ownerId && sc.key === normalizedKey && sc.shift === isShift && sc.ctrlOrCmd === isCtrlOrCmd
    );
    const entry = {
      extId: ownerId,
      key: normalizedKey,
      shift: isShift,
      ctrlOrCmd: isCtrlOrCmd,
      description: description || '',
      handler
    };
    if (existingIdx >= 0) {
      this.shortcuts[existingIdx] = entry;
    } else {
      this.shortcuts.push(entry);
    }
  },

  handleKeyboard(e) {
    if (!e || !e.key || this.shortcuts.length === 0) return false;

    const isCtrlOrCmd = Boolean(e.metaKey || e.ctrlKey);
    const isShift = Boolean(e.shiftKey);
    const eventKey = e.key.toLowerCase();

    for (const sc of this.shortcuts) {
      if (sc.key === eventKey && sc.ctrlOrCmd === isCtrlOrCmd && sc.shift === isShift) {
        try {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          sc.handler(e);
          return true;
        } catch (err) {
          console.warn(`[Extensions] Error handling shortcut '${sc.key}':`, err);
          return true;
        }
      }
    }
    return false;
  }
};

const StudioExtensions = Object.freeze({
  registerFeature: (extIdOrFn, maybeFn) => ExtensionHost.registerFeature(extIdOrFn, maybeFn)
});

if (typeof window !== 'undefined') {
  window.ExtensionHost = ExtensionHost;
  window.StudioExtensions = StudioExtensions;
}
if (typeof globalThis !== 'undefined') {
  globalThis.ExtensionHost = ExtensionHost;
  globalThis.StudioExtensions = StudioExtensions;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ExtensionHost,
    StudioExtensions
  };
}
