'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  groupTokensToWords,
  parseVadSegments,
  parseWhisperJson,
  snapWordsToVad,
  transcribeAudio,
} = require('./speechPipeline.cjs');
const { parseByteRange, resolveStaticAsset, isAllowedNetworkUrl } = require('./electron/protocol.cjs');

test('parseWhisperJson rejects malformed JSON and missing transcription array', () => {
  assert.throws(() => parseWhisperJson('{not json', 10), (err) => err.status === 502 && /malformed JSON/i.test(err.message));
  assert.throws(() => parseWhisperJson('{"ok":true}', 10), (err) => err.status === 502 && /missing transcription/i.test(err.message));
  assert.throws(() => parseWhisperJson('null', 10), (err) => err.status === 502);
});

test('groupTokensToWords merges BPE subwords, attaches punctuation, and skips special tokens', () => {
  const words = groupTokensToWords([
    {
      tokens: [
        { text: '[_BEG_]', offsets: { from: 0, to: 0 }, p: 0.9 },
        { text: ' Amer', offsets: { from: 100, to: 300 }, p: 0.8 },
        { text: 'icans', offsets: { from: 300, to: 600 }, p: 1.0 },
        { text: ',', offsets: { from: 600, to: 620 }, p: 0.95 },
        { text: ' ask', offsets: { from: 700, to: 900 }, p: 0.9 },
        { text: '[_TT_100]', offsets: { from: 900, to: 900 }, p: 0.5 },
      ],
    },
  ], 10);
  assert.equal(words.length, 2);
  assert.equal(words[0].word, 'Americans');
  assert.equal(words[0].start, 0.1);
  assert.equal(words[0].end, 0.62);
  assert.equal(words[1].word, 'ask');
  assert.equal(words[1].start, 0.7);
});

test('snapWordsToVad fixes words smeared into leading and internal silences', () => {
  const words = [
    { word: 'And', text: 'And', start: 0.0, end: 0.5, probability: 0.9 },
    { word: 'fellow', text: 'fellow', start: 1.9, end: 2.4, probability: 0.9 },
    { word: 'your', text: 'your', start: 6.9, end: 7.5, probability: 0.9 },
    { word: 'country', text: 'country', start: 9.4, end: 10.0, probability: 0.9 },
  ];
  const vad = [
    { start: 1.8, end: 3.7 },
    { start: 9.3, end: 11.7 },
  ];
  const { words: out, snapped } = snapWordsToVad(words, vad);
  assert.equal(snapped, true);
  assert.equal(out[0].start, 1.8);
  assert.equal(out[1].start, 1.9);
  assert.equal(out[2].start, 9.3);
  assert.equal(out[3].start, 9.4);
});

test('parseVadSegments converts centiseconds to seconds cleanly', () => {
  const out = 'Speech segment 0: start = 32.00, end = 227.00\nSpeech segment 1: start = 327.00, end = 441.00\n';
  assert.deepEqual(parseVadSegments(out), [
    { start: 0.32, end: 2.27 },
    { start: 3.27, end: 4.41 },
  ]);
});

test('transcribeAudio handles malformed runner JSON output cleanly', async () => {
  const jfk = fs.readFileSync(path.resolve(__dirname, '../checks/jfk.wav'));
  await assert.rejects(
    () => transcribeAudio(jfk, {
      useVadGate: false,
      runner: async (_exe, args) => {
        const outIdx = args.indexOf('-of');
        fs.writeFileSync(args[outIdx + 1] + '.json', '{corrupt');
      },
    }),
    (err) => err.status === 502 && /malformed JSON/i.test(err.message),
  );
});

test('Electron protocol helpers block traversal and parse byte ranges accurately', () => {
  const distRoot = path.join(__dirname, 'dist');
  assert.equal(resolveStaticAsset(distRoot, '/../package.json'), null);
  assert.equal(resolveStaticAsset(distRoot, '/%2e%2e/server.cjs'), null);
  assert.equal(resolveStaticAsset(distRoot, '/.env'), null);
  assert.ok(resolveStaticAsset(distRoot, '/')?.filePath.endsWith('index.html'));

  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99, invalid: false });
  assert.deepEqual(parseByteRange('bytes=500-', 1000), { start: 500, end: 999, invalid: false });
  assert.deepEqual(parseByteRange('bytes=-100', 1000), { start: 900, end: 999, invalid: false });
  assert.equal(parseByteRange('bytes=2000-3000', 1000).invalid, true);

  assert.equal(isAllowedNetworkUrl('app://articulate/index.html'), true);
  assert.equal(isAllowedNetworkUrl('articulate-media://abc-123'), true);
  assert.equal(isAllowedNetworkUrl('https://odml.pa.googleapis.com/v1/log'), false);
});
