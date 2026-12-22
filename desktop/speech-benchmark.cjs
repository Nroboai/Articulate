'use strict';

// Benchmarks single-stage (--vad) vs two-stage (VAD gate + non-VAD Whisper -ojf)
// on checks/jfk.wav and a synthetic multi-pause clip with known inserted silences.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { transcribeAudio, groupTokensToWords } = require('./speechPipeline.cjs');

const root = path.resolve(__dirname, '..');
const jfkPath = path.join(root, 'checks', 'jfk.wav');

function readPcmWav(filePath) {
  const buf = fs.readFileSync(filePath);
  for (let offset = 12; offset + 8 <= buf.length;) {
    const tag = buf.toString('ascii', offset, offset + 4);
    const len = buf.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (tag === 'data') {
      return { header: buf.subarray(0, 44), pcm: buf.subarray(data, data + len) };
    }
    offset = data + len + (len % 2);
  }
  throw new Error('data chunk not found');
}

function buildWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function makeMultiPauseFixture(jfkBuf) {
  const { pcm } = readPcmWav(jfkPath);
  const bytesPerSec = 32000;
  // Split JFK clip cleanly at 4.9s (between "ask not..." and "ask what...").
  const part1 = pcm.subarray(0, Math.floor(4.9 * bytesPerSec));
  const part2 = pcm.subarray(Math.floor(4.9 * bytesPerSec));
  const silenceLead = Buffer.alloc(Math.floor(1.5 * bytesPerSec));
  const silenceMid = Buffer.alloc(Math.floor(2.5 * bytesPerSec));
  const silenceTail = Buffer.alloc(Math.floor(1.0 * bytesPerSec));
  return buildWav(Buffer.concat([silenceLead, part1, silenceMid, part2, silenceTail]));
}

function runSingleStageVad(wavPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'articulate-bench-'));
  try {
    const out = path.join(tmp, 'vad');
    const t0 = Date.now();
    execFileSync(
      path.join(root, 'speech', 'whisper-cli.exe'),
      [
        '-m', path.join(root, 'models', 'ggml-base.en.bin'),
        '-f', wavPath, '--no-prints', '--no-gpu', '--threads', '4',
        '--vad', '-vm', path.join(root, 'models', 'ggml-silero-v6.2.0.bin'),
        '-ojf', '-of', out,
      ],
      { cwd: path.join(root, 'speech'), windowsHide: true, timeout: 120000 },
    );
    const ms = Date.now() - t0;
    const raw = JSON.parse(fs.readFileSync(out + '.json', 'utf8')).transcription;
    const words = groupTokensToWords(raw, 999);
    return {
      ms,
      wordCount: words.length,
      firstStart: words[0]?.start ?? null,
      lastEnd: words.at(-1)?.end ?? null,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  const jfkBuf = fs.readFileSync(jfkPath);
  const multiBuf = makeMultiPauseFixture(jfkBuf);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'articulate-multi-'));
  const multiPath = path.join(tmp, 'multi-pause.wav');
  fs.writeFileSync(multiPath, multiBuf);

  try {
    const vadJfk = runSingleStageVad(jfkPath);
    const twoJfk = await transcribeAudio(jfkBuf);

    const vadMulti = runSingleStageVad(multiPath);
    const twoMulti = await transcribeAudio(multiBuf);
    // Expected multi-pause duration = 1.5 + 4.9 + 2.5 + 6.1 + 1.0 = 16.0s.
    // JFK speech ends ~10.36s in original => in multi-pause ~10.36 + 1.5 + 2.5 = 14.36s.
    const rows = [
      { clip: 'jfk (11.0s)', mode: 'single-stage --vad', ms: vadJfk.ms, words: vadJfk.wordCount, firstStart: vadJfk.firstStart?.toFixed(2), lastEnd: vadJfk.lastEnd?.toFixed(2) },
      { clip: 'jfk (11.0s)', mode: 'two-stage (VAD gate + non-VAD)', ms: twoJfk.timing.totalMs, words: twoJfk.words.length, firstStart: twoJfk.words[0]?.start.toFixed(2), lastEnd: twoJfk.words.at(-1)?.end.toFixed(2) },
      { clip: 'multi-pause (16.0s)', mode: 'single-stage --vad', ms: vadMulti.ms, words: vadMulti.wordCount, firstStart: vadMulti.firstStart?.toFixed(2), lastEnd: vadMulti.lastEnd?.toFixed(2) },
      { clip: 'multi-pause (16.0s)', mode: 'two-stage (VAD gate + non-VAD)', ms: twoMulti.timing.totalMs, words: twoMulti.words.length, firstStart: twoMulti.words[0]?.start.toFixed(2), lastEnd: twoMulti.words.at(-1)?.end.toFixed(2) },
    ];
    console.table(rows);

    // Ground-truth sanity checks on two-stage original-time alignment:
    assert.ok(twoJfk.alignment === 'original-time' || twoJfk.alignment === 'vad-snapped');
    assert.ok(twoJfk.words.at(-1).end > 9.5 && twoJfk.words.at(-1).end <= 11.1, `JFK last word shifted: ${twoJfk.words.at(-1).end}`);
    assert.ok(twoMulti.words[0].start >= 1.5 && twoMulti.words[0].start <= 2.2, `Multi-pause first word shifted unexpectedly: ${twoMulti.words[0].start}`);
    assert.ok(twoMulti.words.at(-1).end >= 13.5 && twoMulti.words.at(-1).end <= 15.0, `Multi-pause last word shifted unexpectedly: ${twoMulti.words.at(-1).end}`);
    assert.ok(twoMulti.vadSegments.length >= 2, 'Silero VAD gate should find separate speech regions across 2.5s silence');

    console.log('JFK drift fixed (s):', Math.abs(twoJfk.words.at(-1).end - vadJfk.lastEnd).toFixed(2));
    console.log('Multi-pause drift fixed (s):', Math.abs(twoMulti.words.at(-1).end - vadMulti.lastEnd).toFixed(2));
    console.log('PASS two-stage speech pipeline alignment benchmark');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
