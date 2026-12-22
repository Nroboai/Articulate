'use strict';

// Multi-take, retry, setup-preservation, edited-sample, delayed-save, and articulation-rate regression check.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, expect } = require('@playwright/test');
const { createArticulateServer } = require('./server.cjs');

async function run() {
  const server = createArticulateServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      headless: true,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--use-file-for-fake-audio-capture=' + path.resolve(__dirname, 'public', 'sample.wav'),
      ],
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route(/^https?:/, (r) => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const button = (name) => page.getByRole('button', { name, exact: true });
    const click = (name) => button(name).click();
    const note = page.getByLabel('Practice notes');
    const record = async () => {
      await expect(page.getByRole('status')).toHaveText('Recording');
      await delay(1550);
      await click('Finish recording');
      await expect(note).toBeVisible({ timeout: 15000 });
    };

    await page.goto(origin);
    await click('Start recording');
    await record();

    // Verify overall Pace and Articulation rate are both rendered separately.
    await expect(page.locator('dt', { hasText: 'Pace' })).toBeVisible();
    await expect(page.locator('dt', { hasText: 'Articulation rate' })).toBeVisible();

    await note.fill('First note');
    await click('Retry for 20 seconds');
    await record();
    await note.fill('Second note');
    await click('Switch takes');
    await expect(note).toHaveValue('First note');
    await click('Switch takes');
    await expect(note).toHaveValue('Second note');

    if (process.argv.includes('--slow-delete')) {
      await click('Save take');
      await expect(button('Save notes')).toBeVisible();
      await click('Switch takes');
      await expect(note).toHaveValue('First note');
      await page.evaluate(() => {
        const proto = IDBTransaction.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'oncomplete');
        Object.defineProperty(proto, 'oncomplete', {
          ...desc,
          set(callback) {
            if (this.mode !== 'readwrite') return desc.set.call(this, callback);
            desc.set.call(this, (event) => {
              window.finishTestDelete = () => callback.call(this, event);
            });
          },
        });
      });
      // Switch back to saved second take, trigger delete, hold completion, switch to first unsaved draft.
      await click('Switch takes');
      await expect(note).toHaveValue('Second note');
      await click('Delete take');
      await click('Delete');
      await page.waitForFunction(() => typeof window.finishTestDelete === 'function');
      await click('Switch takes');
      await expect(note).toHaveValue('First note');
      await page.evaluate(() => window.finishTestDelete());
      await expect(page.getByText('Take deleted.', { exact: true })).toBeVisible();
      await expect(note).toHaveValue('First note');
      console.log('PASS delayed delete preserved switched unsaved survivor draft');
      return;
    }

    if (process.argv.includes('--slow-save')) {
      await page.evaluate(() => {
        const proto = IDBTransaction.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'oncomplete');
        Object.defineProperty(proto, 'oncomplete', {
          ...desc,
          set(callback) {
            if (this.mode !== 'readwrite') return desc.set.call(this, callback);
            desc.set.call(this, (event) => {
              window.finishTestWrite = () => callback.call(this, event);
            });
          },
        });
      });
      await click('Save take');
      await page.waitForFunction(() => typeof window.finishTestWrite === 'function');
      await click('Switch takes');
      await expect(note).toHaveValue('First note');
      await page.evaluate(() => window.finishTestWrite());
      await expect(page.getByText('Saved in this browser.', { exact: true })).toBeVisible();
      assert.equal(await note.inputValue(), 'First note', 'Delayed IndexedDB completion replaced the active draft');
      // Delay the acknowledgement for the active draft, then type while the write is pending.
      await page.evaluate(() => { delete window.finishTestWrite; });
      await click('Save take');
      await page.waitForFunction(() => typeof window.finishTestWrite === 'function');
      await note.fill('Newer unsaved edit');
      await page.evaluate(() => window.finishTestWrite());
      await expect(button('Save notes')).toBeEnabled();
      await expect(note).toHaveValue('Newer unsaved edit');
      await expect(page.getByText('Earlier notes saved. Your newer edits are still unsaved.', { exact: true })).toBeVisible();
      await page.evaluate(() => { delete window.finishTestWrite; });
      await click('Save notes');
      await page.waitForFunction(() => typeof window.finishTestWrite === 'function');
      await page.evaluate(() => window.finishTestWrite());
      await expect(page.getByText('Saved in this browser.', { exact: true })).toBeVisible();
      await page.reload();
      await click('Library');
      await expect(page.locator('.rows button')).toHaveCount(2);
      await page.locator('.rows button').last().click();
      await expect(note).toHaveValue('Newer unsaved edit');
      console.log('PASS delayed IndexedDB save preserved active draft');
      return;
    }

    page.once('dialog', (d) => d.accept());
    await click('Retry for 20 seconds');
    await click('Back to setup');
    await expect(note).toHaveValue('Second note');
    await click('Save take');
    await expect(button('Save notes')).toBeVisible();
    await click('Switch takes');
    await expect(note).toHaveValue('First note');
    await click('Save take');
    await expect(button('Save notes')).toBeVisible();
    await click('Delete take');
    await click('Delete');
    await page.reload();
    await click('Library');
    await expect(page.locator('.rows button')).toHaveCount(1);
    await page.locator('.rows button').click();
    await expect(note).toHaveValue('Second note');

    // Original Practice setup preserved across retry + cancel of a Library audio take.
    await click('Practice');
    await click('Write your own');
    await page.getByLabel('Your prompt').fill('Original setup');
    await click('Use prompt');
    await click('Video');
    await click('Library');
    await page.locator('.rows button').click();
    await click('Retry for 20 seconds');
    await click('Back to setup');
    await click('Practice');
    assert.equal(await page.locator('.hero h2').textContent(), 'Original setup');
    assert.equal(await button('Video').getAttribute('aria-pressed'), 'true');

    // Edited sample remains reachable after retry.
    await click('Try sample');
    await expect(note).toBeVisible({ timeout: 15000 });
    await note.fill('Sample draft');
    await click('Retry for 20 seconds');
    await record();
    await expect(button('Switch takes')).toBeVisible();
    console.log('PASS multi-take switch, cancel, save, delete, reload, setup preservation, edited sample, and articulation rate');
  } finally {
    await browser?.close();
    server.close();
    server.closeAllConnections();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
