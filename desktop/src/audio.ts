import { analyzePitchContour } from './speechMetrics';

const WAV_SAMPLE_RATE = 16_000;
const WAVEFORM_BARS = 120;
const FRAME_SIZE = WAV_SAMPLE_RATE / 50;
const MIN_PAUSE_SECONDS = 0.25;

type Pause = { start: number; end: number };

export async function analyzeAudio(blob: Blob): Promise<{
  wav: Blob;
  duration: number;
  peaks: number[];
  pauses: Pause[];
  voicedSeconds: number;
  pitchHz: number | null;
  pitchIqrHz: number | null;
  pitchRangeSemitones: number | null;
}> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = resampleMono(decoded);
    const duration = samples.length / WAV_SAMPLE_RATE;
    const { pauses, voicedSeconds, pitchHz } = measureSpeech(samples);
    const pitchSummary = voicedSeconds > 0 ? analyzePitchContour(samples, WAV_SAMPLE_RATE) : null;
    return {
      wav: encodeWav(samples),
      duration,
      peaks: waveformPeaks(samples),
      pauses,
      voicedSeconds,
      pitchHz,
      pitchIqrHz: pitchSummary?.iqrHz ?? null,
      pitchRangeSemitones: pitchSummary?.rangeSemitones ?? null,
    };
  } finally {
    await context.close();
  }
}

function resampleMono(audio: AudioBuffer): Float32Array {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
    audio.getChannelData(index),
  );
  const step = audio.sampleRate / WAV_SAMPLE_RATE;
  const samples = new Float32Array(Math.round(audio.length / step));

  const monoAt = (index: number) => {
    let sum = 0;
    for (const channel of channels) sum += channel[index];
    return sum / channels.length;
  };

  for (let index = 0; index < samples.length; index++) {
    const start = index * step;
    const first = Math.floor(start);
    if (step <= 1) {
      const fraction = start - first;
      const left = monoAt(first);
      const right = monoAt(Math.min(first + 1, audio.length - 1));
      samples[index] = left + (right - left) * fraction;
      continue;
    }

    // Average source samples by their overlap with the output interval.
    const end = Math.min(start + step, audio.length);
    let sum = 0;
    for (let source = first; source < end; source++) {
      const weight = Math.min(source + 1, end) - Math.max(source, start);
      sum += monoAt(source) * weight;
    }
    samples[index] = sum / (end - start);
  }
  return samples;
}

