'use strict';

// Disposable v1 fixture used by the Rust integration test.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { openSqliteStore } = require('./sqliteStore.cjs');

function create(root) {
  fs.mkdirSync(root); // must be a new, dedicated directory
  let store;
  try {
    store = openSqliteStore(root);
    fs.writeFileSync(path.join(root, '.articulate-legacy-test-fixture'), 'synthetic fixture\n', { flag: 'wx' });
    const take = {
      id: 'synthetic-take', created: 1, prompt: 'Fixture prompt', source: 'legacy',
      note: 'old', text: 'hello world', duration: 2, voicedSeconds: 1.2, peaks: [0.2],
      mime: 'audio/webm', segments: [{ start: 0.1, end: 0.8, text: 'hello' }],
      pauses: [{ start: 0.8, end: 1.1 }],
      words: [{ start: 0.1, end: 0.4, text: 'hello', probability: 0.95 },
        { start: 0.45, end: 0.8, text: 'world' }],
    };
    store.importTake(take, Buffer.from('synthetic-media'));
    const survivor = { ...take, id:'synthetic-survivor', created:2, prompt:'Survivor' };
    store.importTake(survivor, Buffer.from('other-synthetic-media'));
    store.close(); store = null;
    return root;
  } catch (e) { if (store) store.close(); throw e; }
}

function verify(root, beforeDelete = false) {
  if (!fs.existsSync(path.join(root, '.articulate-legacy-test-fixture'))) throw new Error('Not a marked test fixture');
  const store = openSqliteStore(root);
  try {
    const takes = store.listTakes({ limit: 10 });
    if (beforeDelete) {
      assert.equal(takes.length, 2);
      const updated = store.getTake(takes.find(t => t.prompt === 'Fixture prompt').id);
      assert.equal(updated.revision, 3);
      assert.equal(updated.note, 'newer note');
      assert.equal(updated.words[0].probability, 0.95);
      return;
    }
    if (takes.length !== 1) throw new Error('Expected only the surviving fixture take');
    const source = store.dbPath; // reopened through the production Node store
    const row = store.getTake(takes.find(t => t.prompt === 'Survivor').id);
    if (!row || row.words.length !== 2 || row.pauses.length !== 1) throw new Error('Span data missing');
    const db = new (require('node:sqlite').DatabaseSync)(source);
    try {
      if (db.prepare('SELECT count(*) AS n FROM pending_unlink').get().n !== 1) throw new Error('Unlink queue missing');
    } finally { db.close(); }
    assert.equal(store.flushPendingUnlinks(), 1);
    assert.equal(fs.readdirSync(store.mediaDir).length, 1);
    assert.equal(fs.readFileSync(store.readMediaPath(row.id).filePath, 'utf8'), 'other-synthetic-media');
  } finally { store.close(); }
}

function selfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'articulate-legacy-'));
  const fixture = path.join(root, 'fixture');
  try {
    create(fixture);
    const store = openSqliteStore(fixture);
    try {
      const id = store.listTakes({ limit: 10 }).find(t => t.prompt === 'Fixture prompt').id;
      if (!store.updateNote(id, 1, 'new note').ok) throw new Error('First revision update failed');
      if (!store.updateNote(id, 2, 'newer note').ok) throw new Error('Second revision update failed');
      if (store.updateNote(id, 1, 'stale write').ok) throw new Error('Stale update unexpectedly succeeded');
      verify(fixture, true);
      assert.equal(store.deleteTake(id), true);
    } finally { store.close(); }
    verify(fixture);
  }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

if (require.main === module) {
  const [mode, root] = process.argv.slice(2);
  if (!mode) selfTest();
  else if (mode === '--reopen' && root) verify(path.resolve(root), true);
  else if ((mode === '--create' || mode === '--verify') && root) (mode === '--create' ? create : verify)(path.resolve(root));
  else throw new Error('Usage: legacy-fixture.cjs [--create|--verify <dedicated-tempdir>]');
}
module.exports = { create, verify, selfTest };
