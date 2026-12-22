'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const MEDIA_KEY_RE = /^[0-9a-f]{32}$/;
const ALLOWED_SOURCES = new Set(['legacy', 'mic', 'camera', 'file', 'demo']);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function toMs(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid timestamp');
  return Math.round(seconds * 1000);
}

function canonicalRecordHash(record, mediaSha256) {
  const payload = {
    id: record.id,
    created: record.created,
    prompt: record.prompt,
    sample: Boolean(record.sample),
    source: record.source ?? 'legacy',
    note: record.note ?? '',
    text: record.text ?? '',
    duration_ms: toMs(record.duration),
    voiced_ms: toMs(record.voicedSeconds),
    pitch_hz: record.pitchHz ?? null,
    peaks: record.peaks,
    segments: (record.segments ?? []).map((s) => ({
      start_ms: toMs(s.start),
      end_ms: toMs(s.end),
      text: s.text,
    })),
    pauses: (record.pauses ?? []).map((p) => ({
      start_ms: toMs(p.start),
      end_ms: toMs(p.end),
    })),
    mime: record.mime,
    media_sha256: mediaSha256,
  };
  return sha256(JSON.stringify(payload));
}

function assertValidMediaKey(key) {
  if (!MEDIA_KEY_RE.test(key)) throw new Error('Invalid media key');
}

function writeStagedMedia(stagingDir, mediaDir, mediaKey, bytes) {
  assertValidMediaKey(mediaKey);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Media payload must be non-empty bytes');
  const tmpPath = path.join(stagingDir, `${mediaKey}.tmp`);
  const finalPath = path.join(mediaDir, mediaKey);
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return {
    tmpPath,
    finalPath,
    commit() {
      fs.renameSync(tmpPath, finalPath);
    },
    discard() {
      fs.rmSync(tmpPath, { force: true });
    },
  };
}

