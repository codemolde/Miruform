/* Miruform Sample Add-on: Chromatic Value Filter
 * Adds a special multi-mode artist filter tool (Value Heatmap, Contour Edges,
 * Old Master Sepia, and Chroma Check) for Reference Board and Study (SRS) modes.
 */
(function () {
  if (!window.StudioExtensions || typeof window.StudioExtensions.registerFeature !== 'function') {
    console.warn('[Chromatic Value Filter] StudioExtensions API not available.');
    return;
  }

  const EXT_ID = 'chromatic-value-filter';
  const STYLE_ID = 'ext-cvm-styles';
  const SVG_ID = 'ext-cvm-svg-defs';
  const BODY_ACTIVE_CLASS = 'ext-cvm-active';

  const FILTER_MODES = [
    {
      id: 'heatmap',
      label: 'Value Map',
      shortLabel: 'Value Map',
      description: '6-band false-color luminance map (indigo shadow to ivory highlight) for reading big value masses.',
      cssFilter: 'url(#ext-cvm-heatmap)'
    },
    {
      id: 'edges',
      label: 'Contour Edges',
      shortLabel: 'Contours',
      description: 'High-contrast charcoal edge extraction on warm paper tint to study major shapes and angles.',
      cssFilter: 'url(#ext-cvm-edges)'
    },
    {
      id: 'sepia',
      label: 'Old Master Sepia',
      shortLabel: 'Sepia',
      description: 'Warm bistre/sepia chiaroscuro glaze with boosted midtone contrast for tonal sketching.',
      cssFilter: 'sepia(0.92) contrast(1.22) brightness(0.96) saturate(1.15)'
    },
    {
      id: 'chroma',
      label: 'Chroma Check',
      shortLabel: 'Chroma',
      description: 'Boosted saturation to reveal subtle warm and cool temperature shifts inside muted colors.',
      cssFilter: 'saturate(2.6) contrast(1.08)'
    }
  ];

  const HEATMAP_SWATCHES = [
    { color: '#140D3D', label: 'Occlusion' },
    { color: '#2447AD', label: 'Core Shadow' },
    { color: '#1F9EAD', label: 'Dark Mid' },
    { color: '#D98F29', label: 'Light Mid' },
    { color: '#F5D16B', label: 'Light' },
    { color: '#FFFAE0', label: 'Highlight' }
  ];

  const ICON_PRISM = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L2 20h20L12 2z"/><path d="M12 2v18"/><path d="M7 11l10 5"/></svg>';
  const ICON_SLIDERS = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>';

  const prevState = window.__extCvmState || {};
  const state = {
    enabled: Boolean(prevState.enabled),
    mode: FILTER_MODES.some(m => m.id === prevState.mode) ? prevState.mode : 'heatmap',
    invert: Boolean(prevState.invert),
    applyToBoard: prevState.applyToBoard !== undefined ? Boolean(prevState.applyToBoard) : true
  };
  window.__extCvmState = state;

  function getModeConfig(modeId) {
    return FILTER_MODES.find(m => m.id === modeId) || FILTER_MODES[0];
  }

  function removeExistingNode(id) {
    const el = document.getElementById(id);
    if (el && el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  function injectSvgDefs() {
    removeExistingNode(SVG_ID);
    const NS = 'http://www.w3.org/2000/svg';
    if (typeof document === 'undefined' || !document.createElementNS || !document.body) return;

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('id', SVG_ID);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.style.width = '0';
    svg.style.height = '0';
    svg.style.overflow = 'hidden';
    svg.style.pointerEvents = 'none';

    svg.innerHTML = [
      '<defs>',
      '  <filter id="ext-cvm-heatmap" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">',
      '    <feColorMatrix type="matrix" result="luma" values="',
      '      0.2126 0.7152 0.0722 0 0',
      '      0.2126 0.7152 0.0722 0 0',
      '      0.2126 0.7152 0.0722 0 0',
      '      0      0      0      1 0" />',
      '    <feComponentTransfer in="luma" color-interpolation-filters="sRGB">',
      '      <feFuncR type="discrete" tableValues="0.08 0.14 0.12 0.85 0.96 1.00" />',
      '      <feFuncG type="discrete" tableValues="0.05 0.28 0.62 0.56 0.82 0.98" />',
      '      <feFuncB type="discrete" tableValues="0.24 0.68 0.68 0.16 0.42 0.86" />',
      '    </feComponentTransfer>',
      '  </filter>',
      '  <filter id="ext-cvm-edges" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">',
      '    <feColorMatrix type="matrix" result="luma" values="',
      '      0.2126 0.7152 0.0722 0 0',
      '      0.2126 0.7152 0.0722 0 0',
      '      0.2126 0.7152 0.0722 0 0',
      '      0      0      0      1 0" />',
      '    <feConvolveMatrix in="luma" order="3 3" preserveAlpha="true" divisor="1" bias="0"',
      '      kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" result="edge" />',
      '    <feComponentTransfer in="edge" color-interpolation-filters="sRGB">',
      '      <feFuncR type="linear" slope="-2.8" intercept="1.05" />',
      '      <feFuncG type="linear" slope="-2.8" intercept="1.02" />',
      '      <feFuncB type="linear" slope="-2.8" intercept="0.96" />',
      '    </feComponentTransfer>',
      '  </filter>',
      '</defs>'
    ].join('\n');

    document.body.appendChild(svg);
  }

  function injectStyles() {
    removeExistingNode(STYLE_ID);
    if (typeof document === 'undefined' || !document.head) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '/* Chromatic Value Filter add-on styles (zero continuous animations) */',
      '#session-image-container.ext-cvm-active #session-image,',
      'body.ext-cvm-active.ext-cvm-board-on #board-gallery-grid .board-ref-card img {',
      '  filter: var(--ext-cvm-filter, none) !important;',
      '}',
      '.ext-cvm-panel {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 14px;',
      '  padding: 4px 2px;',
      '}',
      '.ext-cvm-status-row {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 10px;',
      '  padding: 10px 12px;',
      '  border-radius: 6px;',
      '  background: #242424;',
      '  border: 1px solid #303030;',
      '}',
      '.ext-cvm-status-text {',
      '  font-size: 12px;',
      '  color: #d4d4d4;',
      '}',
      '.ext-cvm-modes-grid {',
      '  display: grid;',
      '  grid-template-columns: repeat(2, minmax(0, 1fr));',
      '  gap: 8px;',
      '}',
      '.ext-cvm-mode-btn {',
      '  text-align: left;',
      '  padding: 10px 12px;',
      '  border-radius: 6px;',
      '  background: #202020;',
      '  border: 1px solid #303030;',
      '  color: #e5e5e5;',
      '  cursor: pointer;',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 4px;',
      '  transition: background-color 0.15s ease, border-color 0.15s ease;',
      '}',
      '.ext-cvm-mode-btn:hover {',
      '  background: #282828;',
      '  border-color: #444;',
      '}',
      '.ext-cvm-mode-btn.active {',
      '  background: #2e261b;',
      '  border-color: #d97706;',
      '}',
      '.ext-cvm-mode-title {',
      '  font-size: 12px;',
      '  font-weight: 600;',
      '  color: #f5f5f5;',
      '}',
      '.ext-cvm-mode-btn.active .ext-cvm-mode-title {',
      '  color: #f59e0b;',
      '}',
      '.ext-cvm-mode-desc {',
      '  font-size: 11px;',
      '  line-height: 1.4;',
      '  color: #9a9a9a;',
      '}',
      '.ext-cvm-legend {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  gap: 6px;',
      '  padding-top: 2px;',
      '}',
      '.ext-cvm-swatch {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 5px;',
      '  font-size: 10px;',
      '  color: #b5b5b5;',
      '  background: #202020;',
      '  border: 1px solid #2e2e2e;',
      '  border-radius: 4px;',
      '  padding: 3px 6px;',
      '}',
      '.ext-cvm-swatch-dot {',
      '  width: 10px;',
      '  height: 10px;',
      '  border-radius: 2px;',
      '  border: 1px solid rgba(255, 255, 255, 0.25);',
      '  flex-shrink: 0;',
      '}',
      '.ext-cvm-options {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  gap: 14px;',
      '  padding: 8px 12px;',
      '  border-radius: 6px;',
      '  background: #202020;',
      '  border: 1px solid #2e2e2e;',
      '}',
      '.ext-cvm-check {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 7px;',
      '  font-size: 12px;',
      '  color: #d4d4d4;',
      '  cursor: pointer;',
      '  user-select: none;',
      '}',
      '.ext-cvm-hint {',
      '  font-size: 11px;',
      '  color: #888;',
      '  margin: 0;',
      '}'
    ].join('\n');

    document.head.appendChild(style);
  }

  function applyFilterState() {
    if (typeof document === 'undefined') return;
    const modeCfg = getModeConfig(state.mode);
    const filterValue = state.invert
      ? `${modeCfg.cssFilter} invert(1)`
      : modeCfg.cssFilter;

    if (document.documentElement && document.documentElement.style && document.documentElement.style.setProperty) {
      document.documentElement.style.setProperty('--ext-cvm-filter', state.enabled ? filterValue : 'none');
    }

    const stageContainer = document.getElementById('session-image-container');
    if (stageContainer && stageContainer.classList) {
      stageContainer.classList.toggle(BODY_ACTIVE_CLASS, state.enabled);
    }

    if (document.body && document.body.classList) {
      document.body.classList.toggle(BODY_ACTIVE_CLASS, state.enabled);
      document.body.classList.toggle('ext-cvm-board-on', state.applyToBoard);
    }

    const toggleBtn = document.getElementById('btn-ext-cvm-toggle');
    if (toggleBtn && toggleBtn.classList) {
      toggleBtn.classList.toggle('active', state.enabled);
      toggleBtn.title = `Chromatic Value Filter (${modeCfg.label}${state.enabled ? ' — ON' : ' — OFF'}) [Shift+F]`;
      const labelSpan = toggleBtn.querySelector ? toggleBtn.querySelector('.hud-label') : null;
      if (labelSpan) {
        labelSpan.textContent = state.enabled ? modeCfg.shortLabel : 'Value Map';
      }
    }
  }

  function renderPanelContent(container) {
    if (!container) return;
    container.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'ext-cvm-panel';

    const modeCfg = getModeConfig(state.mode);

    const statusRow = document.createElement('div');
    statusRow.className = 'ext-cvm-status-row';

    const statusText = document.createElement('span');
    statusText.className = 'ext-cvm-status-text';
    statusText.textContent = state.enabled
      ? `Active: ${modeCfg.label}${state.invert ? ' (Inverted)' : ''}`
      : `Off — selected mode: ${modeCfg.label}`;

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = state.enabled ? 'btn btn-primary btn-small' : 'btn btn-secondary btn-small';
    toggleBtn.textContent = state.enabled ? 'Turn Off' : 'Turn On';
    toggleBtn.addEventListener('click', () => {
      state.enabled = !state.enabled;
      applyFilterState();
      renderPanelContent(container);
    });

    statusRow.appendChild(statusText);
    statusRow.appendChild(toggleBtn);
    root.appendChild(statusRow);

    const grid = document.createElement('div');
    grid.className = 'ext-cvm-modes-grid';
    FILTER_MODES.forEach((mode) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ext-cvm-mode-btn${state.mode === mode.id ? ' active' : ''}`;

      const titleEl = document.createElement('span');
      titleEl.className = 'ext-cvm-mode-title';
      titleEl.textContent = mode.label;

      const descEl = document.createElement('span');
      descEl.className = 'ext-cvm-mode-desc';
      descEl.textContent = mode.description;

      btn.appendChild(titleEl);
      btn.appendChild(descEl);
      btn.addEventListener('click', () => {
        state.mode = mode.id;
        state.enabled = true;
        persistState();
        applyFilterState();
        renderPanelContent(container);
      });
      grid.appendChild(btn);
    });
    root.appendChild(grid);

    if (state.mode === 'heatmap') {
      const legend = document.createElement('div');
      legend.className = 'ext-cvm-legend';
      HEATMAP_SWATCHES.forEach((sw) => {
        const chip = document.createElement('span');
        chip.className = 'ext-cvm-swatch';
        const dot = document.createElement('span');
        dot.className = 'ext-cvm-swatch-dot';
        dot.style.background = sw.color;
        const lbl = document.createElement('span');
        lbl.textContent = sw.label;
        chip.appendChild(dot);
        chip.appendChild(lbl);
        legend.appendChild(chip);
      });
      root.appendChild(legend);
    }

    const opts = document.createElement('div');
    opts.className = 'ext-cvm-options';

    const invertLabel = document.createElement('label');
    invertLabel.className = 'ext-cvm-check';
    const invertChk = document.createElement('input');
    invertChk.type = 'checkbox';
    invertChk.checked = state.invert;
    invertChk.addEventListener('change', () => {
      state.invert = Boolean(invertChk.checked);
      persistState();
      applyFilterState();
      renderPanelContent(container);
    });
    const invertText = document.createElement('span');
    invertText.textContent = 'Invert output';
    invertLabel.appendChild(invertChk);
    invertLabel.appendChild(invertText);

    const boardLabel = document.createElement('label');
    boardLabel.className = 'ext-cvm-check';
    const boardChk = document.createElement('input');
    boardChk.type = 'checkbox';
    boardChk.checked = state.applyToBoard;
    boardChk.addEventListener('change', () => {
      state.applyToBoard = Boolean(boardChk.checked);
      persistState();
      applyFilterState();
    });
    const boardText = document.createElement('span');
    boardText.textContent = 'Also apply in Reference Board grid';
    boardLabel.appendChild(boardChk);
    boardLabel.appendChild(boardText);

    opts.appendChild(invertLabel);
    opts.appendChild(boardLabel);
    root.appendChild(opts);

    const hint = document.createElement('p');
    hint.className = 'ext-cvm-hint';
    hint.textContent = 'Shortcut: Shift+F toggles the filter in both Study (SRS) and Reference Board modes.';
    root.appendChild(hint);

    container.appendChild(root);
  }

  let activeApi = null;
  function persistState() {
    if (!activeApi || typeof activeApi.setSetting !== 'function') return;
    activeApi.setSetting('mode', state.mode).catch(() => {});
    activeApi.setSetting('invert', state.invert).catch(() => {});
    activeApi.setSetting('applyToBoard', state.applyToBoard).catch(() => {});
  }

  window.StudioExtensions.registerFeature((api) => {
    activeApi = api;
    injectSvgDefs();
    injectStyles();

    let panelContainer = null;
    const panel = api.registerPanel({
      id: `${EXT_ID}-panel`,
      title: 'Chromatic Value Filter',
      mount: (container) => {
        panelContainer = container;
        renderPanelContent(container);
      }
    });

    function toggleFilter() {
      state.enabled = !state.enabled;
      applyFilterState();
      if (panelContainer) renderPanelContent(panelContainer);
    }

    api.registerToolbarAction({
      id: 'cvm-toggle',
      label: 'Value Map',
      category: 'tonal',
      iconSvg: ICON_PRISM,
      shortcutHint: 'Shift+F',
      onClick: toggleFilter
    });

    api.registerToolbarAction({
      id: 'cvm-modes',
      label: 'Filter Modes',
      category: 'tonal',
      iconSvg: ICON_SLIDERS,
      onClick: () => {
        if (panelContainer) renderPanelContent(panelContainer);
        if (panel && typeof panel.open === 'function') panel.open();
      }
    });

    api.registerShortcut({
      key: 'f',
      shift: true,
      ctrlOrCmd: false,
      description: 'Toggle Chromatic Value Filter',
      handler: toggleFilter
    });

    // Hydrate persisted preferences from state.json
    if (typeof api.getAllSettings === 'function') {
      api.getAllSettings().then((saved) => {
        if (!saved || typeof saved !== 'object') return;
        if (FILTER_MODES.some(m => m.id === saved.mode)) state.mode = saved.mode;
        if (typeof saved.invert === 'boolean') state.invert = saved.invert;
        if (typeof saved.applyToBoard === 'boolean') state.applyToBoard = saved.applyToBoard;
        applyFilterState();
        if (panelContainer) renderPanelContent(panelContainer);
      }).catch(() => {});
    }

    api.onUnload(() => {
      state.enabled = false;
      applyFilterState();
      removeExistingNode(SVG_ID);
      removeExistingNode(STYLE_ID);
      if (document.body) {
        document.body.classList.remove(BODY_ACTIVE_CLASS, 'ext-cvm-board-on');
      }
      if (document.documentElement) {
        document.documentElement.style.removeProperty('--ext-cvm-filter');
      }
      panelContainer = null;
      activeApi = null;
    });

    applyFilterState();
  });
})();
