-- Articulate Phase 1 SQLite v1 schema (strict, foreign keys enforced).
-- Apply once to an empty database inside a single transaction.
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

CREATE TABLE takes (
  id TEXT PRIMARY KEY,
  created_ms INTEGER NOT NULL CHECK(created_ms >= 0),
  prompt TEXT NOT NULL,
  sample INTEGER NOT NULL CHECK(sample IN (0, 1)),
  source TEXT NOT NULL CHECK(source IN ('legacy', 'mic', 'camera', 'file', 'demo')),
  note TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL,
  duration_ms INTEGER NOT NULL CHECK(duration_ms > 0),
  voiced_ms INTEGER NOT NULL CHECK(voiced_ms BETWEEN 0 AND duration_ms),
  pitch_hz REAL CHECK(pitch_hz > 0),
  peaks_json TEXT NOT NULL CHECK(json_valid(peaks_json) AND json_type(peaks_json) = 'array'),
  media_key TEXT NOT NULL UNIQUE CHECK(length(media_key) = 32 AND media_key NOT GLOB '*[^0-9a-f]*'),
  mime TEXT NOT NULL,
  media_bytes INTEGER NOT NULL CHECK(media_bytes > 0),
  media_sha256 TEXT NOT NULL CHECK(length(media_sha256) = 64 AND media_sha256 NOT GLOB '*[^0-9a-f]*'),
  analysis_version TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;

CREATE INDEX library_order ON takes(created_ms DESC, id);

CREATE TABLE spans (
  take_id TEXT NOT NULL REFERENCES takes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('segment', 'pause', 'word')),
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  start_ms INTEGER NOT NULL CHECK(start_ms >= 0),
  end_ms INTEGER NOT NULL CHECK(end_ms >= start_ms),
  content TEXT,
  confidence REAL CHECK(confidence BETWEEN 0 AND 1),
  PRIMARY KEY(take_id, kind, ordinal)
) STRICT;

CREATE TRIGGER span_bounds BEFORE INSERT ON spans
  WHEN NEW.end_ms > (SELECT duration_ms FROM takes WHERE id = NEW.take_id)
  BEGIN SELECT RAISE(ABORT, 'Span exceeds take duration'); END;

CREATE TRIGGER span_update_bounds BEFORE UPDATE ON spans
  WHEN NEW.end_ms > (SELECT duration_ms FROM takes WHERE id = NEW.take_id)
  BEGIN SELECT RAISE(ABORT, 'Span exceeds take duration'); END;

CREATE TRIGGER immutable_duration BEFORE UPDATE OF duration_ms ON takes
  WHEN NEW.duration_ms <> OLD.duration_ms
  BEGIN SELECT RAISE(ABORT, 'Media duration is immutable'); END;

CREATE TABLE ingest (
  source_id TEXT PRIMARY KEY,
  record_sha256 TEXT NOT NULL CHECK(length(record_sha256) = 64 AND record_sha256 NOT GLOB '*[^0-9a-f]*'),
  take_id TEXT NOT NULL UNIQUE REFERENCES takes(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE pending_unlink (
  media_key TEXT PRIMARY KEY CHECK(length(media_key) = 32 AND media_key NOT GLOB '*[^0-9a-f]*')
) STRICT;

CREATE TRIGGER remove_media AFTER DELETE ON takes
  BEGIN INSERT INTO pending_unlink VALUES (OLD.media_key); END;

CREATE TRIGGER avoid_pending_media BEFORE INSERT ON takes
  WHEN EXISTS (SELECT 1 FROM pending_unlink WHERE media_key = NEW.media_key)
  BEGIN SELECT RAISE(ABORT, 'Media is pending removal'); END;

PRAGMA user_version = 1;
COMMIT;
