'use strict';

const { execFile } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

const DEFAULT_SPEECH_DIR = path.join(__dirname, '../speech');
const DEFAULT_MODELS_DIR = path.join(__dirname, '../models');

function parseVadSegments(stdout) {
  const segments = [];
  const pattern = /Speech segment\s+\d+:\s*start\s*=\s*([0-9.]+),\s*end\s*=\s*([0-9.]+)/gi;
  let match;
  while ((match = pattern.exec(stdout)) !== null) {
    // whisper-vad-speech-segments prints centiseconds (10ms units).
    const start = Number(match[1]) / 100;
    const end = Number(match[2]) / 100;
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && start >= 0) {
      segments.push({ start, end });
    }
  }
  return segments;
}

function getWavDurationSeconds(audio) {
  if (!Buffer.isBuffer(audio) || audio.length < 44) return 0;
  let byteRate = 0;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= audio.length;) {
    const tag = audio.toString('ascii', offset, offset + 4);
    const length = audio.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (data + length > audio.length) break;
    if (tag === 'fmt ' && length >= 16) byteRate = audio.readUInt32LE(data + 8);
    if (tag === 'data') {
      dataLength = length;
      break;
    }
    offset = data + length + (length % 2);
  }
  return byteRate > 0 && dataLength > 0 ? dataLength / byteRate : 0;
}

function isSpecialToken(text) {
  const trimmed = text.trim();
  return !trimmed || /^\[.*\]$/.test(trimmed) || /^<\|.*\|>$/.test(trimmed);
}

/**
 * Group whisper.cpp BPE tokens into lexical words with original-time offsets.
 * Tokens starting with a space begin a new word; continuation pieces attach to the previous word.
 */
function groupTokensToWords(rawSegments, durationSec) {
  const words = [];
  const clamp = (value) => {
    if (!Number.isFinite(value)) return 0;
    const clamped = Math.max(0, value);
    return durationSec > 0 ? Math.min(durationSec, clamped) : clamped;
  };

  for (const seg of rawSegments) {
    if (!seg || !Array.isArray(seg.tokens)) continue;
    let current = null;
    const flush = () => {
      if (!current) return;
      const cleaned = current.raw.trim().replace(/^[,.;:!?()"'“”‘’]+|[,.;:!?()"'“”‘’]+$/g, '');
      if (cleaned.length > 0 && /[\p{L}\p{N}]/u.test(cleaned)) {
        const start = clamp(current.start);
        const end = Math.max(start, clamp(current.end));
        words.push({
          word: cleaned,
          text: current.raw.trim(),
          start,
          end,
          probability: current.probCount > 0 ? current.probSum / current.probCount : null,
        });
      }
      current = null;
    };

    for (const token of seg.tokens) {
      if (!token || typeof token.text !== 'string' || !token.offsets) continue;
      if (isSpecialToken(token.text)) continue;
      const tStart = Number(token.offsets.from) / 1000;
      const tEnd = Number(token.offsets.to) / 1000;
      if (!Number.isFinite(tStart) || !Number.isFinite(tEnd)) continue;
      const prob = typeof token.p === 'number' && Number.isFinite(token.p) ? Math.min(1, Math.max(0, token.p)) : null;

      // Pure punctuation attaches to the active word instead of creating a phantom word.
      const trimmed = token.text.trim();
      const isPunct = trimmed.length > 0 && !/[\p{L}\p{N}]/u.test(trimmed);
      if (isPunct) {
        if (current) {
          current.raw += token.text;
          current.end = Math.max(current.end, tEnd);
        }
        continue;
      }

      const startsWord = !current || /^\s/.test(token.text);
      if (startsWord) {
        flush();
        current = {
          raw: token.text,
          start: tStart,
          end: Math.max(tStart, tEnd),
          probSum: prob ?? 0,
          probCount: prob !== null ? 1 : 0,
        };
      } else {
        current.raw += token.text;
        current.end = Math.max(current.end, tEnd);
        if (prob !== null) {
          current.probSum += prob;
          current.probCount += 1;
        }
      }
    }
    flush();
  }

  // Enforce monotonic ordering so interactive highlight never jumps backwards.
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].start) words[i].start = words[i - 1].start;
    if (words[i].end < words[i].start) words[i].end = words[i].start;
  }
  return words;
}

function parseWhisperJson(rawText, durationSec) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw Object.assign(new Error('Speech engine returned malformed JSON output.'), { status: 502 });
  }
  if (!parsed || !Array.isArray(parsed.transcription)) {
    throw Object.assign(new Error('Speech engine output is missing transcription segments.'), { status: 502 });
  }

  const segments = [];
  for (const item of parsed.transcription) {
    if (!item || typeof item.text !== 'string' || !item.offsets) continue;
    const from = Number(item.offsets.from);
    const to = Number(item.offsets.to);
    const text = item.text.trim();
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || !text || isSpecialToken(text)) continue;
    segments.push({ start: Math.max(0, from / 1000), end: Math.max(0, to / 1000), text });
  }

  const words = groupTokensToWords(parsed.transcription, durationSec);
  const alignment = words.length > 0 ? 'original-time' : segments.length > 0 ? 'segment-fallback' : 'silent';
  return {
    text: segments.map((s) => s.text).join(' '),
    segments,
    words,
    alignment,
  };
}

