//! Local two-stage speech pipeline. All paths and CLI switches are chosen here.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

pub const MAX_WAV: usize = 12 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "invalid_wav";
const FAILED: &str = "speech_unavailable";

fn duration(audio: &[u8]) -> Result<f64> {
    if !(44..=MAX_WAV).contains(&audio.len())
        || &audio[..4] != b"RIFF"
        || &audio[8..12] != b"WAVE"
        || u32::from_le_bytes(audio[4..8].try_into().unwrap()) as usize != audio.len() - 8
    {
        return Err(INVALID);
    }
    let mut format = false;
    let mut pos = 12;
    while pos + 8 <= audio.len() {
        let tag = &audio[pos..pos + 4];
        let len = u32::from_le_bytes(audio[pos + 4..pos + 8].try_into().unwrap()) as usize;
        pos += 8;
        let chunk = audio.get(pos..pos + len).ok_or(INVALID)?;
        match tag {
            b"fmt " => {
                // PCM, mono, 16 kHz, 32000 bytes per second, 2-byte samples, 16 bits.
                if format
                    || !chunk.starts_with(&[1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0])
                {
                    return Err(INVALID);
                }
                format = true;
            }
            b"data" => {
                if !format || len == 0 || !len.is_multiple_of(2) || pos + len != audio.len() {
                    return Err(INVALID);
                }
                return Ok(len as f64 / 32000.0);
            }
            _ => (),
        }
        pos += len + len % 2;
    }
    Err(INVALID)
}

