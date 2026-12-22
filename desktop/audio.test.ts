import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeAudio } from './src/audio';

function mockAudioContext(sampleRate: number, ...channels: Float32Array[]) {
  const close = vi.fn().mockResolvedValue(undefined);
  const decodeAudioData = vi.fn().mockResolvedValue({
    sampleRate,
    length: channels[0].length,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index],
  });
  vi.stubGlobal('AudioContext', class { close = close; decodeAudioData = decodeAudioData; });
  return { close, decodeAudioData };
}

afterEach(() => vi.unstubAllGlobals());

describe('analyzeAudio', () => {
  it('measures periodic speech and internal pauses after converting stereo PCM to mono', async () => {
    const rate = 48_000;
    const left = new Float32Array(rate * 3);
    const right = new Float32Array(left.length);
    for (let index = 0; index < left.length; index++) {
      const time = index / rate;
      const active = (time >= 0.3 && time < 1.1) || (time >= 1.6 && time < 2.7);
      const tone = active ? Math.sin(2 * Math.PI * 220 * time) : 0;
      left[index] = tone * 0.3;
      right[index] = tone * 0.5;
    }
    const { close } = mockAudioContext(rate, left, right);

    const result = await analyzeAudio(new Blob(['mock recording']));
    expect(result.duration).toBe(3);
    expect(result.voicedSeconds).toBeCloseTo(1.9);
    expect(result.pauses).toEqual([{ start: 1.1, end: 1.6 }]);
    expect(result.pitchHz).toBeCloseTo(220, 0);
    expect(result.peaks).toHaveLength(120);
    expect(Math.max(...result.peaks)).toBe(1);
    expect(result.peaks[0]).toBe(0);
    expect(result.wav.type).toBe('audio/wav');

    const bytes = await result.wav.arrayBuffer();
    const header = new DataView(bytes);
    expect(new TextDecoder().decode(bytes.slice(0, 12))).toMatch(/^RIFF....WAVE$/s);
    expect(header.getUint32(4, true)).toBe(bytes.byteLength - 8);
    expect(header.getUint16(20, true)).toBe(1);
    expect(header.getUint16(22, true)).toBe(1);
    expect(header.getUint32(24, true)).toBe(16_000);
    expect(header.getUint16(34, true)).toBe(16);
    expect(header.getUint32(40, true)).toBe(16_000 * 3 * 2);
    expect(header.getInt16(44 + 2 * 4818, true) / 32767).toBeCloseTo(0.4, 2);
    expect(close).toHaveBeenCalledOnce();
  });

  it('returns zero activity and waveform for silent input', async () => {
    mockAudioContext(8_000, new Float32Array(800));

    const result = await analyzeAudio(new Blob());
    expect(result.duration).toBe(0.1);
    expect(result.voicedSeconds).toBe(0);
    expect(result.pitchHz).toBeNull();
    expect(result.pauses).toEqual([]);
    expect(result.peaks).toEqual(Array(120).fill(0));
  });

  it.each([false, true])('gates steady broadband noise with sparse speech present=%s', async (withTone) => {
    const rate = 16_000;
    let seed = 42;
    const samples = Float32Array.from({ length: rate * 4 }, (_, index) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = 0.025 * (seed / 2 ** 32 - 0.5);
      const time = index / rate;
      const tone = withTone && time >= 1.6 && time < 1.9
        ? Math.sin(2 * Math.PI * 220 * time) * 0.2
        : 0;
      return noise + tone;
    });
    mockAudioContext(rate, samples);

    const result = await analyzeAudio(new Blob());
    expect(result.voicedSeconds).toBeCloseTo(withTone ? 0.3 : 0);
    expect(result.pauses).toEqual([]);
    if (withTone) expect(result.pitchHz).toBeCloseTo(220, 0);
    else expect(result.pitchHz).toBeNull();
  });

  it('measures a continuous tone with no quiet portion to set the gate', async () => {
    const rate = 16_000;
    const samples = Float32Array.from({ length: rate }, (_, index) =>
      Math.sin(2 * Math.PI * 180 * index / rate) * 0.15,
    );
    mockAudioContext(rate, samples);

    const result = await analyzeAudio(new Blob());
    expect(result.voicedSeconds).toBe(1);
    expect(result.pitchHz).toBeCloseTo(180, 0);
    expect(result.pauses).toEqual([]);
  });

  it('closes the decoding context even when the recording cannot be decoded', async () => {
    const { close, decodeAudioData } = mockAudioContext(16_000, new Float32Array(0));
    decodeAudioData.mockRejectedValueOnce(new Error('Invalid recording'));

    await expect(analyzeAudio(new Blob())).rejects.toThrow('Invalid recording');
    expect(close).toHaveBeenCalledOnce();
  });
});