async function detectVadSegments(inputPath, { speechDir, modelsDir, signal }) {
  const vadExe = path.join(speechDir, 'whisper-vad-speech-segments.exe');
  const vadModel = path.join(modelsDir, 'ggml-silero-v6.2.0.bin');
  const { stdout } = await run(vadExe, ['-vm', vadModel, '-f', inputPath], {
    cwd: speechDir,
    windowsHide: true,
    timeout: 30_000,
    signal,
  });
  return parseVadSegments(stdout);
}

/**
 * Two-stage offline transcription:
 * 1) Silero VAD gate detects speech regions in original audio time (~25ms).
 * 2) whisper-cli.exe runs WITHOUT --vad using -ojf so lexical token offsets stay in original audio time.
 */
function snapWordsToVad(words, vadSegments) {
  if (!words.length || !vadSegments.length) return { words, snapped: false };
  let snapped = false;
  const firstStart = vadSegments[0].start;
  const lastEnd = vadSegments[vadSegments.length - 1].end;
  const out = words.map((w) => ({ ...w }));

  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    // Push words smeared into leading silence onto the first detected speech onset.
    if (w.end <= firstStart) {
      w.start = firstStart;
      w.end = firstStart;
      snapped = true;
      continue;
    }
    if (w.start < firstStart) {
      w.start = firstStart;
      snapped = true;
    }
    // Clamp words smeared past the final speech offset.
    if (w.start >= lastEnd) {
      w.start = lastEnd;
      w.end = lastEnd;
      snapped = true;
      continue;
    }
    if (w.end > lastEnd) {
      w.end = lastEnd;
      snapped = true;
    }
    // If a word sits completely inside an internal silence gap, anchor it to the next speech onset.
    const inSpeech = vadSegments.some((v) => w.end > v.start && w.start < v.end);
    if (!inSpeech) {
      const next = vadSegments.find((v) => v.start >= w.end);
      const prev = [...vadSegments].reverse().find((v) => v.end <= w.start);
      const anchor = next ? next.start : prev ? prev.end : w.start;
      w.start = anchor;
      w.end = anchor;
      snapped = true;
    }
  }
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].start) out[i].start = out[i - 1].start;
    if (out[i].end < out[i].start) out[i].end = out[i].start;
  }
  return { words: out, snapped };
}

async function transcribeAudio(audio, options = {}) {
  const {
    signal,
    speechDir = DEFAULT_SPEECH_DIR,
    modelsDir = DEFAULT_MODELS_DIR,
    useVadGate = true,
    runner = run,
  } = options;
  const startedAt = Date.now();
  const durationSec = getWavDurationSeconds(audio);
  const directory = await mkdtemp(path.join(tmpdir(), 'articulate-'));

  try {
    const input = path.join(directory, 'recording.wav');
    const output = path.join(directory, 'transcript');
    await writeFile(input, audio);

    let vadSegments = [];
    let vadMs = 0;
    if (useVadGate) {
      const vadStart = Date.now();
      vadSegments = await detectVadSegments(input, { speechDir, modelsDir, signal });
      vadMs = Date.now() - vadStart;
      if (vadSegments.length === 0) {
        return {
          text: '',
          segments: [],
          words: [],
          vadSegments: [],
          alignment: 'silent',
          timing: { vadMs, asrMs: 0, totalMs: Date.now() - startedAt },
        };
      }
    }

    const asrStart = Date.now();
    await runner(
      path.join(speechDir, 'whisper-cli.exe'),
      [
        '-m', path.join(modelsDir, 'ggml-base.en.bin'),
        '-f', input,
        '--no-gpu',
        '--threads', '4',
        '-ojf',
        '-of', output,
      ],
      { cwd: speechDir, windowsHide: true, timeout: 120_000, signal },
    );
    const asrMs = Date.now() - asrStart;
    const rawJson = await readFile(output + '.json', 'utf8');
    const parsed = parseWhisperJson(rawJson, durationSec);
    const aligned = vadSegments.length > 0 ? snapWordsToVad(parsed.words, vadSegments) : { words: parsed.words, snapped: false };
    const alignment = aligned.words.length === 0
      ? (parsed.segments.length > 0 ? 'segment-fallback' : 'silent')
      : aligned.snapped ? 'vad-snapped' : 'original-time';
    return {
      ...parsed,
      words: aligned.words,
      alignment,
      vadSegments,
      timing: { vadMs, asrMs, totalMs: Date.now() - startedAt },
    };
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = {
  transcribeAudio,
  parseVadSegments,
  parseWhisperJson,
  groupTokensToWords,
  snapWordsToVad,
  getWavDurationSeconds,
};
