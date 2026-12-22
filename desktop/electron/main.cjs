'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');
const { openSqliteStore } = require('../sqlite-store/sqliteStore.cjs');
const { transcribeAudio } = require('../speechPipeline.cjs');
const { CSP_HEADER, isAllowedNetworkUrl, parseByteRange, resolveStaticAsset } = require('./protocol.cjs');

const APP_ORIGIN = 'app://articulate';
const MAX_WAV_BYTES = 12 * 1024 * 1024;
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;

if (process.env.ARTICULATE_USER_DATA) {
  app.setPath('userData', process.env.ARTICULATE_USER_DATA);
}

// Register privileged schemes before app.whenReady().
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: 'articulate-media',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

function getPaths() {
  const desktopRoot = path.resolve(__dirname, '..');
  const resourcesRoot = app.isPackaged ? process.resourcesPath : path.resolve(desktopRoot, '..');
  return {
    distRoot: path.join(desktopRoot, 'dist'),
    speechDir: path.join(resourcesRoot, 'speech'),
    modelsDir: path.join(resourcesRoot, 'models'),
    dataRoot: path.join(app.getPath('userData'), 'library'),
  };
}

function assertSender(event) {
  const url = event.senderFrame?.url || '';
  if (!url.startsWith(APP_ORIGIN + '/')) {
    throw new Error('Unauthorized IPC sender origin.');
  }
}

function assertTakeId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error('Invalid take identifier.');
  }
}

function registerProtocols(distRoot, store) {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'articulate') return new Response('Forbidden', { status: 403 });
    const asset = resolveStaticAsset(distRoot, url.pathname);
    if (!asset) return new Response('Not found', { status: 404 });
    const data = fs.readFileSync(asset.filePath);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': asset.contentType,
        'Content-Length': String(asset.size),
        'Content-Security-Policy': CSP_HEADER,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  });

  protocol.handle('articulate-media', (request) => {
    const url = new URL(request.url);
    const id = url.hostname;
    try {
      assertTakeId(id);
    } catch {
      return new Response('Invalid media ID', { status: 400 });
    }
    const media = store.readMediaPath(id);
    if (!media || !fs.existsSync(media.filePath)) return new Response('Not found', { status: 404 });

    const range = parseByteRange(request.headers.get('range'), media.bytes);
    if (range?.invalid) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${media.bytes}` },
      });
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : media.bytes - 1;
    const stream = Readable.toWeb(fs.createReadStream(media.filePath, { start, end }));
    const headers = {
      'Content-Type': media.mime,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Access-Control-Allow-Origin': APP_ORIGIN,
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
    };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${media.bytes}`;
    return new Response(stream, { status: range ? 206 : 200, headers });
  });
}

function registerIpc(store, speechDir, modelsDir) {
  let activeJob = null;

  ipcMain.handle('takes:list', (event) => {
    assertSender(event);
    return store.listTakes({ limit: 500, offset: 0 }).map((row) => store.getTake(row.id)).filter(Boolean);
  });

  ipcMain.handle('takes:media', (event, payload) => {
    assertSender(event);
    assertTakeId(payload?.id);
    const media = store.readMediaPath(payload.id);
    if (!media || !fs.existsSync(media.filePath)) return null;
    const buf = fs.readFileSync(media.filePath);
    return {
      bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      mime: media.mime,
    };
  });

  ipcMain.handle('takes:save', (event, payload) => {
    assertSender(event);
    const { record, mediaBytes, mime } = payload || {};
    if (!record || !(mediaBytes instanceof ArrayBuffer) || typeof mime !== 'string') {
      throw new Error('Invalid take save payload.');
    }
    assertTakeId(record.id);
    if (typeof (record.note ?? '') !== 'string' || (record.note ?? '').length > 10_000) {
      throw new Error('Invalid note.');
    }
    if (mediaBytes.byteLength === 0 || mediaBytes.byteLength > MAX_MEDIA_BYTES) {
      throw new Error('Media size outside allowed bounds.');
    }
    const result = store.importTake({ ...record, mime }, Buffer.from(mediaBytes), 'desktop-0.2');
    const saved = store.getTake(result.takeId);
    if (!saved || saved.note !== (record.note ?? '')) throw new Error('Take conflicts with saved notes.');
    return { takeId: result.takeId, revision: saved.revision };
  });

  ipcMain.handle('takes:updateNote', (event, payload) => {
    assertSender(event);
    assertTakeId(payload?.id);
    if (!Number.isSafeInteger(payload?.expectedRevision) || payload.expectedRevision < 1 ||
        typeof payload?.note !== 'string' || payload.note.length > 10_000) {
      throw new Error('Invalid note update payload.');
    }
    return store.updateNote(payload.id, payload.expectedRevision, payload.note);
  });

  ipcMain.handle('takes:delete', (event, payload) => {
    assertSender(event);
    assertTakeId(payload?.id);
    const deleted = store.deleteTake(payload.id);
    store.flushPendingUnlinks();
    return deleted;
  });

  ipcMain.handle('speech:analyze', async (event, payload) => {
    assertSender(event);
    const { requestId, wavBytes } = payload || {};
    assertTakeId(requestId);
    if (!(wavBytes instanceof ArrayBuffer) || wavBytes.byteLength < 44 || wavBytes.byteLength > MAX_WAV_BYTES) {
      throw new Error('Invalid WAV upload size.');
    }
    if (activeJob) throw new Error('A recording is already being analyzed.');
    const controller = new AbortController();
    activeJob = { requestId, controller };
    try {
      return await transcribeAudio(Buffer.from(wavBytes), {
        signal: controller.signal,
        speechDir,
        modelsDir,
      });
    } finally {
      if (activeJob?.requestId === requestId) activeJob = null;
    }
  });

  ipcMain.handle('speech:cancel', (event, payload) => {
    assertSender(event);
    if (activeJob && payload?.requestId === activeJob.requestId) {
      activeJob.controller.abort();
      activeJob = null;
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 390,
    minHeight: 600,
    backgroundColor: '#f8f8f4',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(APP_ORIGIN + '/')) event.preventDefault();
  });

  void win.loadURL(APP_ORIGIN + '/index.html');
  return win;
}

