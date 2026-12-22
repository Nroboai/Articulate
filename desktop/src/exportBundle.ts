import { z } from 'zod';
import type { Take } from './store';

export const BUNDLE_SCHEMA_VERSION = 1 as const;
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;
const MAX_TAKES_PER_BUNDLE = 500;

const spanSchema = z.object({
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
});

const segmentSchema = spanSchema.extend({
  text: z.string(),
});

const wordSchema = spanSchema.extend({
  word: z.string().min(1),
  text: z.string(),
  probability: z.number().finite().min(0).max(1).nullable(),
});

const bundleTakeSchema = z.object({
  id: z.string().min(1).max(128),
  created: z.number().int().nonnegative(),
  prompt: z.string().max(500),
  sample: z.boolean(),
  note: z.string().max(10_000),
  text: z.string().max(100_000),
  duration: z.number().finite().positive().max(3600),
  voicedSeconds: z.number().finite().min(0).max(3600),
  pitchHz: z.number().finite().positive().max(2000).nullable(),
  peaks: z.array(z.number().finite().min(0).max(1)).max(2048),
  pauses: z.array(spanSchema).max(5000),
  segments: z.array(segmentSchema).max(5000),
  words: z.array(wordSchema).max(20_000).optional(),
  mime: z.string().min(1).max(128),
  mediaBytes: z.number().int().positive().max(MAX_MEDIA_BYTES),
  mediaSha256: z.string().regex(/^[0-9a-f]{64}$/),
  mediaBase64: z.string().min(1),
}).refine((t) => t.voicedSeconds <= t.duration + 0.05, {
  message: 'voicedSeconds cannot exceed duration',
}).refine((t) => t.pauses.every((p) => p.end >= p.start && p.end <= t.duration + 0.1), {
  message: 'pause out of duration bounds',
}).refine((t) => t.segments.every((s) => s.end >= s.start && s.end <= t.duration + 0.5), {
  message: 'segment out of duration bounds',
});

export const bundleSchema = z.object({
  schemaVersion: z.literal(BUNDLE_SCHEMA_VERSION),
  exportedAt: z.number().int().nonnegative(),
  takes: z.array(bundleTakeSchema).max(MAX_TAKES_PER_BUNDLE),
});

export type ExportBundle = z.infer<typeof bundleSchema>;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function exportTakesToBundle(takes: Take[]): Promise<ExportBundle> {
  const entries = [];
  for (const take of takes) {
    const bytes = new Uint8Array(await take.blob.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) {
      throw new Error(`Take "${take.id}" media size is outside export bounds.`);
    }
    entries.push({
      id: take.id,
      created: Math.max(0, Math.round(take.created)),
      prompt: take.prompt,
      sample: Boolean(take.sample),
      note: take.note,
      text: take.text,
      duration: take.duration,
      voicedSeconds: Math.min(take.duration, Math.max(0, take.voicedSeconds)),
      pitchHz: take.pitchHz,
      peaks: take.peaks,
      pauses: take.pauses,
      segments: take.segments,
      words: take.words,
      mime: take.blob.type || 'audio/webm',
      mediaBytes: bytes.byteLength,
      mediaSha256: await sha256Hex(bytes),
      mediaBase64: bytesToBase64(bytes),
    });
  }
  return {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    exportedAt: Date.now(),
    takes: entries,
  };
}

export async function parseAndVerifyBundle(rawJson: string): Promise<Take[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    throw new Error('Export file is not valid JSON.');
  }
  const bundle = bundleSchema.parse(raw);
  const seenIds = new Set<string>();
  const verified: Take[] = [];

  for (const entry of bundle.takes) {
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate take ID in export bundle: ${entry.id}`);
    }
    seenIds.add(entry.id);
    const bytes = base64ToBytes(entry.mediaBase64);
    if (bytes.byteLength !== entry.mediaBytes) {
      throw new Error(`Media size mismatch for take ${entry.id}`);
    }
    const digest = await sha256Hex(bytes);
    if (digest !== entry.mediaSha256) {
      throw new Error(`Media checksum mismatch for take ${entry.id}`);
    }
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    verified.push({
      id: entry.id,
      created: entry.created,
      prompt: entry.prompt,
      sample: entry.sample,
      note: entry.note,
      text: entry.text,
      duration: entry.duration,
      voicedSeconds: entry.voicedSeconds,
      pitchHz: entry.pitchHz,
      peaks: entry.peaks,
      pauses: entry.pauses,
      segments: entry.segments,
      words: entry.words,
      blob: new Blob([copy], { type: entry.mime }),
    });
  }
  return verified.sort((a, b) => b.created - a.created);
}
