use articulate_lib::database::{migrate, update_note};
use rusqlite::Connection;
use std::{path::PathBuf, process::Command};

#[test]
fn legacy_v1_migration_notes_spans_and_unlink_parity() {
    let temp = tempfile::tempdir().unwrap();
    let fixture = temp.path().join("fixture");
    let helper = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("sqlite-store/legacy-fixture.cjs");
    assert!(Command::new("node")
        .args([
            helper.to_str().unwrap(),
            "--create",
            fixture.to_str().unwrap()
        ])
        .status()
        .unwrap()
        .success());
    let db = Connection::open(fixture.join("library.sqlite")).unwrap();
    migrate(&db).unwrap();

    let spans: (i64, i64, i64) = db.query_row(
        "SELECT count(*), min(start_ms), max(end_ms) FROM spans WHERE take_id=(SELECT take_id FROM ingest WHERE source_id='synthetic-take')",
        [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ).unwrap();
    assert_eq!(spans, (4, 100, 1100));
    let take_id: String = db
        .query_row(
            "SELECT take_id FROM ingest WHERE source_id='synthetic-take'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(take_id, "synthetic-take");
    assert_eq!(
        update_note(&db, "synthetic-take", 1, "wrong ID").unwrap(),
        None
    );
    let timing: (f64, f64, f64) = db.query_row(
        "SELECT start_ms/1000.0,end_ms/1000.0,confidence FROM spans WHERE take_id=?1 AND kind='word' AND ordinal=0",
        [&take_id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
    assert_eq!(timing, (0.1, 0.4, 0.95));
    assert_eq!(update_note(&db, &take_id, 1, "new note").unwrap(), Some(2));
    assert_eq!(
        update_note(&db, &take_id, 2, "newer note").unwrap(),
        Some(3)
    );
    assert_eq!(update_note(&db, &take_id, 1, "stale write").unwrap(), None);
    let (note, revision): (String, i64) = db
        .query_row(
            "SELECT note, revision FROM takes WHERE id=?1",
            [&take_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((note.as_str(), revision), ("newer note", 3));
    assert!(Command::new("node")
        .args([
            helper.to_str().unwrap(),
            "--reopen",
            fixture.to_str().unwrap()
        ])
        .status()
        .unwrap()
        .success());
    db.execute("DELETE FROM takes WHERE id=?1", [&take_id])
        .unwrap();
    let queued: String = db
        .query_row("SELECT media_key FROM pending_unlink", [], |r| r.get(0))
        .unwrap();
    assert_eq!(queued.len(), 32);
    for table in ["ingest", "spans"] {
        let sql = format!("SELECT count(*) FROM {table} WHERE take_id=?1");
        assert_eq!(
            db.query_row(&sql, [&take_id], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    let survivor: String = db
        .query_row("SELECT id FROM takes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        db.query_row(
            "SELECT source_id FROM ingest WHERE take_id=?1",
            [&survivor],
            |r| r.get::<_, String>(0)
        )
        .unwrap(),
        "synthetic-survivor"
    );
    drop(db);
    assert!(Command::new("node")
        .args([
            helper.to_str().unwrap(),
            "--verify",
            fixture.to_str().unwrap()
        ])
        .status()
        .unwrap()
        .success());
}

#[test]
fn migrate_is_safe_for_memory_unrelated_and_future_databases() {
    let db = Connection::open_in_memory().unwrap();
    migrate(&db).unwrap();
    migrate(&db).unwrap();
    assert_eq!(update_note(&db, "absent", 1, "x").unwrap(), None);

    let unrelated = Connection::open_in_memory().unwrap();
    unrelated
        .execute_batch(
            "CREATE TABLE unrelated (value TEXT); INSERT INTO unrelated VALUES ('kept');",
        )
        .unwrap();
    assert!(migrate(&unrelated).is_err());
    assert_eq!(
        unrelated
            .query_row("SELECT value FROM unrelated", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "kept"
    );

    let future = Connection::open_in_memory().unwrap();
    future.pragma_update(None, "user_version", 99).unwrap();
    assert!(migrate(&future).is_err());
}
