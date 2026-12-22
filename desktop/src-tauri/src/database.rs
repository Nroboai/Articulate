use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const V1: &str = include_str!("../../sqlite-store/schema-v1.sql");
pub const MAX_MEDIA: usize = 64 * 1024 * 1024;

pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    db.execute_batch("PRAGMA foreign_keys = ON;")?;
    match version {
        0 => {
            let populated: bool = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%')",
                [],
                |r| r.get(0),
            )?;
            if populated {
                return Err(rusqlite::Error::InvalidQuery);
            }
            if let Err(error) = db.execute_batch(V1) {
                if !db.is_autocommit() {
                    db.execute_batch("ROLLBACK")?;
                }
                return Err(error);
            }
        }
        1 => (),
        _ => return Err(rusqlite::Error::InvalidQuery),
    }
    // Fail closed on an unrelated database with the same user_version.
    db.prepare("SELECT t.id, t.created_ms, t.prompt, t.sample, t.source, t.note, t.transcript,
        t.duration_ms, t.voiced_ms, t.pitch_hz, t.peaks_json, t.media_key, t.mime,
        t.media_bytes, t.media_sha256, t.analysis_version, t.revision, s.kind, s.ordinal,
        s.start_ms, s.end_ms, s.content, s.confidence, i.source_id, i.record_sha256
        FROM takes t LEFT JOIN spans s ON s.take_id=t.id LEFT JOIN ingest i ON i.take_id=t.id LIMIT 0")?;
    db.prepare("SELECT media_key FROM pending_unlink LIMIT 0")?;
    let triggers: i64 = db.query_row("SELECT count(*) FROM sqlite_schema WHERE type='trigger'
        AND name IN ('span_bounds','span_update_bounds','immutable_duration','remove_media','avoid_pending_media')",
        [], |row| row.get(0))?;
    if triggers != 5 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(())
}

pub fn update_note(
    db: &Connection,
    id: &str,
    expected_revision: i64,
    note: &str,
) -> rusqlite::Result<Option<i64>> {
    if !valid_id(id) || expected_revision < 1 || note.encode_utf16().count() > 10_000 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    db.query_row("UPDATE takes SET note=?1, revision=revision+1 WHERE id=?2 AND revision=?3 RETURNING revision",
        params![note, id, expected_revision], |row| row.get(0)).optional()
}

pub fn valid_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Take {
    id: String,
    created: i64,
    prompt: String,
    sample: bool,
    #[serde(default = "legacy")]
    source: String,
    note: String,
    text: String,
    duration: f64,
    voiced_seconds: f64,
    pitch_hz: Option<f64>,
    peaks: Vec<f64>,
    segments: Vec<Segment>,
    pauses: Vec<Span>,
    #[serde(default)]
    words: Vec<Word>,
    mime: String,
}
fn legacy() -> String {
    "legacy".into()
}

#[derive(Deserialize)]
struct Span {
    start: f64,
    end: f64,
}
#[derive(Deserialize)]
struct Segment {
    start: f64,
    end: f64,
    text: String,
}
#[derive(Deserialize)]
struct Word {
    start: f64,
    end: f64,
    text: String,
    word: String,
    probability: Option<f64>,
}

fn ms(sec: f64) -> i64 {
    (sec * 1000.0).round() as i64
}
fn sha(data: &[u8]) -> String {
    use std::fmt::Write;
    let mut digest = String::with_capacity(64);
    for byte in Sha256::digest(data) {
        write!(&mut digest, "{byte:02x}").unwrap();
    }
    digest
}

impl Take {
    fn validate(&self) -> Result<()> {
        if !valid_id(&self.id)
            || self.note.encode_utf16().count() > 10_000
            || self.prompt.encode_utf16().count() > 500
            || self.text.encode_utf16().count() > 100_000
            || !(0.0..=3600.0).contains(&self.duration)
            || !(0.0..=self.duration).contains(&self.voiced_seconds)
            || self.mime.len() > 128
            || !self.mime.is_ascii()
            || !(self.mime.starts_with("audio/") || self.mime.starts_with("video/"))
            || self.peaks.len() > 2048
            || self.peaks.iter().any(|x| !(0.0..=1.0).contains(x))
            || self.segments.len() > 5000
            || self.pauses.len() > 5000
            || self.words.len() > 20_000
        {
            return Err("invalid take".into());
        }
        for (start, end) in self
            .segments
            .iter()
            .map(|s| (s.start, s.end))
            .chain(self.pauses.iter().map(|p| (p.start, p.end)))
            .chain(self.words.iter().map(|w| (w.start, w.end)))
        {
            if start < 0.0 || end < start || ms(end) > ms(self.duration) {
                return Err("invalid span".into());
            }
        }
        Ok(())
    }