app.whenReady().then(() => {
  const { distRoot, speechDir, modelsDir, dataRoot } = getPaths();
  const store = openSqliteStore(dataRoot);
  store.flushPendingUnlinks();

  // Deny all outbound network requests strictly inside the Electron session.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedNetworkUrl(details.url) });
  });

  // Allow microphone/camera only from the packaged app origin when requested by the user.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed = permission === 'media' && (details.requestingUrl || '').startsWith(APP_ORIGIN + '/');
    callback(allowed);
  });

  registerProtocols(distRoot, store);
  registerIpc(store, speechDir, modelsDir);
  const win = createWindow();

  if (process.env.ARTICULATE_SMOKE_OUT) {
    win.webContents.once('did-finish-load', async () => {
      const smokeOut = process.env.ARTICULATE_SMOKE_OUT;
      try {
        const result = await win.webContents.executeJavaScript(`(async () => {
          const bridgeOk = Boolean(window.articulate && window.articulate.isElectron);
          const nodeHidden = typeof require === 'undefined' && typeof process === 'undefined';
          const heading = document.querySelector('h1')?.textContent || '';
          let blockedExternal = false;
          try { await fetch('https://example.invalid/'); } catch { blockedExternal = true; }
          const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]).buffer;
          const saved = await window.articulate.saveTake({
            id: 'smoke-take-1', created: Date.now(), prompt: 'Smoke prompt',
            sample: false, source: 'mic', note: 'Initial', text: 'Hello',
            duration: 2, voicedSeconds: 1, pitchHz: 180, peaks: [0, 0.5, 1],
            pauses: [{ start: 0.5, end: 1.0 }], segments: [{ start: 0.1, end: 1.8, text: 'Hello' }],
          }, bytes, 'audio/wav');
          const listAfterSave = await window.articulate.listTakes();
          const upd = await window.articulate.updateNote(saved.takeId, 1, 'Revised');
          const stale = await window.articulate.updateNote(saved.takeId, 1, 'Stale');
          const mediaResp = await fetch('articulate-media://' + saved.takeId, { headers: { Range: 'bytes=0-3' } });
          const rangeStatus = mediaResp.status;
          const rangeLen = (await mediaResp.arrayBuffer()).byteLength;
          const deleted = await window.articulate.deleteTake(saved.takeId);
          const listAfterDelete = await window.articulate.listTakes();
          return { bridgeOk, nodeHidden, heading, blockedExternal, savedCount: listAfterSave.length, upd, stale, rangeStatus, rangeLen, deleted, afterDeleteCount: listAfterDelete.length };
        })()`);
        fs.writeFileSync(smokeOut, JSON.stringify({ ok: true, electron: process.versions.electron, node: process.versions.node, abi: process.versions.modules, result }, null, 2));
      } catch (err) {
        fs.writeFileSync(smokeOut, JSON.stringify({ ok: false, error: err && err.stack ? err.stack : String(err) }, null, 2));
        process.exitCode = 1;
      } finally {
        app.quit();
      }
    });
  }

  app.on('before-quit', () => {
    store.flushPendingUnlinks();
    store.close();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
