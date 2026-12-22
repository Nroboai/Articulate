'use strict';

// Only the disposable test child gets a loopback WebView2 debugging endpoint.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, expect } = require('@playwright/test');

async function run() {
  const mode = process.argv.includes('--release') ? 'release' : 'debug';
  const exe = path.join(__dirname, 'src-tauri', 'target', mode, 'articulate.exe');
  await fs.access(exe);
  const portProbe = net.createServer().listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const { port } = portProbe.address();
  await new Promise(resolve => portProbe.close(resolve));
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'articulate webview '));
  // A clean path with spaces catches accidental source, Node and working-directory dependencies.
  const portable = path.join(temp, 'Articulate Preview');
  await fs.mkdir(portable);
  for (const name of ['articulate.exe', 'speech', 'models']) {
    await fs.cp(path.join(path.dirname(exe), name), path.join(portable, name), { recursive: true });
  }
  const child = spawn(path.join(portable, 'articulate.exe'), ['--smoke-test'], {
    cwd: temp, windowsHide: true, stdio: 'ignore',
    env: {
      ...process.env, TEMP: temp, TMP: temp,
      WEBVIEW2_USER_DATA_FOLDER: path.join(temp, 'isolated'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port + ' --disable-background-networking',
    },
  });
  let browser, page, stage = 'initialization';
  try {
    const endpoint = 'http://127.0.0.1:' + port;
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error('child exited ' + child.exitCode);
      return fetch(endpoint + '/json/list').then(r => r.json()).then(list =>
        list.some(target => target.type === 'page' && target.url.startsWith('http://tauri.localhost/'))).catch(() => false);
    }, { timeout: 25000 }).toBe(true);
    browser = await chromium.connectOverCDP(endpoint);
    page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('http://tauri.localhost/'));
    assert.ok(page);
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole('button', { name, exact: true });
    const click = name => button(name).click();
    const note = page.getByLabel('Practice notes');
    const list = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('list_takes'))
      .map(t => ({ id: t.id, revision: t.revision, count: t.words.length, note: t.note })));
    stage = 'bridge isolation';
    await expect(button('Try sample')).toBeVisible();
    assert.deepEqual(await list(), []);
    assert.equal(await page.evaluate(async () => {
      try { await fetch('https://example.invalid/'); return false; } catch { return true; }
    }), true);
    const blocked = await page.evaluate(async () => {
      const reject = async (name, data) => {
        try { await window.__TAURI__.core.invoke(name, data); return false; } catch { return true; }
      };
      return Promise.all([reject('get_take_media', { id: '../test' }),
        reject('save_take', new Uint8Array([255, 255, 255, 255, 1])),
        reject('analyze_audio', new Uint8Array([1, 0, 0, 0, 65, 1])),
        reject('plugin:fs|read_file', { path: 'test' })]);
    });
    assert.ok(blocked.every(Boolean));
    stage = 'busy rejection and cancellation';
    const stopped = await page.evaluate(async () => {
      const invoke = window.__TAURI__.core.invoke;
      const wav = new Uint8Array(await (await fetch('/sample.wav')).arrayBuffer());
      const request = new Uint8Array(wav.length + 5);
      request.set([1, 0, 0, 0, 65]);
      request.set(wav, 5);
      const first = invoke('analyze_audio', request).catch(String);
      await new Promise(resolve => setTimeout(resolve, 150));
      const second = await invoke('analyze_audio', request).catch(String);
      await invoke('cancel_analyze', { requestId: 'A' });
      return [(await first) === 'cancelled', second === 'busy'];
    });
    assert.deepEqual(stopped, [true, true]);
    stage = 'sample analysis';
    await click('Try sample');
    await note.waitFor({ timeout: 125000 });
    const words = page.getByRole('group', { name: 'Word-timed transcript' }).getByRole('button');
    await expect(words).toHaveCount(22);
    stage = 'save and two edits';
    for (let revision = 1; revision <= 3; revision++) {
      await note.fill('Test ' + revision);
      await click(revision === 1 ? 'Save take' : 'Save notes');
      await expect.poll(async () => (await list()).map(t => t.revision)).toEqual([revision]);
      await expect(button('Save notes')).toBeEnabled();
    }
    const [{ id, count }] = await list();
    assert.equal(count, 22);
    stage = 'stale edit';
    await page.evaluate(id => window.__TAURI__.core.invoke('update_note',
      { id, expectedRevision: 3, note: 'Competing write' }), id);
    await note.fill('Unsaved draft');
    await click('Save notes');
    await expect(page.getByText(/This take changed or was deleted/)).toBeVisible();
    await expect(note).toHaveValue('Unsaved draft');
    assert.deepEqual(await list(), [{ id, revision: 4, count: 22, note: 'Competing write' }]);
    stage = 'reload and playback';
    page.once('dialog', dialog => dialog.accept());
    await click('Library');
    await page.reload();
    await click('Library');
    await page.locator('.rows button').click();
    await expect(note).toHaveValue('Competing write');
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
    await words.nth(10).click();
    const start = await page.locator('audio').evaluate(a => a.currentTime);
    assert.ok(start > 0 && start < 11);
    await click('Play recording');
    await page.waitForFunction(t => document.querySelector('audio')?.currentTime > t + 0.1, start);
    await click('Pause recording');
    stage = 'backup export';
    await click('Library');
    const session = await page.context().newCDPSession(page);
    await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp });
    await click('Export backup');
    const findBackup = async () => (await fs.readdir(temp)).find(name => /^articulate-library-.*\.json$/.test(name));
    await expect.poll(findBackup).toBeTruthy();
    const backup = path.join(temp, await findBackup());
    const contents = JSON.parse(await fs.readFile(backup, 'utf8'));
    assert.equal(contents.takes.length, 1);
    assert.equal(contents.takes[0].words.length, 22);
    await page.locator('.rows button').click();
    stage = 'delete';
    await click('Delete take');
    await click('Delete');
    await expect.poll(list).toEqual([]);
    stage = 'restore backup';
    await page.locator('input[accept="application/json,.json"]').setInputFiles(backup);
    await expect.poll(async () => (await list()).map(t => [t.note, t.count])).toEqual([['Competing write', 22]]);
    await page.locator('.rows button').click();
    await expect(words).toHaveCount(22);
    await click('Delete take');
    await click('Delete');
    await expect.poll(list).toEqual([]);
    assert.equal((await fs.readdir(temp)).some(name => name.startsWith('articulate-speech-')), false);
    console.log('PASS clean WebView2 build, restricted IPC, offline analysis, busy/cancel, SQLite revisions, stale draft, playback, backup and delete');
  } catch (err) {
    // Only public sample and synthetic data. Avoid renderer snapshots in diagnostics.
    console.error('Native check failed at', stage, err.name, 'exit', child.exitCode);
    if (page) console.error(await page.evaluate(() => ({
      origin: location.origin, bridge: !!window.__TAURI__?.core, hasApp: !!document.querySelector('main'),
      warning: !!document.querySelector('[role=alert]'), wordCount: document.querySelectorAll('.word').length,
    })).catch(() => null));
    process.exitCode = 1;
  } finally {
    await page?.evaluate(() => window.close()).catch(() => {});
    await browser?.close().catch(() => {});
    if (child.exitCode === null) {
      await Promise.race([once(child, 'exit'), delay(1200)]);
      if (child.exitCode === null) child.kill();
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}

run().catch(err => { console.error(err.message); process.exitCode = 1; });