function openSqliteStore(rootDir) {
  const dbPath = path.join(rootDir, 'library.sqlite');
  const mediaDir = path.join(rootDir, 'media');
  const stagingDir = path.join(rootDir, 'staging');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version === 0) {
    const schema = fs.readFileSync(path.join(__dirname, 'schema-v1.sql'), 'utf8');
    db.exec(schema);
  } else if (version !== 1) {
    db.close();
    throw new Error(`Unsupported schema version: ${version}`);
  }

  function importTake(record, mediaBytes, analysisVersion = 'preview-0.1') {
    if (!record || typeof record.id !== 'string' || !record.id.length) {
      throw new Error('Take record requires a non-empty id');
    }
    const source = record.source ?? 'legacy';
    if (!ALLOWED_SOURCES.has(source)) throw new Error(`Unsupported source: ${source}`);
    const mediaSha = sha256(mediaBytes);
    const fingerprint = canonicalRecordHash(record, mediaSha);

    const existing = db.prepare('SELECT take_id, record_sha256 FROM ingest WHERE source_id = ?').get(record.id);
    if (existing) {
      if (existing.record_sha256 !== fingerprint) {
        throw new Error(`Conflict for source_id ${record.id}`);
      }
      return { takeId: existing.take_id, status: 'duplicate' };
    }

    const takeId = randomUUID();
    const mediaKey = randomBytes(16).toString('hex');
    const staged = writeStagedMedia(stagingDir, mediaDir, mediaKey, mediaBytes);
    let movedToFinal = false;

    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(`
          INSERT INTO takes (
            id, created_ms, prompt, sample, source, note, transcript,
            duration_ms, voiced_ms, pitch_hz, peaks_json,
            media_key, mime, media_bytes, media_sha256, analysis_version, revision
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(
          takeId,
          record.created,
          record.prompt,
          record.sample ? 1 : 0,
          source,
          record.note ?? '',
          record.text ?? '',
          toMs(record.duration),
          toMs(record.voicedSeconds),
          record.pitchHz ?? null,
          JSON.stringify(record.peaks),
          mediaKey,
          record.mime,
          mediaBytes.length,
          mediaSha,
          analysisVersion,
        );

        const insertSpan = db.prepare(
          'INSERT INTO spans (take_id, kind, ordinal, start_ms, end_ms, content, confidence) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        (record.segments ?? []).forEach((seg, i) => {
          insertSpan.run(takeId, 'segment', i, toMs(seg.start), toMs(seg.end), seg.text ?? null, seg.confidence ?? null);
        });
        (record.pauses ?? []).forEach((pause, i) => {
          insertSpan.run(takeId, 'pause', i, toMs(pause.start), toMs(pause.end), null, null);
        });
        (record.words ?? []).forEach((word, i) => {
          insertSpan.run(takeId, 'word', i, toMs(word.start), toMs(word.end), word.text?.trim() || word.word || null, word.probability ?? word.confidence ?? null);
        });

        db.prepare('INSERT INTO ingest (source_id, record_sha256, take_id) VALUES (?, ?, ?)').run(
          record.id,
          fingerprint,
          takeId,
        );

        staged.commit();
        movedToFinal = true;
        db.exec('COMMIT');
        return { takeId, mediaKey, status: 'imported' };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      if (movedToFinal) fs.rmSync(staged.finalPath, { force: true });
      else staged.discard();
      throw error;
    }
  }

  function listTakes({ limit = 50, offset = 0 } = {}) {
    return db.prepare(`
      SELECT id, created_ms, prompt, sample, source, note, transcript,
             duration_ms, voiced_ms, pitch_hz, mime, media_bytes,
             analysis_version, revision
      FROM takes
      ORDER BY created_ms DESC, id ASC
      LIMIT ? OFFSET ?
    `).all(limit, offset).map((row) => ({
      ...row,
      sample: row.sample === 1,
      duration: row.duration_ms / 1000,
      voicedSeconds: row.voiced_ms / 1000,
    }));
  }

  function getTake(id) {
    const row = db.prepare('SELECT * FROM takes WHERE id = ?').get(id);
    if (!row) return null;
    const spans = db.prepare(
      'SELECT kind, ordinal, start_ms, end_ms, content, confidence FROM spans WHERE take_id = ? ORDER BY kind, ordinal'
    ).all(id);
    const segments = [];
    const pauses = [];
    const words = [];
    for (const s of spans) {
      if (s.kind === 'segment') segments.push({ start: s.start_ms / 1000, end: s.end_ms / 1000, text: s.content ?? '' });
      if (s.kind === 'pause') pauses.push({ start: s.start_ms / 1000, end: s.end_ms / 1000 });
      if (s.kind === 'word' && s.content?.trim()) {
        const text = s.content.trim();
        const word = text.replace(/^[,.;:!?()"'“”‘’]+|[,.;:!?()"'“”‘’]+$/g, '') || text;
        words.push({ start: s.start_ms / 1000, end: s.end_ms / 1000, text, word, probability: s.confidence });
      }
    }
    return {
      id: row.id,
      created: row.created_ms,
      prompt: row.prompt,
      sample: row.sample === 1,
      source: row.source,
      note: row.note,
      text: row.transcript,
      duration: row.duration_ms / 1000,
      voicedSeconds: row.voiced_ms / 1000,
      pitchHz: row.pitch_hz,
      peaks: JSON.parse(row.peaks_json),
      mime: row.mime,
      mediaBytes: row.media_bytes,
      mediaSha256: row.media_sha256,
      analysisVersion: row.analysis_version,
      revision: row.revision,
      segments,
      pauses,
      words,
    };
  }

  function readMediaPath(id) {
    const row = db.prepare('SELECT media_key, mime, media_bytes FROM takes WHERE id = ?').get(id);
    if (!row) return null;
    assertValidMediaKey(row.media_key);
    const resolved = path.resolve(mediaDir, row.media_key);
    if (!resolved.startsWith(path.resolve(mediaDir) + path.sep)) {
      throw new Error('Resolved media path escapes media root');
    }
    return { filePath: resolved, mime: row.mime, bytes: row.media_bytes };
  }

  function updateNote(id, expectedRevision, note) {
    const updated = db.prepare(
      'UPDATE takes SET note = ?, revision = revision + 1 WHERE id = ? AND revision = ? RETURNING revision'
    ).get(note, id, expectedRevision);
    return updated ? { ok: true, revision: updated.revision } : { ok: false, reason: 'stale_or_missing' };
  }
  function deleteTake(id) {
    const res = db.prepare('DELETE FROM takes WHERE id = ?').run(id);
    return res.changes === 1;
  }

  function flushPendingUnlinks() {
    const rows = db.prepare('SELECT media_key FROM pending_unlink').all();
    let removed = 0;
    for (const { media_key: key } of rows) {
      assertValidMediaKey(key);
      const target = path.resolve(mediaDir, key);
      if (!target.startsWith(path.resolve(mediaDir) + path.sep)) {
        throw new Error('Pending unlink path escapes media root');
      }
      fs.rmSync(target, { force: true });
      db.prepare('DELETE FROM pending_unlink WHERE media_key = ?').run(key);
      removed++;
    }
    return removed;
  }

  function exportManifest() {
    const takes = listTakes({ limit: 100_000, offset: 0 });
    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      count: takes.length,
      totalMediaBytes: takes.reduce((sum, t) => sum + t.media_bytes, 0),
      takes,
    };
  }

  return {
    dbPath,
    mediaDir,
    stagingDir,
    importTake,
    listTakes,
    getTake,
    readMediaPath,
    updateNote,
    deleteTake,
    flushPendingUnlinks,
    exportManifest,
    close: () => db.close(),
  };
}

module.exports = { openSqliteStore, canonicalRecordHash };
