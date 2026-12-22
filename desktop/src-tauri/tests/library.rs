use articulate_lib::database::Library;
use serde_json::json;
use std::{fs, path::Path, process::Command};

#[test]
fn rust_save_can_be_retried_from_node_without_duplicating_media() {
    let dir = tempfile::tempdir().unwrap();
    let mut lib = Library::open(dir.path()).unwrap();
    let input = json!({"id":"synthetic-draft","created":5,"prompt":"Fixture","sample":false,
        "duration":1.25,"voicedSeconds":0.65,"pitchHz":210,"peaks":[0,0.0000001,0.5,1],
        "mime":"audio/wav","text":"Synthetic","note":"initial",
        "segments":[{"start":0.125,"end":0.5,"text":"Synthetic"}],
        "pauses":[{"start":0.75,"end":1.25}],
        "words":[{"start":0.125,"end":0.5,"word":"Synthetic","text":"Synthetic,","probability":0.9}]});
    let bytes = b"test-media";
    let receipt = lib
        .save(serde_json::from_value(input.clone()).unwrap(), bytes)
        .unwrap();
    let id = receipt["takeId"].as_str().unwrap();
    assert_ne!(id, "synthetic-draft");
    assert_eq!(lib.media(id).unwrap(), bytes);
    assert_eq!(
        lib.save(serde_json::from_value(input.clone()).unwrap(), bytes)
            .unwrap(),
        receipt
    );
    assert!(lib
        .save(serde_json::from_value(input.clone()).unwrap(), b"different")
        .is_err());
    let node=Command::new("node").current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
        .args(["-e",r#"
            const assert=require('node:assert/strict');
            const s=require('./sqlite-store/sqliteStore.cjs').openSqliteStore(process.argv[1]);
            try {
                const take=JSON.parse(process.argv[2]), id=process.argv[3];
                assert.deepEqual(s.importTake(take,Buffer.from('test-media')),{takeId:id,status:'duplicate'});
                assert.deepEqual(s.getTake(id).words,take.words);
                assert.equal(s.updateNote(id,1,'edited in Node').revision,2);
            } finally { s.close(); }
        "#]).arg(dir.path()).arg(input.to_string()).arg(id).status().unwrap();
    assert!(node.success());
    assert_eq!(lib.edit(id, 1, "stale").unwrap()["ok"], false);
    assert_eq!(lib.list().unwrap()[0]["note"], "edited in Node");
    assert_eq!(lib.edit(id, 2, "third").unwrap()["revision"], 3);
    assert!(lib.edit(id, 3, &"🙂".repeat(5001)).is_err());
    assert!(lib
        .save(serde_json::from_value(input.clone()).unwrap(), bytes)
        .is_err());
    let mut bad = input;
    bad["id"] = json!("different");
    bad["words"][0]["probability"] = json!(2);
    assert!(lib
        .save(serde_json::from_value(bad).unwrap(), bytes)
        .is_err());
    assert_eq!(lib.list().unwrap().len(), 1);
    assert_eq!(fs::read_dir(dir.path().join("staging")).unwrap().count(), 0);
    assert_eq!(fs::read_dir(dir.path().join("media")).unwrap().count(), 1);
    drop(lib);
    let reopened = Library::open(dir.path()).unwrap();
    let rows = reopened.list().unwrap();
    assert_eq!(rows[0]["revision"], 3);
    assert_eq!(rows[0]["words"][0]["start"], 0.125);
    assert!(reopened.delete(id).unwrap());
    assert!(reopened.list().unwrap().is_empty());
    assert_eq!(fs::read_dir(dir.path().join("media")).unwrap().count(), 0);
}
