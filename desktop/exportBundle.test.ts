import { describe, expect, it } from 'vitest';
import { exportTakesToBundle, parseAndVerifyBundle } from './src/exportBundle';
import type { Take } from './src/store';

function makeTake(overrides: Partial<Take> = {}): Take {
  return {
    id: 'take-1',
    created: 1700000000000,
    prompt: 'Explain recursion.',
    sample: false,
    note: 'Trim the opening.',
    text: 'Hello world',
    duration: 2.5,
    voicedSeconds: 1.2,
    pitchHz: 185,
    peaks: [0, 0.5, 1],
    pauses: [{ start: 1.0, end: 1.4 }],
    segments: [{ start: 0.1, end: 2.0, text: 'Hello world' }],
    words: [{ word: 'Hello', text: 'Hello', start: 0.1, end: 0.5, probability: 0.9 }],
    blob: new Blob([new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])], { type: 'audio/wav' }),
    ...overrides,
  };
}

describe('exportBundle', () => {
  it('round-trips a take with SHA-256 verification and words preserved', async () => {
    const take = makeTake();
    const bundle = await exportTakesToBundle([take]);
    const restored = await parseAndVerifyBundle(JSON.stringify(bundle));
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(take.id);
    expect(restored[0].note).toBe(take.note);
    expect(restored[0].words).toEqual(take.words);
    expect(new Uint8Array(await restored[0].blob.arrayBuffer())).toEqual(new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]));
  });

  it('rejects tampered media checksums and invalid schema versions', async () => {
    const bundle = await exportTakesToBundle([makeTake()]);
    const tampered = { ...bundle, takes: [{ ...bundle.takes[0], mediaSha256: '0'.repeat(64) }] };
    await expect(parseAndVerifyBundle(JSON.stringify(tampered))).rejects.toThrow(/checksum/i);

    const wrongVersion = { ...bundle, schemaVersion: 99 };
    await expect(parseAndVerifyBundle(JSON.stringify(wrongVersion))).rejects.toThrow();
  });

  it('rejects duplicate take IDs and out-of-bounds pauses', async () => {
    const take = makeTake();
    const bundle = await exportTakesToBundle([take, take]);
    await expect(parseAndVerifyBundle(JSON.stringify(bundle))).rejects.toThrow(/Duplicate/i);

    const badPause = await exportTakesToBundle([makeTake({ pauses: [{ start: 0, end: 99 }] })]);
    await expect(parseAndVerifyBundle(JSON.stringify(badPause))).rejects.toThrow();
  });
});
