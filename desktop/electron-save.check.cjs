'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron, expect } = require('@playwright/test');

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'articulate-electron-save-'));
  const downloads = path.join(root, 'downloads');
  let app;
  let stage = 'launch';
  try {
    await fs.mkdir(downloads);
    const env = { ...process.env, ARTICULATE_USER_DATA: path.join(root, 'profile') };
    delete env.ARTICULATE_SMOKE_OUT;
    app = await _electron.launch({
      executablePath: require('electron'),
      args: [path.join(__dirname, 'electron', 'main.cjs'), '--disable-background-networking'],
      env,
      downloadsPath: downloads,
      acceptDownloads: true,
    });
    await app.evaluate(({ app }, downloadPath) => app.setPath('downloads', downloadPath), downloads);
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    const note = page.getByLabel('Practice notes');
    const rows = page.locator('.rows button');
    const words = page.getByRole('group', { name: 'Word-timed transcript' }).getByRole('button');
    const stored = () => page.evaluate(async () => (await window.articulate.listTakes())
      .map(({ id, revision, note, words }) => ({ id, revision, note, wordCount: words?.length ?? 0 })));
    const checkRow = async (id, revision, expectedNote) => {
      const data = await stored();
      assert.equal(data.length, 1);
      assert.ok(data[0].id === id && data[0].revision === revision && data[0].note === expectedNote);
      assert.ok(data[0].wordCount > 0);
    };
    const saved = page.getByText('Saved on this device.', { exact: true });

    stage = 'initial save';
    await click('Try sample');
    await note.waitFor({ timeout: 125000 });
    assert.ok(await words.count() > 1);
    await note.fill('Initial synthetic note');
    await click('Save take');
    await expect(saved).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save notes', exact: true })).toBeEnabled();
    const [{ id }] = await stored();
    await checkRow(id, 1, 'Initial synthetic note');
    assert.ok((await page.getByRole('link', { name: 'Download recording' }).getAttribute('download')).startsWith(`articulate-${id}.`));

    stage = 'consecutive revisions';
    for (const [revision, value] of [[2, 'Second synthetic note'], [3, 'Third synthetic note']]) {
      await note.fill(value);
      await click('Save notes');
      await expect(saved).toBeVisible();
      await checkRow(id, revision, value);
    }

    stage = 'stale writer';
    await note.fill('Retained draft');
    const competing = await page.evaluate(id => window.articulate.updateNote(id, 3, 'Competing note'), id);
    assert.ok(competing.ok && competing.revision === 4);
    await click('Save notes');
    await expect(page.getByText('This take changed or was deleted. Your notes are still here. Copy them before reloading the app.', { exact: true })).toBeVisible();
    await expect(note).toHaveValue('Retained draft');
    await checkRow(id, 4, 'Competing note');

    stage = 'reload and playback';
    page.once('dialog', dialog => dialog.accept());
    await click('Library');
    await page.reload();
    await click('Library');
    await expect(rows).toHaveCount(1);
    await rows.click();
    await expect(note).toHaveValue('Competing note');
    const audio = page.locator('audio');
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
    const word = words.nth(Math.floor(await words.count() / 2));
    const seconds = parseFloat(await word.getAttribute('title'));
    assert.ok(seconds > 0);
    await word.click();
    assert.ok(Math.abs(await audio.evaluate(el => el.currentTime) - seconds) < 0.1);
    await click('Play recording');
    await page.waitForFunction(start => document.querySelector('audio')?.currentTime > start + 0.1, seconds);
    await click('Pause recording');

    stage = 'backup export setup';
    const cdp = await app.context().newCDPSession(page);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
    await click('Library');
    const backup = path.join(downloads, 'backup.json');
    await app.evaluate(({ session }, backupPath) => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(backupPath);
      });
    }, backup);
    stage = 'backup export UI';
    await click('Export backup');
    await expect(page.getByText('Exported 1 take(s). Keep this file private.', { exact: true })).toBeVisible();
    stage = 'backup file creation';
    await expect.poll(async () => {
      try {
        return Array.isArray(JSON.parse(await fs.readFile(backup, 'utf8')).takes);
      } catch {
        return false;
      }
    }).toBe(true);
    stage = 'delete before backup import';
    await rows.click();
    await click('Delete take');
    await click('Delete');
    await expect(rows).toHaveCount(0);
    stage = 'backup import';
    await page.locator('input[accept="application/json,.json"]').setInputFiles(backup);
    await expect(rows).toHaveCount(1);
    const imported = await stored();
    assert.equal(imported.length, 1);
    assert.ok(imported[0].note === 'Competing note' && imported[0].wordCount > 0);
    await rows.click();
    await expect(note).toHaveValue('Competing note');
    await expect(words.first()).toBeVisible();
    console.log('PASS Electron SQLite save identity, consecutive revisions, stale draft, reload, playback and backup round-trip');
  } catch (error) {
    // Avoid dumping renderer snapshots, recording content, or full database rows.
    throw new Error(`Electron save check failed at ${stage} (${error.name})`);
  } finally {
    try {
      await app?.close();
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
