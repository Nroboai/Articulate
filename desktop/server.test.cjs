'use strict';

const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { createArticulateServer } = require('./server.cjs');

const server = createArticulateServer();
let origin;
let endpoint;
let headers;

before(async () => {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  endpoint = origin + '/api/analyze';
  headers = { Origin: origin, 'X-Articulate': '1', 'Content-Type': 'audio/wav' };
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('rejects a request for a foreign host', async () => {
  const status = await new Promise((resolve, reject) => {
    http.get(origin, { headers: { Host: 'external.invalid' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 403);
});

test('requires POST from the exact local origin with the app header', async () => {
  const rejection = await fetch(endpoint);
  assert.equal(rejection.status, 405);
  const policy = rejection.headers.get('Content-Security-Policy');
  assert.match(policy, /connect-src 'self'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal((await fetch(endpoint, { method: 'OPTIONS', headers: { Origin: 'https://external.invalid' } })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers, Origin: 'https://external.invalid' } })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'X-Articulate': '1' } })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { Origin: origin } })).status, 403);
});

test('rejects invalid, missing, and oversized audio', async () => {
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' })).status, 415);
  assert.equal((await fetch(endpoint, { method: 'POST', headers })).status, 400);
  assert.equal((await fetch(endpoint, { method: 'POST', headers, body: 'invalid WAV' })).status, 400);
  const status = await new Promise((resolve, reject) => {
    const request = http.request(endpoint, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': 12 * 1024 * 1024 + 1 },
    }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
    request.flushHeaders();
  });
  assert.equal(status, 413);
});

test('runs offline transcription with the bundled models and returns seconds', { timeout: 130_000 }, async () => {
  const body = await readFile(path.join(__dirname, '../checks/jfk.wav'));
  const response = await fetch(endpoint, { method: 'POST', headers, body });
  assert.equal(response.status, 200);
  const { text, segments } = await response.json();
  assert.match(text, /fellow americans/i);
  assert.match(text, /your country/i);
  assert.ok(segments.length > 0);
  // The final words are near the end of this 11-second sample. Check both
  // bounds to catch accidentally converting milliseconds to seconds twice.
  assert.ok(segments.at(-1).end > 9 && segments.at(-1).end <= 11.25);
  for (const { start, end, text: segment } of segments) {
    assert.ok(start >= 0 && end > start && end <= 11.25);
    assert.ok(segment.length > 0);
  }
});

test('returns no invented speech for a silent WAV', { timeout: 130_000 }, async () => {
  const body = await readFile(path.join(__dirname, '../checks/jfk.wav'));
  const data = body.indexOf('data');
  assert.ok(data >= 12);
  body.fill(0, data + 8, data + 8 + body.readUInt32LE(data + 4));
  const response = await fetch(endpoint, { method: 'POST', headers, body });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.text, '');
  assert.deepEqual(result.segments, []);
  assert.deepEqual(result.words, []);
  assert.equal(result.alignment, 'silent');
});


