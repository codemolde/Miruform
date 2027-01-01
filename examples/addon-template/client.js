/* Miruform Starter Add-on Template (clientEntry)
 * Demonstrates: dock categories, panels, stage modes, shortcuts, lifecycle hooks,
 * persisted settings, Electron main IPC (invokeMain), and clean onUnload teardown.
 */
(function () {
  if (!window.StudioExtensions || typeof window.StudioExtensions.registerFeature !== 'function') {
    return;
  }

  const ICON_SPARK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></svg>';

  window.StudioExtensions.registerFeature((api) => {
    const sessionLog = [];
    let panelBody = null;
    let noteText = '';

    function renderPanel() {
      if (!panelBody) return;
      const recent = sessionLog.slice(-5).map((item) => `<li>${api.esc(item)}</li>`).join('') || '<li>No session events yet.</li>';
      panelBody.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;">
            <span>Persisted Note (saved via <code>api.setSetting</code>)</span>
            <input type="text" class="ext-tpl-note-input" value="${api.esc(noteText)}" placeholder="Type a studio reminder..." style="padding:6px 8px;border-radius:5px;border:1px solid rgba(255,255,255,0.15);background:rgba(0,0,0,0.2);color:inherit;">
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-small ext-tpl-ping-server">Ping Server Route</button>
            <button type="button" class="btn btn-secondary btn-small ext-tpl-ping-main">Ping Main IPC</button>
          </div>
          <div class="ext-tpl-output" style="font-size:12px;opacity:0.85;"></div>
          <div>
            <div style="font-size:11px;text-transform:uppercase;opacity:0.65;margin-bottom:4px;">Recent Lifecycle Events</div>
            <ul style="margin:0;padding-left:18px;font-size:12px;line-height:1.5;">${recent}</ul>
          </div>
        </div>
      `;

      const input = panelBody.querySelector('.ext-tpl-note-input');
      const output = panelBody.querySelector('.ext-tpl-output');

      if (input) {
        input.addEventListener('change', async () => {
          noteText = input.value;
          try {
            await api.setSetting('note', noteText);
            if (output) output.textContent = 'Saved note to state.json.';
          } catch (err) {
            if (output) output.textContent = `Save failed: ${err.message}`;
          }
        });
      }

      const serverBtn = panelBody.querySelector('.ext-tpl-ping-server');
      if (serverBtn) {
        serverBtn.addEventListener('click', async () => {
          try {
            const res = await fetch(`/api/ext/${encodeURIComponent(api.extId)}/ping`);
            const data = await res.json();
            if (output) output.textContent = `Server: ${JSON.stringify(data)}`;
          } catch (err) {
            if (output) output.textContent = `Server error: ${err.message}`;
          }
        });
      }

      const mainBtn = panelBody.querySelector('.ext-tpl-ping-main');
      if (mainBtn) {
        mainBtn.addEventListener('click', async () => {
          try {
            const res = await api.invokeMain('ping', { timestamp: Date.now() });
            if (output) output.textContent = `Main IPC: ${JSON.stringify(res)}`;
          } catch (err) {
            if (output) output.textContent = `Main IPC unavailable: ${err.message}`;
          }
        });
      }
    }

    // 1. Register a modal panel
    const panel = api.registerPanel({
      id: 'addon-template-panel',
      title: 'Add-on Template',
      mount: (container) => {
        panelBody = container;
        renderPanel();
      }
    });

    // 2. Register a toolbar button inside the Critique dock category
    api.registerToolbarAction({
      id: 'addon-template-open',
      label: 'Template',
      category: 'critique',
      iconSvg: ICON_SPARK,
      shortcutHint: 'Shift+T',
      onClick: () => {
        renderPanel();
        if (panel) panel.open();
      }
    });

    // 3. Register a custom stage mode (auto-surfaces in the built-in stage picker)
    api.registerStageMode({
      id: 'addon-template-stage',
      label: 'Template Stage',
      onEnter: (stageHost) => {
        stageHost.innerHTML = '<div style="padding:24px;text-align:center;"><h3>Template Stage Mode</h3><p>Switch back to <strong>Reference</strong> using the top pill bar.</p></div>';
      },
      onExit: () => {}
    });

    // 4. Register a keyboard shortcut (auto-deduplicated on reload)
    api.registerShortcut({
      key: 't',
      shift: true,
      ctrlOrCmd: false,
      description: 'Toggle Add-on Template Panel',
      handler: () => {
        renderPanel();
        if (panel) panel.toggle();
      }
    });

    // 5. Subscribe to studio lifecycle hooks (auto-unsubscribed on unload)
    api.onDeckOpen(({ deck }) => {
      sessionLog.push(`Deck opened: ${deck ? deck.name : 'unknown'}`);
      renderPanel();
    });
    api.onSessionStart(({ mode, queueLength }) => {
      sessionLog.push(`Session started (${mode}, ${queueLength} cards)`);
      renderPanel();
    });
    api.onCardChange(({ image }) => {
      sessionLog.push(`Card shown: ${image ? image.name : 'unknown'}`);
      renderPanel();
    });
    api.onRate(({ difficulty }) => {
      sessionLog.push(`Card rated: ${difficulty}`);
      renderPanel();
    });
    api.onSessionEnd(() => {
      sessionLog.push('Session ended');
      renderPanel();
    });

    // 6. Hydrate persisted settings
    api.getSetting('note', '').then((saved) => {
      noteText = typeof saved === 'string' ? saved : '';
      renderPanel();
    }).catch(() => {});

    // 7. Clean up custom resources when disabled, reloaded, or deleted
    api.onUnload(() => {
      panelBody = null;
      sessionLog.length = 0;
    });
  });
})();
