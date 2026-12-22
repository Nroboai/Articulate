use articulate_lib::speech::analyze;
use std::{fs, path::Path, sync::atomic::AtomicBool, time::Instant};

#[test]
fn public_sample_multi_pause_silence_and_cancellation() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    let audio = fs::read(root.join("checks/jfk.wav")).unwrap();
    let data = audio.windows(4).position(|chunk| chunk == b"data").unwrap() + 8;
    let mut multi = audio[..data].to_vec();
    let pcm = &audio[data..];
    let split = 156_800;
    multi.extend(vec![0; 48_000]);
    multi.extend(&pcm[..split]);
    multi.extend(vec![0; 80_000]);
    multi.extend(&pcm[split..]);
    multi.extend(vec![0; 32_000]);
    let size = multi.len() as u32;
    multi[4..8].copy_from_slice(&(size - 8).to_le_bytes());
    multi[data - 4..data].copy_from_slice(&(size - data as u32).to_le_bytes());
    let cancel = AtomicBool::new(false);
    for (name, wav, start, end) in [("jfk", &audio, 0.32, 10.62), ("multi", &multi, 1.79, 14.48)] {
        let t = Instant::now();
        let result = analyze(root, wav, &cancel).unwrap();
        let words = result["words"].as_array().unwrap();
        let first = words.first().unwrap()["start"].as_f64().unwrap();
        let last = words.last().unwrap()["end"].as_f64().unwrap();
        println!(
            "{name} {}ms {} words [{first}, {last}]s",
            t.elapsed().as_millis(),
            words.len()
        );
        assert!((first - start).abs() < 0.15 && (last - end).abs() < 0.15);
        assert_eq!(words.len(), 22);
        assert!(!result["segments"].as_array().unwrap().is_empty());
        assert!(words
            .windows(2)
            .all(|w| w[0]["start"].as_f64() <= w[1]["start"].as_f64()));
        if name == "multi" {
            assert!(result["vadSegments"].as_array().unwrap().len() >= 2);
        }
    }
    assert_eq!(
        analyze(root, &audio, &AtomicBool::new(true)),
        Err("cancelled")
    );
    let mut silent = audio;
    silent[data..].fill(0);
    let result = analyze(root, &silent, &cancel).unwrap();
    assert_eq!(result["alignment"], "silent");
    assert!(result["words"].as_array().unwrap().is_empty());
    silent[22] = 2;
    assert_eq!(analyze(root, &silent, &cancel), Err("invalid_wav"));
}