    // Match sqliteStore.cjs canonicalRecordHash, including object order and JS numbers.
    // The v1 fingerprint predates timed words. Keep it stable for idempotent imports.
    fn fingerprint(&self, media_sha256: &str) -> Result<String> {
        #[derive(Serialize)]
        struct TimedText<'a> {
            start_ms: i64,
            end_ms: i64,
            text: &'a str,
        }
        #[derive(Serialize)]
        struct Gap {
            start_ms: i64,
            end_ms: i64,
        }
        #[derive(Serialize)]
        struct Payload<'a> {
            id: &'a str,
            created: i64,
            prompt: &'a str,
            sample: bool,
            source: &'a str,
            note: &'a str,
            text: &'a str,
            duration_ms: i64,
            voiced_ms: i64,
            pitch_hz: Option<f64>,
            peaks: &'a [f64],
            segments: Vec<TimedText<'a>>,
            pauses: Vec<Gap>,
            mime: &'a str,
            media_sha256: &'a str,
        }
        struct JsNumbers;
        impl serde_json::ser::Formatter for JsNumbers {
            fn write_f64<W: ?Sized + Write>(
                &mut self,
                out: &mut W,
                value: f64,
            ) -> std::io::Result<()> {
                out.write_all(ryu_js::Buffer::new().format_finite(value).as_bytes())
            }
        }
        let payload = Payload {
            id: &self.id,
            created: self.created,
            prompt: &self.prompt,
            sample: self.sample,
            source: &self.source,
            note: &self.note,
            text: &self.text,
            duration_ms: ms(self.duration),
            voiced_ms: ms(self.voiced_seconds),
            pitch_hz: self.pitch_hz,
            peaks: &self.peaks,
            segments: self
                .segments
                .iter()
                .map(|s| TimedText {
                    start_ms: ms(s.start),
                    end_ms: ms(s.end),
                    text: &s.text,
                })
                .collect(),
            pauses: self
                .pauses
                .iter()
                .map(|s| Gap {
                    start_ms: ms(s.start),
                    end_ms: ms(s.end),
                })
                .collect(),
            mime: &self.mime,
            media_sha256,
        };
        let mut bytes = Vec::new();
        payload.serialize(&mut serde_json::Serializer::with_formatter(
            &mut bytes, JsNumbers,
        ))?;
        Ok(sha(&bytes))
    }
}

pub struct Library {
    db: Connection,
    media: PathBuf,
    staging: PathBuf,
}

fn plain_path(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("unexpected reparse point".into());
        }
    }
    if meta.is_symlink() {
        return Err("unexpected link".into());
    }
    Ok(())
}

