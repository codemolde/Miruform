const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const vm = require('vm');

const {
  app,
  startServer,
  loadExtensions,
  loadedExtensions,
  extensionAllowedFolders,
  isPathAllowedInRegisteredDecks,
  clearLoadedExtensions
} = require('../server.js');

const {
  loadMainExtensions,
  loadedMainExtensions,
  extensionMenuItems,
  clearLoadedMainExtensions,
  setMainWindow,
  setServerPort
} = require('../electron-main.js');

const { loadFrontendCode } = require('./helpers/load-frontend.js');
const appJsCode = loadFrontendCode();
const styleCssCode = fs.readFileSync(path.join(__dirname, '../public/style.css'), 'utf8');
const indexHtmlCode = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

// Minimal 1x1 transparent PNG buffer for testing image serving
const TINY_PNG_BUFFER = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2d450000000049454e44ae426082', 'hex');

function makeRequest(port, options = {}) {
  return new Promise((resolve, reject) => {
    const reqOptions = {
      hostname: '127.0.0.1',
      port,
      path: options.path || '/api/extensions',
      method: options.method || 'GET',
      headers: { ...options.headers }
    };

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    });

    req.on('error', reject);

    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

function setupTestDOM() {
  const elements = new Map();

  function makeElement(id, tagName = 'div') {
    const classList = new Set();
    const listeners = {};
    const attributes = {};
    const children = [];
    let textContent = '';
    let innerHTML = '';

    const el = {
      id,
      tagName: tagName.toUpperCase(),
      dataset: {},
      style: {},
      value: '',
      title: '',
      type: 'button',
      get className() { return Array.from(classList).join(' '); },
      set className(v) {
        classList.clear();
        (v || '').split(/\s+/).filter(Boolean).forEach(c => classList.add(c));
      },
      setAttribute(k, v) { attributes[k] = String(v); },
      getAttribute(k) { return attributes[k] !== undefined ? attributes[k] : null; },
      get textContent() { return textContent; },
      set textContent(v) { textContent = String(v); },
      get innerHTML() { return innerHTML; },
      set innerHTML(v) { innerHTML = String(v); },
      classList: {
        add(...cls) { cls.forEach(c => classList.add(c)); },
        remove(...cls) { cls.forEach(c => classList.delete(c)); },
        contains(c) { return classList.has(c); },
        toggle(c, force) {
          if (force !== undefined) {
            if (force) classList.add(c);
            else classList.delete(c);
            return force;
          }
          if (classList.has(c)) {
            classList.delete(c);
            return false;
          } else {
            classList.add(c);
            return true;
          }
        }
      },
      addEventListener(event, fn) {
        if (!listeners[event]) listeners[event] = [];
        listeners[event].push(fn);
      },
      removeEventListener(event, fn) {
        if (!listeners[event]) return;
        listeners[event] = listeners[event].filter(f => f !== fn);
      },
      dispatchEvent(event) {
        if (listeners[event.type]) {
          listeners[event.type].forEach(fn => fn(event));
        }
      },
      click() {
        if (listeners['click']) {
          listeners['click'].forEach(fn => fn({ type: 'click', target: el }));
        }
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          return children.find(ch => ch.classList && ch.classList.contains(cls)) || null;
        }
        return null;
      },
      querySelectorAll() { return []; },
      appendChild(child) {
        children.push(child);
        child.parentNode = el;
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) children.splice(idx, 1);
        child.parentNode = null;
        return child;
      }
    };
    elements.set(id, el);
    return el;
  }

  // Pre-seed layout elements
  makeElement('dock-tools-container');
  makeElement('image-stage');
  makeElement('image-frame');
  makeElement('session-image-container');
  makeElement('view-session');

  const headEl = makeElement('head', 'head');
  const bodyEl = makeElement('body', 'body');

  const mockDocument = {
    activeElement: null,
    head: headEl,
    body: bodyEl,
    getElementById(id) { return elements.get(id) || null; },
    querySelector(sel) {
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const el of elements.values()) {
          if (el.classList && el.classList.contains(cls)) return el;
        }
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const matches = [];
        for (const el of elements.values()) {
          if (el.classList && el.classList.contains(cls)) matches.push(el);
        }
        return matches;
      }
      return [];
    },
    createElement(tag) {
      const generatedId = 'gen_' + Math.random().toString(36).slice(2, 8);
      return makeElement(generatedId, tag);
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const mockWindow = {
    document: mockDocument,
    location: { search: '' },
    navigator: { userAgent: 'test-agent' },
    localStorage: {
      _data: new Map(),
      getItem(k) { return this._data.get(k) || null; },
      setItem(k, v) { this._data.set(k, String(v)); },
      removeItem(k) { this._data.delete(k); }
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const context = {
    window: mockWindow,
    document: mockDocument,
    localStorage: mockWindow.localStorage,
    navigator: { userAgent: 'test-agent' },
    location: { search: '' },
    console,
    setTimeout,
    clearTimeout,
    Date: global.Date
  };

  vm.createContext(context);
  vm.runInContext(appJsCode, context);

  return { context, elements, mockDocument, mockWindow };
}

test('Extension Host Test Suite', async (t) => {
  let serverInstance = null;
  let testPort = null;
  let tempUserDir = null;
  let extensionsDir = null;

  t.before(async () => {
    tempUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artpractice-user-test-'));
    extensionsDir = path.join(tempUserDir, 'extensions');

    // Notice: we do NOT create the 'extensions' folder yet so we can test requirement 1
    const started = await startServer(0);
    serverInstance = started.server;
    testPort = started.port;
    setServerPort(testPort);
  });

  t.after(() => {
    if (serverInstance && serverInstance.close) {
      serverInstance.close();
    }
    clearLoadedExtensions();
    clearLoadedMainExtensions();
    try {
      if (tempUserDir) fs.rmSync(tempUserDir, { recursive: true, force: true });
    } catch (e) { }
  });

  // =========================================================================
  // REQUIREMENT 1
  // =========================================================================
  await t.test('1. Core boots cleanly and GET /api/extensions returns [] when no extensions folder exists', async () => {
    clearLoadedExtensions();
    clearLoadedMainExtensions();

    // Verify extensions folder does not exist
    const nonExistentExtPath = path.join(tempUserDir, 'extensions');
    assert.equal(fs.existsSync(nonExistentExtPath), false, 'Extensions folder does not exist yet');

    // Load with searchDir pointing to the missing folder
    assert.doesNotThrow(() => {
      loadExtensions({ searchDirs: [nonExistentExtPath] });
    });

    // Request GET /api/extensions
    const res = await makeRequest(testPort, {
      path: '/api/extensions',
      headers: { host: `127.0.0.1:${testPort}` }
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), [], 'GET /api/extensions returns empty array []');
  });

  // =========================================================================
  // REQUIREMENT 2
  // =========================================================================
  await t.test('2. Valid test extension fixture in temporary USERDATA_DIR/extensions/test-addon mounts route & serves client.js', async () => {
    clearLoadedExtensions();

    extensionsDir = path.join(tempUserDir, 'extensions');
    const testAddonDir = path.join(extensionsDir, 'test-addon');
    fs.mkdirSync(testAddonDir, { recursive: true });

    // Write manifest.json
    const manifest = {
      id: 'test-addon',
      name: 'Test Addon Extension',
      version: '1.0.0',
      serverEntry: 'server.js',
      clientEntry: 'client.js'
    };
    fs.writeFileSync(path.join(testAddonDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

    // Write server.js (mounts /ping)
    const serverScript = `
      module.exports = {
        registerFeature: (api) => {
          api.registerRoute('GET', '/ping', (req, res) => {
            res.json({ pong: true, extension: 'test-addon' });
          });
        }
      };
    `;
    fs.writeFileSync(path.join(testAddonDir, 'server.js'), serverScript);

    // Write client.js
    const clientScript = `/* test-addon client script */\nwindow.__testAddonLoaded = true;`;
    fs.writeFileSync(path.join(testAddonDir, 'client.js'), clientScript);

    // Discover extensions
    loadExtensions({ searchDirs: [extensionsDir] });

    // A. Verify GET /api/extensions returns the loaded extension metadata
    const resMeta = await makeRequest(testPort, {
      path: '/api/extensions',
      headers: { host: `127.0.0.1:${testPort}` }
    });
    assert.equal(resMeta.statusCode, 200);
    const metaList = JSON.parse(resMeta.body);
    const item = metaList.find(e => e.id === 'test-addon');
    assert.ok(item, 'test-addon is returned in /api/extensions');
    assert.equal(item.name, 'Test Addon Extension');
    assert.equal(item.version, '1.0.0');
    assert.equal(item.hasClient, true);

    // B. Verify GET /api/ext/test-addon/ping returns mounted route response
    const resPing = await makeRequest(testPort, {
      path: '/api/ext/test-addon/ping',
      headers: { host: `127.0.0.1:${testPort}` }
    });
    assert.equal(resPing.statusCode, 200);
    const pingData = JSON.parse(resPing.body);
    assert.deepEqual(pingData, { pong: true, extension: 'test-addon' });

    // C. Verify GET /api/ext/test-addon/client.js serves JS file with required headers
    const resClient = await makeRequest(testPort, {
      path: '/api/ext/test-addon/client.js',
      headers: { host: `127.0.0.1:${testPort}` }
    });
    assert.equal(resClient.statusCode, 200);
    assert.ok(
      resClient.headers['content-type'].includes('application/javascript'),
      `Content-Type must be application/javascript, got ${resClient.headers['content-type']}`
    );
    assert.equal(resClient.headers['x-content-type-options'], 'nosniff');
    assert.equal(resClient.headers['cache-control'], 'no-store');
    assert.equal(resClient.body.trim(), clientScript.trim());
  });

  // =========================================================================
  // REQUIREMENT 3
  // =========================================================================
  await t.test('3. Malformed manifest.json, invalid IDs, and throwing registerFeature are isolated without crashing', async () => {
    // A. Path traversal / invalid extension ID
    const badIdDir = path.join(extensionsDir, 'bad-id-addon');
    fs.mkdirSync(badIdDir, { recursive: true });
    fs.writeFileSync(path.join(badIdDir, 'manifest.json'), JSON.stringify({
      id: '../evil',
      name: 'Evil Path Traversal',
      version: '1.0.0'
    }));

    // B. Malformed JSON manifest
    const malformedDir = path.join(extensionsDir, 'malformed-json');
    fs.mkdirSync(malformedDir, { recursive: true });
    fs.writeFileSync(path.join(malformedDir, 'manifest.json'), '{ broken: json [');

    // C. Extension whose registerFeature() throws an unhandled error
    const throwDir = path.join(extensionsDir, 'throw-addon');
    fs.mkdirSync(throwDir, { recursive: true });
    fs.writeFileSync(path.join(throwDir, 'manifest.json'), JSON.stringify({
      id: 'throw-addon',
      name: 'Throwing Addon',
      version: '1.0.0',
      serverEntry: 'server.js'
    }));
    fs.writeFileSync(path.join(throwDir, 'server.js'), `
      module.exports = {
        registerFeature: () => {
          throw new Error('Fatal explosion inside extension registerFeature');
        }
      };
    `);

    // D. Safe, working extension alongside broken ones
    const safeDir = path.join(extensionsDir, 'safe-addon');
    fs.mkdirSync(safeDir, { recursive: true });
    fs.writeFileSync(path.join(safeDir, 'manifest.json'), JSON.stringify({
      id: 'safe-addon',
      name: 'Safe Addon',
      version: '1.0.0',
      serverEntry: 'server.js'
    }));
    fs.writeFileSync(path.join(safeDir, 'server.js'), `
      module.exports = {
        registerFeature: (api) => {
          api.registerRoute('GET', '/status', (req, res) => res.json({ safe: true }));
        }
      };
    `);

    // Loading extensions must NOT throw and must isolate each failure
    assert.doesNotThrow(() => {
      loadExtensions({ searchDirs: [extensionsDir] });
    });

    assert.equal(loadedExtensions.has('../evil'), false, '../evil was rejected');
    assert.equal(loadedExtensions.has('malformed-json'), false, 'malformed-json was rejected');
    assert.equal(loadedExtensions.has('throw-addon'), false, 'throw-addon was skipped after throwing');
    assert.equal(loadedExtensions.has('safe-addon'), true, 'safe-addon was loaded despite adjacent errors');

    // Verify safe-addon route responds cleanly
    const resSafe = await makeRequest(testPort, {
      path: '/api/ext/safe-addon/status',
      headers: { host: `127.0.0.1:${testPort}` }
    });
    assert.equal(resSafe.statusCode, 200);
    assert.deepEqual(JSON.parse(resSafe.body), { safe: true });
  });

  // =========================================================================
  // REQUIREMENT 4
  // =========================================================================
  await t.test('4. /api/ext/* endpoints enforce the Origin Gate (rejecting spoofed Host and Sec-Fetch-Site: cross-site with 403)', async () => {
    // A. Spoofed Host header -> 403
    const resSpoofedHost = await makeRequest(testPort, {
      path: '/api/ext/test-addon/ping',
      headers: { host: 'evil-attacker.com' }
    });
    assert.equal(resSpoofedHost.statusCode, 403, 'Rejected spoofed Host header with 403');
    const errHost = JSON.parse(resSpoofedHost.body);
    assert.equal(errHost.error, 'Forbidden: invalid Host header');

    // B. Sec-Fetch-Site: cross-site -> 403
    const resCrossSite = await makeRequest(testPort, {
      path: '/api/ext/test-addon/ping',
      headers: {
        host: `127.0.0.1:${testPort}`,
        'sec-fetch-site': 'cross-site'
      }
    });
    assert.equal(resCrossSite.statusCode, 403, 'Rejected Sec-Fetch-Site: cross-site with 403');
    const errCross = JSON.parse(resCrossSite.body);
    assert.equal(errCross.error, 'Forbidden: cross-site request rejected');

    // C. Null origin header -> 403
    const resNullOrigin = await makeRequest(testPort, {
      path: '/api/ext/test-addon/ping',
      headers: {
        host: `127.0.0.1:${testPort}`,
        origin: 'null'
      }
    });
    assert.equal(resNullOrigin.statusCode, 403, 'Rejected null origin with 403');

    // D. Valid trusted local origin & host -> 200
    const resValid = await makeRequest(testPort, {
      path: '/api/ext/test-addon/ping',
      headers: {
        host: `127.0.0.1:${testPort}`,
        origin: `http://127.0.0.1:${testPort}`,
        'sec-fetch-site': 'same-origin'
      }
    });
    assert.equal(resValid.statusCode, 200, 'Valid same-origin request succeeded');
  });

  // =========================================================================
  // REQUIREMENT 5
  // =========================================================================
  await t.test('5. registerAllowedFolder() grants read-only /api/image access strictly to registered directory while blocking unrelated paths with 403', async () => {
    process.env.APP_RUNTIME = 'electron';

    // Create an extension assets directory with a test image
    const folderAddonDir = path.join(extensionsDir, 'folder-addon');
    fs.mkdirSync(folderAddonDir, { recursive: true });
    const assetsDir = path.join(folderAddonDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const extImagePath = path.join(assetsDir, 'model-thumb.png');
    fs.writeFileSync(extImagePath, TINY_PNG_BUFFER);

    // Create an unrelated forbidden folder OUTSIDE userdata with an image
    const forbiddenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forbidden-outside-'));
    const forbiddenImagePath = path.join(forbiddenDir, 'secret.png');
    fs.writeFileSync(forbiddenImagePath, TINY_PNG_BUFFER);

    try {
      // Manifest for folder-addon
      fs.writeFileSync(path.join(folderAddonDir, 'manifest.json'), JSON.stringify({
        id: 'folder-addon',
        name: 'Folder Addon',
        version: '1.0.0',
        serverEntry: 'server.js'
      }));

      // Server script that calls registerAllowedFolder
      const serverScriptWithFolder = `
        const path = require('path');
        module.exports = {
          registerFeature: (api) => {
            api.registerAllowedFolder(path.join(__dirname, 'assets'));
          }
        };
      `;
      fs.writeFileSync(path.join(folderAddonDir, 'server.js'), serverScriptWithFolder);
      loadExtensions({ searchDirs: [extensionsDir] });

      // Verify folder was added to extensionAllowedFolders Set
      const realAssetsDir = fs.realpathSync(assetsDir);
      assert.equal(extensionAllowedFolders.has(realAssetsDir), true);
      assert.equal(isPathAllowedInRegisteredDecks(extImagePath), true);
      assert.equal(isPathAllowedInRegisteredDecks(forbiddenImagePath), false);

      // A. Request to registered extension asset via /api/image?path= -> 200
      const resAllowedImage = await makeRequest(testPort, {
        path: `/api/image?path=${encodeURIComponent(extImagePath)}`,
        headers: { host: `127.0.0.1:${testPort}` }
      });
      assert.equal(resAllowedImage.statusCode, 200, 'Allowed extension folder serves 200');
      assert.ok(resAllowedImage.headers['content-type'].includes('image/png'));

      // B. Request to outside forbidden path via /api/image?path= -> 403
      const resForbiddenImage = await makeRequest(testPort, {
        path: `/api/image?path=${encodeURIComponent(forbiddenImagePath)}`,
        headers: { host: `127.0.0.1:${testPort}` }
      });
      assert.equal(resForbiddenImage.statusCode, 403, 'Unregistered outside directory returns 403');
      const errData = JSON.parse(resForbiddenImage.body);
      assert.ok(errData.error.includes('Access denied') || errData.error.includes('not permitted'));
    } finally {
      delete process.env.APP_RUNTIME;
      try { fs.rmSync(forbiddenDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  // =========================================================================
  // REQUIREMENT 6
  // =========================================================================
  await t.test('6. Verify public/index.html retains zero inline <script> tags or on*= attributes', () => {
    // A. Check for any inline <script> blocks (excluding external <script src="...">)
    const inlineScriptMatch = indexHtmlCode.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi);
    assert.equal(inlineScriptMatch, null, `index.html must not contain inline <script> tags; found: ${inlineScriptMatch}`);

    // B. Check for any inline event handler attributes (e.g. onclick=, onload=, onerror=)
    const inlineHandlerMatch = indexHtmlCode.match(/\s+on[a-z]+\s*=\s*["'][^"']*["']/gi);
    assert.equal(inlineHandlerMatch, null, `index.html must not contain inline event handlers; found: ${inlineHandlerMatch}`);
  });

  // =========================================================================
  // BONUS: Comprehensive Frontend & Electron Main Extension Host Verification
  // =========================================================================
  await t.test('7. Frontend StudioExtensions registry & scoped API contracts', () => {
    const { context, mockDocument } = setupTestDOM();
    const { StudioExtensions, UI, FlashRecallManager, DeckManager } = context.window;

    // A. StudioExtensions is frozen
    assert.ok(Object.isFrozen(StudioExtensions), 'StudioExtensions is frozen');

    // B. Scoped API methods
    let scopedApi = null;
    StudioExtensions.registerFeature((api) => {
      scopedApi = api;
    });
    assert.ok(scopedApi, 'registerFeature invoked with api');
    assert.equal(typeof scopedApi.registerToolbarAction, 'function');
    assert.equal(typeof scopedApi.registerPanel, 'function');
    assert.equal(typeof scopedApi.registerStageMode, 'function');
    assert.equal(typeof scopedApi.registerShortcut, 'function');
    assert.equal(typeof scopedApi.esc, 'function');
    assert.equal(typeof scopedApi.getActiveDeck, 'function');

    // C. Toolbar action creation
    let actionClicked = false;
    scopedApi.registerToolbarAction({
      id: 'test-action',
      label: '<script>3D Gizmo',
      onClick: () => { actionClicked = true; }
    });
    const btn = mockDocument.querySelector('.ext-toolbar-action');
    assert.ok(btn, 'Toolbar button created');
    assert.ok(btn.innerHTML.includes('&lt;script&gt;3D Gizmo'), 'Escapes label with UI._esc');
    btn.click();
    assert.equal(actionClicked, true, 'onClick fired');

    // D. Shortcut dispatch & veil guard
    let shortcutFired = false;
    scopedApi.registerShortcut({
      key: 'k',
      ctrlOrCmd: true,
      handler: () => { shortcutFired = true; }
    });

    // Guard: active BLIND_DRAW veil blocks shortcut
    FlashRecallManager.phase = 'draw';
    UI.handleKeyboard({ key: 'k', metaKey: true, preventDefault() {}, stopPropagation() {} });
    assert.equal(shortcutFired, false, 'Blocked during blind draw veil');

    // Idle phase fires shortcut
    FlashRecallManager.phase = 'idle';
    UI.handleKeyboard({ key: 'k', metaKey: true, preventDefault() {}, stopPropagation() {} });
    assert.equal(shortcutFired, true, 'Fired when idle');

    // E. 0.0% idle GPU CSS check
    assert.ok(styleCssCode.includes('.ext-toolbar-slot'));
    assert.ok(styleCssCode.includes('.ext-panel-host'));
    assert.ok(styleCssCode.includes('.ext-stage-host'));
    const extCssSection = styleCssCode.slice(styleCssCode.indexOf('Extension Host Styling'));
    assert.equal(extCssSection.includes('@keyframes'), false, 'Zero continuous keyframes');
  });

  await t.test('8. Electron Main loadMainExtensions prefixes IPC and isolates child windows', async () => {
    clearLoadedMainExtensions();
    const mockMainWindow = { isDestroyed: () => false };
    const mockChildWindow = { isDestroyed: () => false };
    setMainWindow(mockMainWindow);

    const mainExtDir = path.join(extensionsDir, 'main-ext');
    fs.mkdirSync(mainExtDir, { recursive: true });
    fs.writeFileSync(path.join(mainExtDir, 'manifest.json'), JSON.stringify({
      id: 'main-ext',
      name: 'Main Ext',
      version: '1.0.0',
      mainEntry: 'main.js'
    }));
    fs.writeFileSync(path.join(mainExtDir, 'main.js'), `
      module.exports = {
        registerMainFeature: (api) => {
          api.registerIpc('ping', async (event, data) => ({ pong: true, data }));
          api.addMenuTemplate([{ id: 'menu-ext', label: 'Extension Tool' }]);
        }
      };
    `);

    const handlers = new Map();
    const mockIpcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
    let currentSenderWin = mockMainWindow;
    const mockBrowserWindow = { fromWebContents: () => currentSenderWin };

    loadMainExtensions({
      searchDirs: [extensionsDir],
      ipcMain: mockIpcMain,
      mainWindow: mockMainWindow,
      serverPort: testPort,
      BrowserWindow: mockBrowserWindow
    });

    assert.equal(extensionMenuItems.length, 1, 'Add-ons menu item registered');
    assert.ok(handlers.has('ext:main-ext:ping'), 'IPC registered with prefix ext:main-ext:ping');

    const handler = handlers.get('ext:main-ext:ping');

    // Untrusted sender rejected
    const resUntrusted = await handler({ senderFrame: { url: 'http://malicious.com' }, sender: {} });
    assert.deepEqual(resUntrusted, { error: 'Unauthorized IPC sender' });

    // Child window rejected
    currentSenderWin = mockChildWindow;
    const resChild = await handler({ senderFrame: { url: `http://127.0.0.1:${testPort}` }, sender: {} });
    assert.deepEqual(resChild, { error: 'Unauthorized: main window only' });

    // Primary main window accepted
    currentSenderWin = mockMainWindow;
    const resAllowed = await handler({ senderFrame: { url: `http://127.0.0.1:${testPort}` }, sender: {} }, { val: 42 });
    assert.deepEqual(resAllowed, { pong: true, data: { val: 42 } });

    clearLoadedMainExtensions();
    setMainWindow(null);
  });

  // =========================================================================
  // REQUIREMENT 9: Install / Reload / Delete API lifecycle (isolated USER_DATA_DIR)
  // =========================================================================
  await t.test('9. Add-ons install, update, reload, zip import, Electron trust gate, rollback, and delete APIs', async () => {
    const isolatedUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'miruform-addon-api-'));
    const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'miruform-addon-src-'));
    const prevUserData = process.env.USER_DATA_DIR;
    const prevRuntime = process.env.APP_RUNTIME;
    const serverModulePath = require.resolve('../server.js');
    const cachedOriginal = require.cache[serverModulePath];

    let isoServer = null;
    let isoPort = null;
    let isoMod = null;

    function buildStoredZipBuffer(entries) {
      const localParts = [];
      const cdParts = [];
      let offset = 0;

      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');

        const lfh = Buffer.alloc(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);
        lfh.writeUInt16LE(0, 6);
        lfh.writeUInt16LE(0, 8); // method 0 (stored)
        lfh.writeUInt16LE(0, 10);
        lfh.writeUInt16LE(0, 12);
        lfh.writeUInt32LE(0, 14);
        lfh.writeUInt32LE(dataBuf.length, 18);
        lfh.writeUInt32LE(dataBuf.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        lfh.writeUInt16LE(0, 28);

        localParts.push(lfh, nameBuf, dataBuf);

        const cdh = Buffer.alloc(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(20, 4);
        cdh.writeUInt16LE(20, 6);
        cdh.writeUInt16LE(0, 8);
        cdh.writeUInt16LE(0, 10);
        cdh.writeUInt16LE(0, 12);
        cdh.writeUInt16LE(0, 14);
        cdh.writeUInt32LE(0, 16);
        cdh.writeUInt32LE(dataBuf.length, 20);
        cdh.writeUInt32LE(dataBuf.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt16LE(0, 30);
        cdh.writeUInt16LE(0, 32);
        cdh.writeUInt16LE(0, 34);
        cdh.writeUInt16LE(0, 36);
        cdh.writeUInt32LE(0, 38);
        cdh.writeUInt32LE(offset, 42);

        cdParts.push(cdh, nameBuf);
        offset += lfh.length + nameBuf.length + dataBuf.length;
      }

      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      eocd.writeUInt16LE(0, 20);

      return Buffer.concat([...localParts, cdBuf, eocd]);
    }

    try {
      delete process.env.APP_RUNTIME;
      process.env.USER_DATA_DIR = isolatedUserData;
      delete require.cache[serverModulePath];
      isoMod = require('../server.js');
      const started = await isoMod.startServer(0);
      isoServer = started.server;
      isoPort = started.port;

      const jsonHeaders = {
        host: `127.0.0.1:${isoPort}`,
        'content-type': 'application/json'
      };

      // A. Prepare v1 folder add-on
      const addonSrc = path.join(sourceRoot, 'sample-addon');
      fs.mkdirSync(addonSrc, { recursive: true });
      fs.writeFileSync(path.join(addonSrc, 'manifest.json'), JSON.stringify({
        id: 'sample-addon',
        name: 'Sample Addon',
        version: '1.0.0',
        clientEntry: 'client.js',
        serverEntry: 'server.js'
      }));
      fs.writeFileSync(path.join(addonSrc, 'client.js'), 'window.__sampleVersion = "1.0.0";');
      fs.writeFileSync(path.join(addonSrc, 'server.js'), `
        module.exports = {
          registerFeature: (api) => {
            api.registerRoute('GET', '/version', (req, res) => res.json({ version: '1.0.0' }));
          }
        };
      `);

      // B. Electron runtime rejects untrusted folderPath until picked/trusted
      process.env.APP_RUNTIME = 'electron';
      const resBlocked = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { folderPath: addonSrc, overwrite: true }
      });
      assert.equal(resBlocked.statusCode, 403);

      isoMod.registerTrustedFolder(addonSrc);
      const resInstallV1 = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { folderPath: addonSrc, overwrite: true }
      });
      assert.equal(resInstallV1.statusCode, 200);
      const v1Data = JSON.parse(resInstallV1.body);
      assert.equal(v1Data.success, true);
      assert.equal(v1Data.extension.id, 'sample-addon');
      assert.equal(v1Data.extension.removable, true);

      const resVer1 = await makeRequest(isoPort, {
        path: '/api/ext/sample-addon/version',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resVer1.statusCode, 200);
      assert.deepEqual(JSON.parse(resVer1.body), { version: '1.0.0' });

      // C. Updating replaces server route handler (old route removed cleanly)
      fs.writeFileSync(path.join(addonSrc, 'manifest.json'), JSON.stringify({
        id: 'sample-addon',
        name: 'Sample Addon',
        version: '2.0.0',
        clientEntry: 'client.js',
        serverEntry: 'server.js'
      }));
      fs.writeFileSync(path.join(addonSrc, 'server.js'), `
        module.exports = {
          registerFeature: (api) => {
            api.registerRoute('GET', '/version', (req, res) => res.json({ version: '2.0.0' }));
          }
        };
      `);
      const resInstallV2 = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { folderPath: addonSrc, overwrite: true }
      });
      assert.equal(resInstallV2.statusCode, 200);
      const resVer2 = await makeRequest(isoPort, {
        path: '/api/ext/sample-addon/version',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resVer2.statusCode, 200);
      assert.deepEqual(JSON.parse(resVer2.body), { version: '2.0.0' });

      // D. Failed update rolls back to previous working version
      fs.writeFileSync(path.join(addonSrc, 'manifest.json'), JSON.stringify({
        id: 'sample-addon',
        name: 'Sample Addon',
        version: '3.0.0',
        serverEntry: 'server.js'
      }));
      fs.writeFileSync(path.join(addonSrc, 'server.js'), `
        module.exports = {
          registerFeature: () => { throw new Error('broken update'); }
        };
      `);
      const resFailedUpdate = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { folderPath: addonSrc, overwrite: true }
      });
      assert.equal(resFailedUpdate.statusCode, 500);
      const resAfterRollback = await makeRequest(isoPort, {
        path: '/api/ext/sample-addon/version',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resAfterRollback.statusCode, 200);
      assert.deepEqual(JSON.parse(resAfterRollback.body), { version: '2.0.0' });

      // E. Invalid zip returns 400; valid zip with empty MIME data URI installs cleanly
      const resBadZip = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { zipBase64: 'data:;base64,' + Buffer.from('not a zip file at all!').toString('base64') }
      });
      assert.equal(resBadZip.statusCode, 400);

      const zipBuf = buildStoredZipBuffer([
        {
          name: 'zip-addon/manifest.json',
          data: JSON.stringify({ id: 'zip-addon', name: 'Zip Addon', version: '1.2.3', clientEntry: 'client.js' })
        },
        {
          name: 'zip-addon/client.js',
          data: 'window.__zipAddonLoaded = true;'
        }
      ]);
      const resZipInstall = await makeRequest(isoPort, {
        path: '/api/extensions/install',
        method: 'POST',
        headers: jsonHeaders,
        body: { zipBase64: 'data:;base64,' + zipBuf.toString('base64'), overwrite: true }
      });
      assert.equal(resZipInstall.statusCode, 200);
      const zipData = JSON.parse(resZipInstall.body);
      assert.equal(zipData.extension.id, 'zip-addon');

      // Verify no temp upload/extract/backup dirs remain
      const extEntries = fs.readdirSync(path.join(isolatedUserData, 'extensions'));
      assert.equal(extEntries.some(n => n.startsWith('._')), false, `Unexpected temp entries: ${extEntries.join(', ')}`);

      // F. Reload & Delete remove extension and unregister its route
      const resReload = await makeRequest(isoPort, {
        path: '/api/extensions/reload',
        method: 'POST',
        headers: jsonHeaders
      });
      assert.equal(resReload.statusCode, 200);
      const reloadedList = JSON.parse(resReload.body).extensions;
      assert.ok(reloadedList.some(e => e.id === 'sample-addon'));
      assert.ok(reloadedList.some(e => e.id === 'zip-addon'));

      const resDelBad = await makeRequest(isoPort, {
        path: '/api/extensions/bad_id!',
        method: 'DELETE',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resDelBad.statusCode, 400);

      const resDel = await makeRequest(isoPort, {
        path: '/api/extensions/sample-addon',
        method: 'DELETE',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resDel.statusCode, 200);
      const resGone = await makeRequest(isoPort, {
        path: '/api/ext/sample-addon/version',
        headers: { host: `127.0.0.1:${isoPort}` }
      });
      assert.equal(resGone.statusCode, 404, 'Removed extension route returns 404');
    } finally {
      if (isoMod && isoMod.clearLoadedExtensions) isoMod.clearLoadedExtensions();
      if (isoServer && isoServer.close) {
        await new Promise(resolve => isoServer.close(resolve));
      }
      if (cachedOriginal) require.cache[serverModulePath] = cachedOriginal;
      else delete require.cache[serverModulePath];

      if (prevUserData === undefined) delete process.env.USER_DATA_DIR;
      else process.env.USER_DATA_DIR = prevUserData;
      if (prevRuntime === undefined) delete process.env.APP_RUNTIME;
      else process.env.APP_RUNTIME = prevRuntime;

      try { fs.rmSync(isolatedUserData, { recursive: true, force: true }); } catch (e) {}
      try { fs.rmSync(sourceRoot, { recursive: true, force: true }); } catch (e) {}
    }
  });

  // =========================================================================
  // REQUIREMENT 10: Add-ons button & modal frontend event wiring
  // =========================================================================
  await t.test('10. Add-ons button, modal interactions, Electron/web folder picking, reload, remove, and CSS', async () => {
    // Verify required DOM IDs exist in index.html
    for (const id of [
      'btn-open-addons', 'modal-addons', 'btn-close-addons', 'btn-close-addons-x',
      'btn-add-addon-folder', 'btn-add-addon-zip', 'addon-zip-input',
      'btn-reload-addons', 'input-addon-folder-path', 'btn-install-addon-path',
      'addons-status-msg', 'addons-count-badge', 'addons-list'
    ]) {
      assert.ok(indexHtmlCode.includes(`id="${id}"`), `index.html contains #${id}`);
    }

    // Verify CSS styling and folder-browser layering above #modal-addons
    assert.ok(styleCssCode.includes('.addons-modal'));
    assert.ok(styleCssCode.includes('.addon-card'));
    assert.ok(styleCssCode.includes('#modal-folder-browser'));
    const extCssSection = styleCssCode.slice(styleCssCode.indexOf('Extension Host Styling'));
    assert.equal(extCssSection.includes('@keyframes'), false, 'Zero continuous keyframes after Extension Host Styling');

    // Setup DOM with Add-ons elements and stubbed fetch
    const { context, elements, mockDocument, mockWindow } = setupTestDOM();
    const { UI, ExtensionHost } = context.window;

    function addEl(id, tag = 'div') {
      const el = mockDocument.createElement(tag);
      el.id = id;
      elements.set(id, el);
      return el;
    }

    const modalAddons = addEl('modal-addons');
    modalAddons.classList.add('hidden');
    const modalFolderBrowser = addEl('modal-folder-browser');
    modalFolderBrowser.classList.add('hidden');
    addEl('btn-open-addons', 'button');
    addEl('btn-close-addons', 'button');
    addEl('btn-close-addons-x', 'button');
    addEl('btn-add-addon-folder', 'button');
    addEl('btn-add-addon-zip', 'button');
    const zipInput = addEl('addon-zip-input', 'input');
    addEl('btn-reload-addons', 'button');
    const pathInput = addEl('input-addon-folder-path', 'input');
    addEl('btn-install-addon-path', 'button');
    const statusMsg = addEl('addons-status-msg');
    statusMsg.classList.add('hidden');
    const countBadge = addEl('addons-count-badge', 'span');
    const addonsList = addEl('addons-list');

    // Ensure bindEvents() only attaches to IDs that actually exist, stubbing unrelated layout controls
    const origGetById = mockDocument.getElementById.bind(mockDocument);
    mockDocument.getElementById = (id) => {
      const existing = origGetById(id);
      if (existing) return existing;
      const stub = addEl(id, 'button');
      stub.focus = () => {};
      return stub;
    };
    UI.bindWallpaperEvents = () => {};
    UI.bindBackupEvents = () => {};
    UI.bindFullscreenEvents = () => {};
    UI.bindSideDockEdgeAutoReveal = () => {};
    UI.syncSessionStateToElectron = () => {};
    UI.setupGlobalShortcuts = () => {};
    UI.showToast = () => {};
    UI.browseTo = async () => {};

    let installedList = [
      { id: 'my-addon', name: '<img src=x>My Addon', version: '1.0.0', hasClient: true, hasServer: false, hasMain: false, removable: true }
    ];

    // Provide querySelectorAll('.btn-remove-addon' / '.btn-toggle-addon') support on addonsList,
    // recreating fresh listener-free buttons on each innerHTML render just like a real DOM
    let removeBtn = null;
    let toggleBtn = null;
    function rebuildMockRowButtons() {
      removeBtn = addEl('mock-remove-btn', 'button');
      removeBtn.dataset.extId = 'my-addon';
      removeBtn.dataset.extName = '<img src=x>My Addon';
      toggleBtn = addEl('mock-toggle-btn', 'button');
      toggleBtn.dataset.extId = 'my-addon';
      toggleBtn.dataset.extName = '<img src=x>My Addon';
      toggleBtn.dataset.enabled = (installedList[0] && installedList[0].enabled === false) ? 'false' : 'true';
    }
    rebuildMockRowButtons();
    const origInnerDesc = Object.getOwnPropertyDescriptor(addonsList, 'innerHTML');
    Object.defineProperty(addonsList, 'innerHTML', {
      get() { return origInnerDesc.get.call(addonsList); },
      set(v) {
        origInnerDesc.set.call(addonsList, v);
        rebuildMockRowButtons();
      }
    });
    addonsList.querySelectorAll = (sel) => {
      if (installedList.length === 0) return [];
      if (sel === '.btn-remove-addon') return [removeBtn];
      if (sel === '.btn-toggle-addon') return [toggleBtn];
      return [];
    };
    const fetchCalls = [];
    context.fetch = async (url, opts = {}) => {
      fetchCalls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      if (url === '/api/extensions' && (!opts.method || opts.method === 'GET')) {
        return { ok: true, status: 200, json: async () => installedList };
      }
      if (url === '/api/extensions/install' && opts.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            extension: installedList[0],
            requiresRestartForMain: false
          })
        };
      }
      if (url === '/api/extensions/reload' && opts.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ success: true, extensions: installedList }) };
      }
      if (url === '/api/extensions/my-addon/enabled' && opts.method === 'POST') {
        const nextEnabled = Boolean(opts.body && JSON.parse(opts.body).enabled);
        installedList = installedList.map(item => item.id === 'my-addon' ? { ...item, enabled: nextEnabled } : item);
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, id: 'my-addon', enabled: nextEnabled, extension: installedList[0], requiresRestartForMain: false })
        };
      }
      if (url === '/api/extensions/my-addon' && opts.method === 'DELETE') {
        installedList = [];
        return { ok: true, status: 200, json: async () => ({ success: true, removed: 'my-addon' }) };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    };

    const reloadCalls = [];
    ExtensionHost.loadClientExtensions = async (opts) => { reloadCalls.push(opts); };
    mockWindow.confirm = () => true;
    context.confirm = () => true;

    // Bind events (must succeed and wire Add-ons button)
    UI.bindEvents();
    mockDocument.getElementById = origGetById;

    // A. Clicking Add-ons button opens modal and fetches/escapes list
    elements.get('btn-open-addons').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(modalAddons.classList.contains('hidden'), false, 'Add-ons modal opened');
    assert.equal(countBadge.textContent, '1');
    assert.ok(addonsList.innerHTML.includes('&lt;img src=x&gt;My Addon'), 'Escapes extension name');
    assert.equal(addonsList.innerHTML.includes('<img src=x>'), false, 'No unescaped HTML injection');

    // B. Clicking Install / Update with empty path shows error without calling fetch
    const beforeEmptyCount = fetchCalls.length;
    pathInput.value = '   ';
    elements.get('btn-install-addon-path').click();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fetchCalls.length, beforeEmptyCount);
    assert.ok(statusMsg.classList.contains('is-error'));

    // C. Clicking Add Add-on (Folder) in Electron mode picks folder, installs, hot-loads client
    mockWindow.electronAPI = {
      pickDirectory: async () => ({ canceled: false, path: '/tmp/my-addon' })
    };
    elements.get('btn-add-addon-folder').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(pathInput.value, '/tmp/my-addon');
    assert.ok(fetchCalls.some(c => c.url === '/api/extensions/install' && c.body.folderPath === '/tmp/my-addon'));
    assert.ok(reloadCalls.some(c => c && c.onlyId === 'my-addon' && c.forceReload === true));
    assert.ok(statusMsg.classList.contains('is-success'));

    // D. Clicking Add Add-on (Folder) in web mode opens folder browser targeting addon input
    delete mockWindow.electronAPI;
    elements.get('btn-add-addon-folder').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(modalFolderBrowser.classList.contains('hidden'), false);
    assert.equal(UI.folderBrowserTargetInputId, 'input-addon-folder-path');
    UI.handleKeyboard({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(modalFolderBrowser.classList.contains('hidden'), true, 'Escape closes folder browser');
    assert.equal(modalAddons.classList.contains('hidden'), false, 'Parent Add-ons modal stays open');
    assert.equal(UI.folderBrowserTargetInputId, null, 'Clears target input id on close');

    // E. Reload All button triggers POST /api/extensions/reload and forceReload
    elements.get('btn-reload-addons').click();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(fetchCalls.some(c => c.url === '/api/extensions/reload' && c.method === 'POST'));
    assert.ok(reloadCalls.some(c => c && c.forceReload === true && !c.onlyId));

    // F. Import .zip button triggers hidden file input click
    let zipClicked = false;
    zipInput.value = 'old.zip';
    zipInput.click = () => { zipClicked = true; };
    elements.get('btn-add-addon-zip').click();
    assert.equal(zipClicked, true);
    assert.equal(zipInput.value, '');

    // F2. Toggle button disables then re-enables the add-on via POST /api/extensions/:id/enabled
    const unloadCalls = [];
    const origUnload = ExtensionHost.unloadExtension;
    ExtensionHost.unloadExtension = (id) => { unloadCalls.push(id); };
    toggleBtn.dataset.enabled = 'true';
    toggleBtn.click();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(fetchCalls.some(c => c.url === '/api/extensions/my-addon/enabled' && c.body && c.body.enabled === false));
    assert.deepEqual(unloadCalls, ['my-addon']);

    const reloadCountBeforeEnable = reloadCalls.length;
    toggleBtn.dataset.enabled = 'false';
    toggleBtn.click();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(fetchCalls.some(c => c.url === '/api/extensions/my-addon/enabled' && c.body && c.body.enabled === true));
    assert.equal(reloadCalls.length, reloadCountBeforeEnable + 1);
    ExtensionHost.unloadExtension = origUnload;

    // G. Remove button calls DELETE and updates list
    removeBtn.click();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(fetchCalls.some(c => c.url === '/api/extensions/my-addon' && c.method === 'DELETE'));
    assert.equal(countBadge.textContent, '0');

    // H. Close button hides modal
    elements.get('btn-close-addons').click();
    assert.equal(modalAddons.classList.contains('hidden'), true);
  });

  await t.test('11. preload.js exposes invokeExtension with strict extId/channel validation and namespacing', async () => {
    const preloadCode = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');
    let exposedApi = null;
    const invokeCalls = [];
    const mockElectron = {
      contextBridge: {
        exposeInMainWorld: (name, api) => {
          if (name === 'electronAPI') exposedApi = api;
        }
      },
      ipcRenderer: {
        invoke: async (channel, ...args) => {
          invokeCalls.push({ channel, args });
          return { ok: true, channel, args };
        },
        on: () => {},
        removeListener: () => {},
        send: () => {}
      }
    };
    const sandbox = {
      require: (mod) => {
        if (mod === 'electron') return mockElectron;
        throw new Error(`Unexpected require: ${mod}`);
      },
      module: { exports: {} },
      exports: {}
    };
    vm.runInNewContext(preloadCode, sandbox);
    assert.ok(exposedApi && typeof exposedApi.invokeExtension === 'function', 'invokeExtension is exposed');

    const res = await exposedApi.invokeExtension('my-addon', 'ping:status', { count: 2 });
    assert.equal(res.channel, 'ext:my-addon:ping:status');
    assert.deepEqual(res.args, [{ count: 2 }]);
    assert.equal(invokeCalls.length, 1);

    await assert.rejects(() => exposedApi.invokeExtension('../evil', 'ping'), /Invalid extension ID/);
    await assert.rejects(() => exposedApi.invokeExtension('my-addon', 'bad channel!'), /Invalid extension IPC channel/);
  });

  await t.test('12. loadMainExtensions skips extensions marked disabled in state.json', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'miruform-main-disabled-'));
    try {
      const extRoot = path.join(tmpRoot, 'extensions');
      const enabledDir = path.join(extRoot, 'main-enabled');
      const disabledDir = path.join(extRoot, 'main-disabled');
      const hiddenDir = path.join(extRoot, '.hidden-main');
      fs.mkdirSync(enabledDir, { recursive: true });
      fs.mkdirSync(disabledDir, { recursive: true });
      fs.mkdirSync(hiddenDir, { recursive: true });

      fs.writeFileSync(path.join(enabledDir, 'manifest.json'), JSON.stringify({
        id: 'main-enabled', name: 'Main Enabled', version: '1.0.0', mainEntry: 'main.js'
      }));
      fs.writeFileSync(path.join(enabledDir, 'main.js'), 'module.exports = { registerMainFeature(api) { api.registerIpc("ping", () => "pong"); } };');

      fs.writeFileSync(path.join(disabledDir, 'manifest.json'), JSON.stringify({
        id: 'main-disabled', name: 'Main Disabled', version: '1.0.0', mainEntry: 'main.js'
      }));
      fs.writeFileSync(path.join(disabledDir, 'main.js'), 'module.exports = { registerMainFeature(api) { api.registerIpc("ping", () => "should-not-load"); } };');

      fs.writeFileSync(path.join(hiddenDir, 'manifest.json'), JSON.stringify({
        id: 'hidden-main', name: 'Hidden Main', version: '1.0.0', mainEntry: 'main.js'
      }));
      fs.writeFileSync(path.join(hiddenDir, 'main.js'), 'module.exports = { registerMainFeature(api) { api.registerIpc("ping", () => "should-not-load"); } };');

      fs.writeFileSync(path.join(extRoot, 'state.json'), JSON.stringify({
        disabled: ['main-disabled'],
        settings: {}
      }));

      clearLoadedMainExtensions();
      const registeredChannels = [];
      loadMainExtensions({
        userDataDir: tmpRoot,
        searchDirs: [extRoot],
        ipcMain: { handle: (ch) => registeredChannels.push(ch) }
      });

      assert.equal(loadedMainExtensions.has('main-enabled'), true);
      assert.equal(loadedMainExtensions.has('main-disabled'), false);
      assert.equal(loadedMainExtensions.has('hidden-main'), false);
      assert.ok(registeredChannels.includes('ext:main-enabled:ping'));
      assert.equal(registeredChannels.includes('ext:main-disabled:ping'), false);
      assert.equal(registeredChannels.includes('ext:hidden-main:ping'), false);
    } finally {
      clearLoadedMainExtensions();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  await t.test('13. server.js supports enable/disable toggle, revocable allowedFolders, and persisted settings', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'miruform-state-ext-'));
    const isolatedUserData = path.join(tmpBase, 'userdata');
    const allowedDir = path.join(tmpBase, 'assets');
    const extDir = path.join(tmpBase, 'toggle-ext');
    const nestedFixtureDir = path.join(extDir, 'nested-fixture');
    fs.mkdirSync(isolatedUserData, { recursive: true });
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(extDir, { recursive: true });
    fs.mkdirSync(nestedFixtureDir, { recursive: true });

    fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify({
      id: 'toggle-ext',
      name: 'Toggle Ext',
      version: '1.0.0',
      clientEntry: 'client.js',
      serverEntry: 'server.js'
    }));
    fs.writeFileSync(path.join(extDir, 'client.js'), 'StudioExtensions.registerFeature(() => {});');
    fs.writeFileSync(path.join(extDir, 'server.js'), `
      module.exports = {
        registerFeature(api) {
          api.registerAllowedFolder(${JSON.stringify(allowedDir)});
          api.registerRoute('GET', '/status', (req, res) => {
            res.json({ ok: true, mode: api.getSetting('mode', 'default') });
          });
        }
      };
    `);
    fs.writeFileSync(path.join(nestedFixtureDir, 'manifest.json'), JSON.stringify({
      id: 'nested-fixture',
      name: 'Nested Fixture',
      version: '1.0.0'
    }));

    const prevUserData = process.env.USER_DATA_DIR;
    const serverModulePath = require.resolve('../server.js');
    const cachedOriginal = require.cache[serverModulePath];
    let isoMod = null;
    let started = null;
    let port = null;

    try {
      process.env.USER_DATA_DIR = isolatedUserData;
      delete require.cache[serverModulePath];
      isoMod = require('../server.js');
      started = await isoMod.startServer(0);
      port = started.port;
      const realAllowedDir = fs.realpathSync(allowedDir);

      isoMod.clearLoadedExtensions();
      isoMod.loadExtensions({ exactDirs: [extDir] });

      // Initially enabled: allowed folder registered, client.js served, route active
      assert.equal(isoMod.extensionAllowedFolders.has(realAllowedDir), true);
      const clientOk = await makeRequest(port, { path: '/api/ext/toggle-ext/client.js' });
      assert.equal(clientOk.statusCode, 200);
      const routeOk = await makeRequest(port, { path: '/api/ext/toggle-ext/status' });
      assert.equal(routeOk.statusCode, 200);
      assert.equal(JSON.parse(routeOk.body).mode, 'default');

      // Reserved setting keys are rejected with 400
      for (const badKey of ['__proto__', 'constructor', 'prototype']) {
        const badRes = await makeRequest(port, {
          path: '/api/extensions/toggle-ext/settings',
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: badKey, value: 'polluted' })
        });
        assert.equal(badRes.statusCode, 400, `Rejected reserved key ${badKey}`);
      }
      const badPatchRes = await makeRequest(port, {
        path: '/api/extensions/toggle-ext/settings',
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"settings":{"__proto__":{"polluted":true}}}'
      });
      assert.equal(badPatchRes.statusCode, 400, 'Rejected reserved key in settings patch');

      // Persist settings via PUT and read back via GET and server route
      const putRes = await makeRequest(port, {
        path: '/api/extensions/toggle-ext/settings',
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'mode', value: 'atelier' })
      });
      assert.equal(putRes.statusCode, 200);
      assert.equal(JSON.parse(putRes.body).settings.mode, 'atelier');

      const getRes = await makeRequest(port, { path: '/api/extensions/toggle-ext/settings' });
      assert.equal(getRes.statusCode, 200);
      assert.equal(JSON.parse(getRes.body).settings.mode, 'atelier');

      const routeUpdated = await makeRequest(port, { path: '/api/ext/toggle-ext/status' });
      assert.equal(JSON.parse(routeUpdated.body).mode, 'atelier');

      // Disable extension: route removed, client.js 404, allowed folder revoked, nested fixture NOT discovered
      const disableRes = await makeRequest(port, {
        path: '/api/extensions/toggle-ext/enabled',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false })
      });
      assert.equal(disableRes.statusCode, 200);
      assert.equal(JSON.parse(disableRes.body).enabled, false);
      assert.equal(isoMod.extensionAllowedFolders.has(realAllowedDir), false, 'Allowed folder revoked when disabled');
      assert.equal(isoMod.loadedExtensions.has('nested-fixture'), false, 'Nested subdirectory manifest was not discovered');

      const clientDisabled = await makeRequest(port, { path: '/api/ext/toggle-ext/client.js' });
      assert.equal(clientDisabled.statusCode, 404, 'Disabled extension client.js returns 404');

      const listDisabled = await makeRequest(port, { path: '/api/extensions' });
      const foundDisabled = JSON.parse(listDisabled.body).find(e => e.id === 'toggle-ext');
      assert.ok(foundDisabled);
      assert.equal(foundDisabled.enabled, false);

      // Re-enable extension: route, client.js, and allowed folder restored
      const enableRes = await makeRequest(port, {
        path: '/api/extensions/toggle-ext/enabled',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true })
      });
      assert.equal(enableRes.statusCode, 200);
      assert.equal(JSON.parse(enableRes.body).enabled, true);
      assert.equal(isoMod.extensionAllowedFolders.has(realAllowedDir), true, 'Allowed folder restored when re-enabled');
      assert.equal(isoMod.loadedExtensions.has('nested-fixture'), false);

      const clientReenabled = await makeRequest(port, { path: '/api/ext/toggle-ext/client.js' });
      assert.equal(clientReenabled.statusCode, 200);
    } finally {
      if (isoMod && isoMod.clearLoadedExtensions) isoMod.clearLoadedExtensions();
      if (started && started.server && started.server.close) {
        await new Promise(resolve => started.server.close(resolve));
      }
      if (cachedOriginal) require.cache[serverModulePath] = cachedOriginal;
      else delete require.cache[serverModulePath];
      if (prevUserData === undefined) delete process.env.USER_DATA_DIR;
      else process.env.USER_DATA_DIR = prevUserData;
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  await t.test('14. ExtensionHost supports dock categories, lifecycle events, stage picker, invokeMain, and clean unload', async () => {
    const elementsById = new Map();
    const makeEl = (tag, id = '') => {
      const classes = new Set();
      const listeners = {};
      const el = {
        tagName: tag.toUpperCase(),
        id,
        className: '',
        dataset: {},
        style: {},
        children: [],
        parentNode: null,
        innerHTML: '',
        textContent: '',
        classList: {
          add: (...c) => c.forEach(x => classes.add(x)),
          remove: (...c) => c.forEach(x => classes.delete(x)),
          toggle: (c) => (classes.has(c) ? classes.delete(c) : classes.add(c)),
          contains: (c) => classes.has(c)
        },
        setAttribute: () => {},
        addEventListener: (ev, fn) => {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        click: () => (listeners.click || []).forEach(fn => fn({})),
        appendChild: (child) => {
          child.parentNode = el;
          el.children.push(child);
          if (child.id) elementsById.set(child.id, child);
          return child;
        },
        removeChild: (child) => {
          const idx = el.children.indexOf(child);
          if (idx >= 0) el.children.splice(idx, 1);
          child.parentNode = null;
          if (child.id) elementsById.delete(child.id);
        },
        querySelector: (sel) => {
          if (sel === '.dock-group-grid') return el.children.find(c => c.className.includes('dock-group-grid')) || null;
          if (sel === '#ext-toolbar-grid') return el.children.find(c => c.id === 'ext-toolbar-grid') || null;
          if (sel === '.ext-panel-body') return el.children.find(c => c.className.includes('ext-panel-body')) || null;
          return null;
        }
      };
      if (id) elementsById.set(id, el);
      return el;
    };

    const dockTools = makeEl('div', 'dock-tools-container');
    const tonalGroup = makeEl('div', 'group-cat-tonal');
    const tonalGrid = makeEl('div');
    tonalGrid.className = 'dock-group-grid';
    tonalGroup.appendChild(tonalGrid);
    dockTools.appendChild(tonalGroup);

    const imageStage = makeEl('div', 'image-stage');
    const imageFrame = makeEl('div', 'image-frame');
    imageStage.appendChild(imageFrame);
    const body = makeEl('body');

    const mockDocument = {
      body,
      head: makeEl('head'),
      currentScript: { dataset: { extensionId: 'demo-ext' } },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elementsById.get(id) || null,
      querySelector: (sel) => {
        if (sel === '.ext-toolbar-slot') return elementsById.get('group-cat-extensions') || null;
        if (sel === '.ext-stage-host') return elementsById.get('ext-stage-host') || null;
        return null;
      },
      querySelectorAll: () => []
    };

    const ipcInvoked = [];
    const mockWindow = {
      electronAPI: {
        invokeExtension: async (extId, ch, ...args) => {
          ipcInvoked.push({ extId, ch, args });
          return 'ipc-ok';
        }
      }
    };

    const extHostCode = fs.readFileSync(path.join(__dirname, '../public/js/extensions/extension-host.js'), 'utf8');
    const sandbox = {
      window: mockWindow,
      document: mockDocument,
      console,
      _escapeHtml: (s) => String(s),
      module: { exports: {} }
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(extHostCode, sandbox);
    const { ExtensionHost, StudioExtensions } = sandbox.module.exports;

    const eventsSeen = [];
    let unloadCount = 0;
    let shortcutCount = 0;
    let stageExited = false;
    let scopedApiRef = null;

    StudioExtensions.registerFeature((api) => {
      scopedApiRef = api;
      api.registerToolbarAction({ id: 'tonal-tool', label: 'Tonal Tool', category: 'tonal', onClick: () => {} });
      api.registerPanel({ id: 'demo-panel', title: 'Demo Panel', mount: () => {} });
      api.registerStageMode({
        id: 'sculpt-3d',
        label: '3D Sculpt',
        onEnter: () => {},
        onExit: () => { stageExited = true; }
      });
      // Register same shortcut twice to verify deduplication
      api.registerShortcut({ key: 'k', shift: true, handler: () => { shortcutCount++; } });
      api.registerShortcut({ key: 'k', shift: true, handler: () => { shortcutCount++; } });

      api.onDeckOpen((p) => eventsSeen.push(['deckOpen', p.deckId]));
      api.onSessionStart((p) => eventsSeen.push(['sessionStart', p.mode]));
      api.onCardChange((p) => eventsSeen.push(['cardChange', p.image.id]));
      api.onRate((p) => eventsSeen.push(['rate', p.difficulty]));
      api.onSessionEnd((p) => eventsSeen.push(['sessionEnd', p.deckId]));
      api.onUnload(() => { unloadCount++; });
    });

    // 1. Category mounting
    assert.equal(tonalGrid.children.length, 1, 'Toolbar action mounted inside #group-cat-tonal .dock-group-grid');
    assert.equal(tonalGrid.children[0].id, 'btn-ext-tonal-tool');

    // 2. Stage-mode picker UI rendered and interactive
    const picker = elementsById.get('ext-stage-picker');
    assert.ok(picker, 'Stage-mode picker rendered');
    assert.equal(picker.children.length, 2, 'Picker has Reference + 3D Sculpt buttons');
    picker.children[1].click();
    assert.equal(scopedApiRef.getActiveStageMode(), 'sculpt-3d');
    assert.equal(imageFrame.classList.contains('ext-dormant'), true);

    // 3. Shortcut deduplication
    assert.equal(ExtensionHost.shortcuts.length, 1, 'Duplicate shortcut replaced rather than stacked');
    ExtensionHost.handleKeyboard({ key: 'k', shiftKey: true, preventDefault() {} });
    assert.equal(shortcutCount, 1);

    // 4. Lifecycle events
    ExtensionHost.emit('deckOpen', { deckId: 'd1' });
    ExtensionHost.emit('sessionStart', { mode: 'review' });
    ExtensionHost.emit('cardChange', { image: { id: 'img-1' } });
    ExtensionHost.emit('rate', { difficulty: 'good' });
    ExtensionHost.emit('sessionEnd', { deckId: 'd1' });
    assert.deepEqual(eventsSeen, [
      ['deckOpen', 'd1'],
      ['sessionStart', 'review'],
      ['cardChange', 'img-1'],
      ['rate', 'good'],
      ['sessionEnd', 'd1']
    ]);

    // 5. invokeMain IPC bridge
    const ipcResult = await scopedApiRef.invokeMain('mesh:load', 'head.glb');
    assert.equal(ipcResult, 'ipc-ok');
    assert.deepEqual(ipcInvoked, [{ extId: 'demo-ext', ch: 'mesh:load', args: ['head.glb'] }]);

    // 5b. Cross-extension ID collisions do not overwrite or tear down another add-on's resources
    StudioExtensions.registerFeature('rival-ext', (api) => {
      api.registerToolbarAction({ id: 'tonal-tool', label: 'Rival Tool', category: 'tonal', onClick: () => {} });
      api.registerPanel({ id: 'demo-panel', title: 'Rival Panel', mount: () => {} });
      api.registerStageMode({ id: 'sculpt-3d', label: 'Rival Stage', onEnter: () => {} });
    });
    assert.equal(ExtensionHost.toolbarActions.get('tonal-tool').extId, 'demo-ext');
    assert.equal(ExtensionHost.panels.get('demo-panel').extId, 'demo-ext');
    assert.equal(ExtensionHost.stageModes.get('sculpt-3d').extId, 'demo-ext');
    ExtensionHost.unloadExtension('rival-ext');
    assert.equal(tonalGrid.children.length, 1, 'Unloading rival-ext keeps demo-ext button intact');
    assert.equal(ExtensionHost.panels.size, 1, 'Unloading rival-ext keeps demo-ext panel intact');
    assert.equal(ExtensionHost.stageModes.size, 1, 'Unloading rival-ext keeps demo-ext stage mode intact');

    // 6. Clean teardown via unloadExtension
    ExtensionHost.unloadExtension('demo-ext');
    assert.equal(unloadCount, 1, 'onUnload callback invoked');
    assert.equal(stageExited, true, 'Active stage mode exited on unload');
    assert.equal(tonalGrid.children.length, 0, 'Toolbar button removed from DOM');
    assert.equal(ExtensionHost.panels.size, 0, 'Panel removed');
    assert.equal(ExtensionHost.stageModes.size, 0, 'Stage mode removed');
    assert.equal(elementsById.has('ext-stage-picker'), false, 'Stage picker removed when 0 stage modes remain');
    assert.equal(ExtensionHost.shortcuts.length, 0, 'Shortcuts removed');

    // Listeners no longer fire after unload
    ExtensionHost.emit('rate', { difficulty: 'hard' });
    assert.equal(eventsSeen.length, 5);
  });

  await t.test('15. ExtensionHost registerDeckTab mounts alongside Study & Reference tabs and cleans up on unload', () => {
    const elementsById = new Map();
    const makeEl = (tag, id = '') => {
      const classes = new Set();
      const attrs = {};
      const listeners = {};
      const el = {
        tagName: tag.toUpperCase(),
        id,
        className: '',
        dataset: {},
        children: [],
        parentNode: null,
        innerHTML: '',
        classList: {
          add: (...c) => c.forEach(x => classes.add(x)),
          remove: (...c) => c.forEach(x => classes.delete(x)),
          toggle: (c, force) => {
            if (force === undefined) return classes.has(c) ? classes.delete(c) : classes.add(c);
            if (force) classes.add(c); else classes.delete(c);
          },
          contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k],
        addEventListener: (ev, fn) => {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        click: () => (listeners.click || []).forEach(fn => fn({})),
        appendChild: (child) => {
          child.parentNode = el;
          el.children.push(child);
          if (child.id) elementsById.set(child.id, child);
          return child;
        },
        removeChild: (child) => {
          const idx = el.children.indexOf(child);
          if (idx >= 0) el.children.splice(idx, 1);
          child.parentNode = null;
          if (child.id) elementsById.delete(child.id);
        }
      };
      if (id) elementsById.set(id, el);
      return el;
    };

    const tabsBar = makeEl('div', 'tabs-bar');
    const deckDetail = makeEl('div', 'view-deck-detail');
    const mockDocument = {
      body: makeEl('body'),
      currentScript: { dataset: { extensionId: 'atelier-3d-viewer' } },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => elementsById.get(id) || null,
      querySelector: (sel) => (sel === '.deck-mode-tabs-bar' ? tabsBar : null),
      querySelectorAll: () => []
    };

    const switchedTabs = [];
    const extHostCode = fs.readFileSync(path.join(__dirname, '../public/js/extensions/extension-host.js'), 'utf8');
    const sandbox = {
      window: {},
      document: mockDocument,
      console,
      UI: {
        _esc: (s) => String(s),
        switchDeckTab: (tab) => {
          switchedTabs.push(tab);
          if (tab.startsWith('ext:')) {
            sandbox.module.exports.ExtensionHost.activateDeckTab(tab.slice(4));
          } else {
            sandbox.module.exports.ExtensionHost.deactivateDeckTabs();
          }
        }
      },
      _escapeHtml: (s) => String(s),
      module: { exports: {} }
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(extHostCode, sandbox);
    const { ExtensionHost, StudioExtensions } = sandbox.module.exports;

    let activated = 0;
    let deactivated = 0;
    StudioExtensions.registerFeature((api) => {
      api.registerDeckTab({
        id: 'atelier-3d',
        label: '3D Viewer',
        onActivate: () => { activated++; },
        onDeactivate: () => { deactivated++; }
      });
    });

    assert.equal(tabsBar.children.length, 1, 'Tab button appended to .deck-mode-tabs-bar');
    assert.equal(deckDetail.children.length, 1, 'Tab panel appended to #view-deck-detail');
    assert.equal(tabsBar.children[0].id, 'tab-btn-ext-atelier-3d');

    // Click tab activates it
    tabsBar.children[0].click();
    assert.equal(ExtensionHost.activeDeckTabId, 'atelier-3d');
    assert.equal(activated, 1);
    assert.equal(tabsBar.children[0].classList.contains('active'), true);
    assert.equal(deckDetail.children[0].classList.contains('hidden'), false);

    // Unloading extension deactivates, removes DOM nodes, and falls back to Study tab
    ExtensionHost.unloadExtension('atelier-3d-viewer');
    assert.equal(deactivated, 1);
    assert.equal(ExtensionHost.deckTabs.size, 0);
    assert.equal(tabsBar.children.length, 0);
    assert.equal(deckDetail.children.length, 0);
    assert.equal(switchedTabs[switchedTabs.length - 1], 'study');
  });
});
