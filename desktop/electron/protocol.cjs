'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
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
  '.wav': 'audio/wav',
  '.task': 'application/octet-stream',
};

const CSP_HEADER = [
  "default-src 'self' app:",
  "connect-src 'self' app: articulate-media:",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "media-src 'self' app: articulate-media: blob: data:",
  "img-src 'self' app: blob: data:",
  "script-src 'self' app: 'wasm-unsafe-eval'",
  "style-src 'self' app: 'unsafe-inline'",
  "worker-src 'self' app: blob:",
].join('; ');

/**
 * Safely resolve a URL pathname strictly inside distRoot, rejecting traversal, dotfiles, and symlinks outside distRoot.
 */
function resolveStaticAsset(distRoot, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('\0')) return null;
  const parts = decoded.split('/').filter(Boolean);
  if (parts.some((segment) => segment.startsWith('.') || segment.includes(':'))) return null;

  const rootReal = fs.realpathSync(distRoot);
  const candidate = path.join(rootReal, parts.length === 0 ? 'index.html' : parts.join(path.sep));
  try {
    const resolved = fs.realpathSync(candidate);
    if (!resolved.startsWith(rootReal + path.sep)) return null;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
    return {
      filePath: resolved,
      size: stat.size,
      contentType: MIME_TYPES[path.extname(resolved).toLowerCase()] || 'application/octet-stream',
    };
  } catch {
    return null;
  }
}

/**
 * Parse a single HTTP byte range header ("bytes=start-end") for instant audio/video seeking.
 */
function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { invalid: true };

  let start;
  let end;
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Number(endStr) : totalSize - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= totalSize || end < start) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, totalSize - 1), invalid: false };
}

function isAllowedNetworkUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'app:' || parsed.protocol === 'articulate-media:' ||
      parsed.protocol === 'blob:' || parsed.protocol === 'data:' || parsed.protocol === 'devtools:';
  } catch {
    return false;
  }
}

module.exports = {
  CSP_HEADER,
  MIME_TYPES,
  resolveStaticAsset,
  parseByteRange,
  isAllowedNetworkUrl,
};
