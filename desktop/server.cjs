'use strict';

const { createServer } = require('node:http');
const { execFile } = require('node:child_process');
const { readFile, realpath } = require('node:fs/promises');
const path = require('node:path');
const { transcribeAudio } = require('./speechPipeline.cjs');

const loopback = '127.0.0.1';
const maxBytes = 12 * 1024 * 1024;
const dist = path.join(__dirname, 'dist');
const speech = path.join(__dirname, '../speech');
const models = path.join(__dirname, '../models');
const mimeTypes = {
  '.wav': 'audio/wav',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readWav(request) {
  if (Number(request.headers['content-length']) > maxBytes) {
    throw statusError(413, 'Audio exceeds the 12 MB limit.');
  }
  if (!/^audio\/(?:wav|wave|x-wav)(?:\s*;.*)?$/i.test(request.headers['content-type'] || '')) {
    throw statusError(415, 'Send audio as a WAV file.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw statusError(413, 'Audio exceeds the 12 MB limit.');
    chunks.push(chunk);
  }

  const audio = Buffer.concat(chunks, size);
  if (size < 44 || audio.toString('ascii', 0, 4) !== 'RIFF' ||
      audio.toString('ascii', 8, 12) !== 'WAVE' || audio.readUInt32LE(4) !== size - 8) {
    throw statusError(400, 'The recording is not a valid WAV file.');
  }

  let formatFound = false;
  for (let offset = 12; offset + 8 <= size;) {
    const name = audio.toString('ascii', offset, offset + 4);
    const length = audio.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (data + length > size) break;
    if (name === 'fmt ') {
      if (length < 16 || audio.readUInt16LE(data) !== 1 ||
          audio.readUInt16LE(data + 2) !== 1 || audio.readUInt32LE(data + 4) !== 16000 ||
          audio.readUInt32LE(data + 8) !== 32000 || audio.readUInt16LE(data + 12) !== 2 ||
          audio.readUInt16LE(data + 14) !== 16) break;
      formatFound = true;
    }
    if (name === 'data' && formatFound && length > 0 && length % 2 === 0) return audio;
    offset = data + length + (length % 2);
  }
  throw statusError(400, 'Use 16 kHz mono, 16-bit PCM WAV audio.');
}

async function transcribe(audio, signal) {
  return transcribeAudio(audio, { signal, speechDir: speech, modelsDir: models });
}

async function serveStatic(request, response, pathname) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.setHeader('Allow', 'GET, HEAD');
    throw statusError(405, 'Method not allowed.');
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw statusError(400, 'Invalid path.');
  }
  if (decoded.includes('\\') || decoded.includes('\0') ||
      decoded.split('/').some((component) => component.startsWith('.') || component.includes(':'))) {
    throw statusError(404, 'File not found.');
  }

  try {
    const root = await realpath(dist);
    const file = await realpath(path.join(root, decoded === '/' ? 'index.html' : decoded.slice(1)));
    if (!file.startsWith(root + path.sep)) throw statusError(404, 'File not found.');
    const data = await readFile(file);
    response.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream',
      'Content-Length': data.length,
    });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) {
      throw statusError(404, 'File not found.');
    }
    throw error;
  }
}

function createArticulateServer() {
  let inferenceActive = false;
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, connectionsCheckingInterval: 1000 },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "connect-src 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "media-src 'self' blob: data:",
        "img-src 'self' blob: data:",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "worker-src 'self' blob:",
      ].join('; '));
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

      try {
        const host = loopback + ':' + server.address().port;
        const origin = 'http://' + host;
        if (request.headers.host !== host) throw statusError(403, 'Use the local Articulate address.');
        if (request.headers.origin !== undefined && request.headers.origin !== origin) {
          throw statusError(403, 'Origin is not allowed.');
        }
        if (!request.url.startsWith('/') || request.url.startsWith('//')) {
          throw statusError(400, 'Invalid request path.');
        }
        const url = new URL(request.url, origin);
        if (url.origin !== origin) throw statusError(400, 'Invalid request path.');

        if (url.pathname !== '/api/analyze') {
          await serveStatic(request, response, url.pathname);
          return;
        }
        if (request.method !== 'POST') {
          response.setHeader('Allow', 'POST');
          throw statusError(405, 'Method not allowed.');
        }
        if (request.headers.origin !== origin || request.headers['x-articulate'] !== '1') {
          throw statusError(403, 'Open Articulate locally to analyze recordings.');
        }
        if (inferenceActive) throw statusError(429, 'A recording is already being analyzed.');
        inferenceActive = true;

        const controller = new AbortController();
        response.once('close', () => controller.abort());
        try {
          const audio = await readWav(request);
          sendJson(response, 200, await transcribe(audio, controller.signal));
        } finally {
          inferenceActive = false;
        }
      } catch (error) {
        if (response.destroyed) return;
        if (!request.complete) response.setHeader('Connection', 'close');
        sendJson(response, error.status || 500, {
          error: error.status ? error.message : 'Local analysis failed. Check that the speech tools and models are installed.',
        });
      }
    });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 4317);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('PORT must be an integer from 0 to 65535.');
    process.exitCode = 1;
  } else {
    const server = createArticulateServer();
    server.once('error', (error) => {
      console.error('Articulate could not start:', error.message);
      process.exitCode = 1;
    });
    server.listen(port, loopback, () => {
      const url = 'http://' + loopback + ':' + server.address().port;
      console.log('Articulate is ready at ' + url);
      if (process.argv.includes('--open')) {
        const launcher = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
        execFile(launcher, ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (error) => {
          if (error) console.error('Open Articulate in your browser at ' + url);
        });
      }
    });
  }
}

module.exports = { createArticulateServer };

