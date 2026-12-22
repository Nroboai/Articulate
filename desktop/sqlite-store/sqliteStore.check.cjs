'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { openSqliteStore } = require('./sqliteStore.cjs');

function fixture(overrides = {}) {
  return {
    id: 'idb-take-1',
    created: 1700000000000,
    prompt: 'Describe a project you led.',
    sample: false,
    source: 'mic',
    note: 'First note',
    text: 'Hello world',
    duration: 3.25,
    voicedSeconds: 1.5,
    pitchHz: null,
    peaks: Array(120).fill(0.25),
    segments: [{ start: 0.2, end: 1.4, text: 'Hello world' }],
    pauses: [{ start: 1.4, end: 2.1 }],
    mime: 'audio/wav',
    words: [
      { word: 'Hello', text: 'Hello,', probability: 0.91, start: 0.2, end: 0.6 },
      { word: 'world', text: 'world', probability: 0, start: 0.65, end: 1.4 },
    ],
    ...overrides,
  };
}

test('file-backed SQLite migration handles idempotency, conflicts, rollback, revisions, pagination, unlink queue, and reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articulate-sqlite-'));
  let store;
  try {
    store = openSqliteStore(dir);
    const audioA = Buffer.from('synthetic wav payload A');
    const audioB = Buffer.from('synthetic wav payload B');

    // Initial import + idempotent re-import
    const first = store.importTake(fixture(), audioA);
    assert.equal(first.status, 'imported');
    const dup = store.importTake(fixture(), audioA);
    assert.equal(dup.status, 'duplicate');
    assert.equal(dup.takeId, first.takeId);

    // Conflict rejection (same source id, different note or bytes)
    assert.throws(() => store.importTake(fixture({ note: 'Edited' }), audioA), /Conflict/);
    assert.throws(() => store.importTake(fixture(), audioB), /Conflict/);

    // Invalid span triggers DB rollback AND removes staged/final media file
    assert.throws(
      () => store.importTake(fixture({ id: 'bad-span', pauses: [{ start: 0, end: 99 }] }), audioB),
      /exceeds/,
    );
    assert.equal(fs.readdirSync(store.stagingDir).length, 0);
    assert.equal(fs.readdirSync(store.mediaDir).length, 1);

    // Import second take & verify metadata-only pagination
    const second = store.importTake(fixture({ id: 'idb-take-2', created: 1700000005000, note: 'Second note' }), audioB);
    const page1 = store.listTakes({ limit: 1, offset: 0 });
    assert.equal(page1.length, 1);
    assert.equal(page1[0].id, second.takeId);
    assert.equal('blob' in page1[0], false);
    assert.equal('peaks_json' in page1[0], false);

    // Full read & media path safety
    const full = store.getTake(first.takeId);
    assert.equal(full.pitchHz, null);
    assert.deepEqual(full.words, fixture().words);
    assert.deepEqual(full.pauses, [{ start: 1.4, end: 2.1 }]);
    const media = store.readMediaPath(first.takeId);
    assert.ok(media.filePath.startsWith(store.mediaDir + path.sep));
    assert.equal(fs.readFileSync(media.filePath).toString(), 'synthetic wav payload A');

    // Optimistic concurrency on note updates
    assert.deepEqual(store.updateNote(first.takeId, 1, 'Updated note'), { ok: true, revision: 2 });
    assert.deepEqual(store.updateNote(first.takeId, 1, 'Stale overwrite'), { ok: false, reason: 'stale_or_missing' });
    assert.equal(store.getTake(first.takeId).note, 'Updated note');
    assert.deepEqual(store.updateNote(first.takeId, 2, 'Second edit'), { ok: true, revision: 3 });
    assert.deepEqual(store.updateNote(first.takeId, 2, 'Stale'), { ok: false, reason: 'stale_or_missing' });
    assert.equal(store.getTake(first.takeId).note, 'Second edit');

    // Delete queues media unlink without deleting survivor
    assert.equal(store.deleteTake(first.takeId), true);
    assert.equal(store.getTake(first.takeId), null);
    assert.equal(store.getTake(second.takeId).note, 'Second note');
    assert.equal(fs.existsSync(media.filePath), true); // queued, not yet unlinked

    // Close & reopen verifies persistence and pending unlink recovery
    store.close();
    store = openSqliteStore(dir);
    assert.equal(store.flushPendingUnlinks(), 1);
    assert.equal(fs.existsSync(media.filePath), false);
    assert.equal(store.listTakes().length, 1);
    assert.equal(store.exportManifest().totalMediaBytes, audioB.length);
  } finally {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