impl Library {
    pub fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        plain_path(root)?;
        let path = root.join("library.sqlite");
        if path.try_exists()? {
            plain_path(&path)?;
        }
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        migrate(&db)?;
        db.execute_batch("PRAGMA journal_mode=WAL;")?;
        let media = root.join("media");
        let staging = root.join("staging");
        for dir in [&media, &staging] {
            fs::create_dir_all(dir)?;
            plain_path(dir)?;
        }
        let store = Self { db, media, staging };
        store.flush()?;
        Ok(store)
    }

    pub fn save(&mut self, take: Take, data: &[u8]) -> Result<Value> {
        take.validate()?;
        if data.is_empty() || data.len() > MAX_MEDIA {
            return Err("invalid media size".into());
        }
        let digest = sha(data);
        let fingerprint = take.fingerprint(&digest)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing = tx.query_row(
            "SELECT t.id,i.record_sha256,t.revision,t.note FROM ingest i JOIN takes t ON t.id=i.take_id WHERE i.source_id=?1",
            [&take.id], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,i64>(2)?,r.get::<_,String>(3)?))).optional()?;
        if let Some((id, hash, revision, note)) = existing {
            if fingerprint != hash || take.note != note {
                return Err("conflict".into());
            }
            return Ok(json!({"takeId":id,"revision":revision}));
        }
        let id = Uuid::new_v4().to_string();
        let key = Uuid::new_v4().simple().to_string();
        tx.execute("INSERT INTO takes (id,created_ms,prompt,sample,source,note,transcript,duration_ms,voiced_ms,
            pitch_hz,peaks_json,media_key,mime,media_bytes,media_sha256,analysis_version)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,'desktop-0.2')",
            params![id,take.created,take.prompt,take.sample,take.source,take.note,take.text,ms(take.duration),
                ms(take.voiced_seconds),take.pitch_hz,serde_json::to_string(&take.peaks)?,key,take.mime,data.len() as i64,digest])?;
        {
            let mut add = tx.prepare("INSERT INTO spans (take_id,kind,ordinal,start_ms,end_ms,content,confidence) VALUES (?1,?2,?3,?4,?5,?6,?7)")?;
            for (i, s) in take.segments.iter().enumerate() {
                add.execute(params![
                    id,
                    "segment",
                    i as i64,
                    ms(s.start),
                    ms(s.end),
                    s.text,
                    None::<f64>
                ])?;
            }
            for (i, s) in take.pauses.iter().enumerate() {
                add.execute(params![
                    id,
                    "pause",
                    i as i64,
                    ms(s.start),
                    ms(s.end),
                    None::<String>,
                    None::<f64>
                ])?;
            }
            for (i, s) in take.words.iter().enumerate() {
                let text = if s.text.trim().is_empty() {
                    &s.word
                } else {
                    &s.text
                };
                add.execute(params![
                    id,
                    "word",
                    i as i64,
                    ms(s.start),
                    ms(s.end),
                    text,
                    s.probability
                ])?;
            }
        }
        tx.execute(
            "INSERT INTO ingest (source_id,record_sha256,take_id) VALUES (?1,?2,?3)",
            params![take.id, fingerprint, id],
        )?;
        plain_path(&self.staging)?;
        plain_path(&self.media)?;
        let mut staged = tempfile::NamedTempFile::new_in(&self.staging)?;
        staged.write_all(data)?;
        staged.as_file().sync_all()?;
        let dest = self.media.join(key);
        drop(staged.persist_noclobber(&dest)?);
        if let Err(error) = tx.commit() {
            let _ = fs::remove_file(dest);
            return Err(error.into());
        }
        Ok(json!({"takeId":id,"revision":1}))
    }

    pub fn list(&self) -> Result<Vec<Value>> {
        let mut stmt = self.db.prepare("SELECT id, created_ms,prompt,sample,note,transcript,duration_ms,voiced_ms,
            pitch_hz,peaks_json,mime,revision,source FROM takes ORDER BY created_ms DESC,id LIMIT 500")?;
        let mut spans = self.db.prepare("SELECT kind,start_ms,end_ms,content,confidence FROM spans WHERE take_id=?1 ORDER BY kind,ordinal")?;
        let mut rows = stmt.query([])?;
        let mut result = Vec::new();
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let mut segments = Vec::new();
            let mut pauses = Vec::new();
            let mut words = Vec::new();
            let mut items = spans.query([&id])?;
            while let Some(s) = items.next()? {
                let start = s.get::<_, i64>(1)? as f64 / 1000.0;
                let end = s.get::<_, i64>(2)? as f64 / 1000.0;
                let content = s.get::<_, Option<String>>(3)?.unwrap_or_default();
                let text = content.trim();
                match s.get::<_, String>(0)?.as_str() {
                    "segment" => segments.push(json!({"start":start,"end":end,"text":content})),
                    "pause" => pauses.push(json!({"start":start,"end":end})),
                    "word" if !text.is_empty() => {
                        let word = crate::speech::lexical(text);
                        words.push(json!({"start":start,"end":end,"text":text,
                            "word":if word.is_empty() {text} else {word},"probability":s.get::<_,Option<f64>>(4)?}));
                    }
                    _ => (),
                }
            }
            result.push(json!({"id":id,"created":row.get::<_,i64>(1)?,"prompt":row.get::<_,String>(2)?,
                "sample":row.get::<_,bool>(3)?,"note":row.get::<_,String>(4)?,"text":row.get::<_,String>(5)?,
                "duration":row.get::<_,i64>(6)? as f64/1000.0,"voicedSeconds":row.get::<_,i64>(7)? as f64/1000.0,
                "pitchHz":row.get::<_,Option<f64>>(8)?,"peaks":serde_json::from_str::<Vec<f64>>(&row.get::<_,String>(9)?)?,
                "mime":row.get::<_,String>(10)?,"revision":row.get::<_,i64>(11)?,"source":row.get::<_,String>(12)?,
                "words":words,"segments":segments,"pauses":pauses}));
        }
        Ok(result)
    }

    fn path(&self, key: &str) -> Result<PathBuf> {
        if key.len() != 32
            || !key
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("invalid media key".into());
        }
        plain_path(&self.media)?;
        Ok(self.media.join(key))
    }

    pub fn media(&self, id: &str) -> Result<Vec<u8>> {
        let (key, len, digest) = self.db.query_row(
            "SELECT media_key,media_bytes,media_sha256 FROM takes WHERE id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )?;
        let path = self.path(&key)?;
        plain_path(&path)?;
        if !(1..=MAX_MEDIA as i64).contains(&len) || fs::metadata(&path)?.len() != len as u64 {
            return Err("media unavailable".into());
        }
        let data = fs::read(path)?;
        if sha(&data) != digest {
            return Err("invalid media".into());
        }
        Ok(data)
    }

    pub fn edit(&self, id: &str, revision: i64, note: &str) -> Result<Value> {
        Ok(match update_note(&self.db, id, revision, note)? {
            Some(rev) => json!({"ok":true,"revision":rev}),
            None => json!({"ok":false,"reason":"stale_or_missing"}),
        })
    }

    pub fn delete(&self, id: &str) -> Result<bool> {
        let changed = self.db.execute("DELETE FROM takes WHERE id=?1", [id])?;
        self.flush()?;
        Ok(changed == 1)
    }

    fn flush(&self) -> Result<()> {
        let mut stmt = self.db.prepare("SELECT media_key FROM pending_unlink WHERE media_key NOT IN (SELECT media_key FROM takes)")?;
        let keys = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for key in keys {
            let path = self.path(&key)?;
            if path.try_exists()? {
                plain_path(&path)?;
                if fs::remove_file(path).is_err() {
                    continue;
                }
            }
            self.db
                .execute("DELETE FROM pending_unlink WHERE media_key=?1", [key])?;
        }
        Ok(())
    }
}