function encodeWav(samples: Float32Array): Blob {
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const header = new DataView(bytes);
  const putTag = (offset: number, tag: string) => {
    for (let index = 0; index < tag.length; index++) {
      header.setUint8(offset + index, tag.charCodeAt(index));
    }
  };

  putTag(0, 'RIFF');
  header.setUint32(4, bytes.byteLength - 8, true);
  putTag(8, 'WAVE');
  putTag(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // Integer PCM
  header.setUint16(22, 1, true); // Mono
  header.setUint32(24, WAV_SAMPLE_RATE, true);
  header.setUint32(28, WAV_SAMPLE_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  putTag(36, 'data');
  header.setUint32(40, samples.length * 2, true);

  for (let index = 0; index < samples.length; index++) {
    const value = Math.min(1, Math.max(-1, samples[index]));
    header.setInt16(44 + index * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

function waveformPeaks(samples: Float32Array): number[] {
  const peaks = Array.from({ length: WAVEFORM_BARS }, (_, bar) => {
    const start = Math.floor(bar * samples.length / WAVEFORM_BARS);
    const end = Math.ceil((bar + 1) * samples.length / WAVEFORM_BARS);
    let peak = 0;
    for (let index = start; index < end; index++) {
      peak = Math.max(peak, Math.abs(samples[index]));
    }
    return peak;
  });
  const maximum = Math.max(...peaks);
  return maximum > 0 ? peaks.map((peak) => peak / maximum) : peaks;
}

function measureSpeech(samples: Float32Array) {
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += FRAME_SIZE) {
    const end = Math.min(start + FRAME_SIZE, samples.length);
    let sum = 0;
    let squared = 0;
    for (let index = start; index < end; index++) {
      const value = samples[index];
      sum += value;
      squared += value * value;
    }
    const count = end - start;
    levels.push(Math.sqrt(Math.max(0, squared / count - (sum / count) ** 2)));
  }

  const sorted = [...levels].sort((a, b) => a - b);
  const background = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const speech = sorted[Math.floor(sorted.length * 0.98)] ?? 0;
  const noiseGate = background * 1.7;
  // A steady voice can sit at the estimated floor. Require periodicity before lowering the gate.
  const nearSteady = background >= 0.002 && speech <= noiseGate;
  const steadyVoice = nearSteady && [0.25, 0.5, 0.75].filter((fraction) => {
    const start = Math.floor(Math.max(0, samples.length - 640) * fraction);
    return estimatePitch(samples, start) !== null;
  }).length >= 2;
  const threshold = Math.max(0.002, speech * 0.06, steadyVoice ? background * 0.65 : noiseGate);

  const pauses: Pause[] = [];
  const pitches: number[] = [];
  let pauseStart: number | null = null;
  let voicedSamples = 0;
  const addPause = (end: number) => {
    if (voicedSamples > 0 && pauseStart !== null && end - pauseStart >= MIN_PAUSE_SECONDS * WAV_SAMPLE_RATE) {
      pauses.push({ start: pauseStart / WAV_SAMPLE_RATE, end: end / WAV_SAMPLE_RATE });
    }
    pauseStart = null;
  };

  for (let frame = 0; frame < levels.length; frame++) {
    const start = frame * FRAME_SIZE;
    if (levels[frame] < threshold) {
      pauseStart ??= start;
      continue;
    }
    addPause(start);
    voicedSamples += Math.min(FRAME_SIZE, samples.length - start);
    if (frame % 8 === 0) {
      const pitch = estimatePitch(samples, start);
      if (pitch !== null) pitches.push(pitch);
    }
  }
  pitches.sort((a, b) => a - b);
  const center = Math.floor(pitches.length / 2);
  const pitchHz = pitches.length === 0
    ? null
    : (pitches[center] + pitches[Math.floor((pitches.length - 1) / 2)]) / 2;

  return { pauses, pitchHz, voicedSeconds: voicedSamples / WAV_SAMPLE_RATE };
}

function estimatePitch(samples: Float32Array, start: number): number | null {
  // Use cumulative mean normalized difference on an 8 kHz copy of the window.
  const rate = WAV_SAMPLE_RATE / 2;
  const minLag = Math.ceil(rate / 450);
  const maxLag = Math.floor(rate / 70);
  const count = Math.round(rate * 0.025);
  if (start + 2 * (count + maxLag) > samples.length) return null;

  const window = new Float32Array(count + maxLag);
  for (let index = 0; index < window.length; index++) {
    const offset = start + index * 2;
    window[index] = (samples[offset] + samples[offset + 1]) / 2;
  }
  const differences = new Float64Array(maxLag + 1);
  differences[0] = 1;
  let total = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let squared = 0;
    for (let index = 0; index < count; index++) {
      squared += (window[index] - window[index + lag]) ** 2;
    }
    total += squared;
    differences[lag] = total > 0 ? squared * lag / total : 1;
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (differences[lag] >= 0.16) continue;
    while (lag < maxLag && differences[lag + 1] < differences[lag]) lag++;
    if (lag === maxLag) return rate / lag;
    const before = differences[lag - 1];
    const center = differences[lag];
    const after = differences[lag + 1];
    const curvature = before - 2 * center + after;
    const offset = curvature > 0 ? (before - after) / (2 * curvature) : 0;
    return rate / (lag + offset);
  }
  return null;
}