fn execute(cmd: &mut Command, seconds: u64, cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        return Err("cancelled");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let start = Instant::now();
    loop {
        let cancelled = cancel.load(Ordering::Acquire);
        let timed_out = start.elapsed() > Duration::from_secs(seconds);
        if !cancelled && !timed_out {
            match child.try_wait() {
                Ok(Some(status)) => {
                    return if status.success() {
                        Ok(())
                    } else {
                        Err(FAILED)
                    }
                }
                Ok(None) => {
                    thread::sleep(Duration::from_millis(15));
                    continue;
                }
                Err(_) => (),
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        return Err(if cancelled { "cancelled" } else { FAILED });
    }
}

#[derive(Debug, Serialize, Clone, Copy)]
struct Span {
    start: f64,
    end: f64,
}

fn vad_spans(raw: &str, duration: f64) -> Vec<Span> {
    raw.lines()
        .filter_map(|line| {
            let (_, line) = line.split_once("Speech segment ")?;
            let (_, timing) = line.split_once(':')?;
            let (start, end) = timing.split_once(',')?;
            let read = |s: &str| {
                s.split_once('=')?
                    .1
                    .split_whitespace()
                    .next()?
                    .parse::<f64>()
                    .ok()
            };
            let start = read(start)? / 100.0;
            let end = (read(end)? / 100.0).min(duration);
            (start >= 0.0 && end > start).then_some(Span { start, end })
        })
        .collect()
}

#[derive(Deserialize)]
struct Output {
    transcription: Vec<Segment>,
}
#[derive(Deserialize)]
struct Segment {
    text: String,
    offsets: Offsets,
    #[serde(default)]
    tokens: Vec<Token>,
}
#[derive(Deserialize)]
struct Offsets {
    from: f64,
    to: f64,
}
#[derive(Deserialize)]
struct Token {
    text: String,
    offsets: Option<Offsets>,
    p: Option<f64>,
}
#[derive(Serialize)]
struct Word {
    text: String,
    word: String,
    start: f64,
    end: f64,
    probability: Option<f64>,
}

pub(crate) fn lexical(text: &str) -> &str {
    text.trim_matches(|c: char| ",.;:!?()\"'“”‘’".contains(c))
}
fn special(s: &str) -> bool {
    s.is_empty()
        || (s.starts_with('[') && s.ends_with(']'))
        || (s.starts_with("<|") && s.ends_with("|>"))
}

#[derive(Default)]
struct Pieces {
    text: String,
    start: f64,
    end: f64,
    sum: f64,
    count: u32,
}
impl Pieces {
    fn flush(&mut self, out: &mut Vec<Word>, duration: f64) {
        let text = self.text.trim();
        let word = lexical(text);
        if word.chars().any(char::is_alphanumeric) {
            let previous = out.last().map(|w| w.start).unwrap_or_default();
            let start = self.start.clamp(previous, duration);
            out.push(Word {
                text: text.into(),
                word: word.into(),
                start,
                end: self.end.clamp(start, duration),
                probability: (self.count > 0).then(|| self.sum / f64::from(self.count)),
            });
        }
        *self = Self::default();
    }
}

fn parse(raw: &str, duration: f64, vad: &[Span]) -> Result<Value> {
    let output: Output = serde_json::from_str(raw).map_err(|_| FAILED)?;
    let mut segments = Vec::new();
    let mut words = Vec::new();
    let mut parts = Vec::new();
    for segment in output.transcription {
        let text = segment.text.trim();
        let start = (segment.offsets.from / 1000.0).clamp(0.0, duration);
        let end = (segment.offsets.to / 1000.0).clamp(0.0, duration);
        if end > start && !special(text) {
            parts.push(text.to_owned());
            segments.push(json!({"start":start,"end":end,"text":text}));
        }
        let mut current = Pieces::default();
        for token in segment.tokens {
            let Some(offsets) = token.offsets else {
                continue;
            };
            let text = token.text.trim();
            if special(text) {
                continue;
            }
            let punctuation = !text.chars().any(char::is_alphanumeric);
            if punctuation && current.text.is_empty() {
                continue;
            }
            if !punctuation
                && (current.text.is_empty() || token.text.starts_with(char::is_whitespace))
            {
                current.flush(&mut words, duration);
                current.start = offsets.from / 1000.0;
            }
            current.text.push_str(&token.text);
            current.end = current.end.max(offsets.to / 1000.0);
            if !punctuation {
                if let Some(p) = token.p {
                    current.sum += p.clamp(0.0, 1.0);
                    current.count += 1;
                }
            }
        }
        current.flush(&mut words, duration);
    }
    let mut snapped = false;
    if let (Some(first), Some(last)) = (vad.first(), vad.last()) {
        let mut previous = 0.0;
        for w in &mut words {
            let original = (w.start, w.end);
            w.start = w.start.clamp(first.start, last.end);
            w.end = w.end.clamp(w.start, last.end);
            if !vad.iter().any(|s| w.end > s.start && w.start < s.end) {
                let anchor = vad
                    .iter()
                    .find(|s| s.start >= w.end)
                    .map_or(last.end, |s| s.start);
                w.start = anchor;
                w.end = anchor;
            }
            w.start = w.start.max(previous);
            w.end = w.end.max(w.start);
            previous = w.start;
            snapped |= original != (w.start, w.end);
        }
    }
    let alignment = match (words.is_empty(), segments.is_empty(), snapped) {
        (true, true, _) => "silent",
        (true, false, _) => "segment-fallback",
        (false, _, true) => "vad-snapped",
        _ => "original-time",
    };
    Ok(
        json!({"text":parts.join(" "),"segments":segments,"words":words,"vadSegments":vad,"alignment":alignment}),
    )
}

pub fn analyze(root: &Path, audio: &[u8], cancel: &AtomicBool) -> Result<Value> {
    let seconds = duration(audio)?;
    let dir = tempfile::Builder::new()
        .prefix("articulate-speech-")
        .tempdir()
        .map_err(|_| FAILED)?;
    let input = dir.path().join("recording.wav");
    let output = dir.path().join("transcript");
    let speech = root.join("speech");
    let models = root.join("models");
    let vad_file = dir.path().join("vad.txt");
    fs::write(&input, audio).map_err(|_| FAILED)?;
    execute(
        Command::new(speech.join("whisper-vad-speech-segments.exe"))
            .current_dir(&speech)
            .arg("-vm")
            .arg(models.join("ggml-silero-v6.2.0.bin"))
            .arg("-f")
            .arg(&input)
            .stdout(fs::File::create(&vad_file).map_err(|_| FAILED)?),
        30,
        cancel,
    )?;
    let vad = vad_spans(&fs::read_to_string(vad_file).map_err(|_| FAILED)?, seconds);
    if vad.is_empty() {
        return Ok(
            json!({"text":"","segments":[],"words":[],"vadSegments":[],"alignment":"silent"}),
        );
    }
    execute(
        Command::new(speech.join("whisper-cli.exe"))
            .current_dir(&speech)
            .arg("-m")
            .arg(models.join("ggml-base.en.bin"))
            .arg("-f")
            .arg(&input)
            .args(["--no-gpu", "--threads", "4", "-ojf", "-of"])
            .arg(&output)
            .stdout(Stdio::null()),
        120,
        cancel,
    )?;
    let result = fs::read_to_string(output.with_extension("json")).map_err(|_| FAILED)?;
    parse(&result, seconds, &vad)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_wav_and_rejects_malformed_output() {
        assert_eq!(duration(&[0; 44]), Err(INVALID));
        assert!(parse("{}", 1.0, &[]).is_err());
        assert!(parse("{", 1.0, &[]).is_err());
        let vad = vad_spans("Speech segment 0: start = 10.0, end = 40.0", 1.0);
        let result = parse(
            r#"{"transcription":[{"text":"Hello,","offsets":{"from":0,"to":700},"tokens":[
            {"text":" Hel","p":0.75,"offsets":{"from":0,"to":200}},
            {"text":"lo","p":0.25,"offsets":{"from":200,"to":300}},
            {"text":",","offsets":{"from":300,"to":600}}]}]}"#,
            1.0,
            &vad,
        )
        .unwrap();
        assert_eq!(
            result["words"][0],
            json!({"word":"Hello","text":"Hello,","start":0.1,"end":0.4,"probability":0.5})
        );
    }
}
