import { PitchDetector } from 'pitchy';

export type TimedWord = {
  word: string;
  text: string;
  start: number;
  end: number;
  probability: number | null;
};

export type TimedSegment = {
  start: number;
  end: number;
  text: string;
};

export type PauseSpan = {
  start: number;
  end: number;
};

export type ClassifiedPause = PauseSpan & {
  duration: number;
  kind: 'leading' | 'trailing' | 'micro' | 'medium' | 'long';
};

export type FillerHit = {
  phrase: string;
  kind: 'filled-pause' | 'discourse-marker';
  start: number;
  end: number;
  wordIndex: number;
};

export type RepeatHit = {
  phrase: string;
  kind: 'word' | 'bigram';
  start: number;
  end: number;
  wordIndex: number;
};

export type RollingWpmPoint = {
  time: number;
  wpm: number;
  words: number;
};

export type PitchPoint = {
  time: number;
  hz: number;
  clarity: number;
};

export type PitchSummary = {
  medianHz: number | null;
  iqrHz: number | null;
  minHz: number | null;
  maxHz: number | null;
  rangeSemitones: number | null;
  contour: PitchPoint[];
};

const FILLED_PAUSES = new Set(['um', 'uh', 'er', 'ah', 'erm', 'hmm', 'hm', 'uhh', 'umm']);
const DISCOURSE_SINGLE = new Set(['like', 'actually', 'basically', 'literally', 'so', 'right', 'well', 'okay']);
const DISCOURSE_BIGRAMS = new Set(['you know', 'i mean', 'kind of', 'sort of']);

function normalizeToken(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9']/g, '');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function computeRates(text: string, durationSec: number, voicedSec: number): {
  wordCount: number;
  overallWpm: number | null;
  articulationWpm: number | null;
} {
  const wordCount = countWords(text);
  if (wordCount === 0) return { wordCount: 0, overallWpm: null, articulationWpm: null };
  return {
    wordCount,
    overallWpm: durationSec > 0 ? Math.round((wordCount / durationSec) * 60) : null,
    articulationWpm: voicedSec > 0 ? Math.round((wordCount / voicedSec) * 60) : null,
  };
}

export function classifyPauses(
  pauses: PauseSpan[],
  durationSec: number,
  speechStartSec?: number,
  speechEndSec?: number,
): ClassifiedPause[] {
  return pauses
    .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start)
    .map((p) => {
      const duration = p.end - p.start;
      let kind: ClassifiedPause['kind'];
      if (speechStartSec !== undefined && p.end <= speechStartSec + 0.05) {
        kind = 'leading';
      } else if (speechEndSec !== undefined && p.start >= speechEndSec - 0.05) {
        kind = 'trailing';
      } else if (durationSec > 0 && p.start <= 0.05) {
        kind = 'leading';
      } else if (durationSec > 0 && p.end >= durationSec - 0.05) {
        kind = 'trailing';
      } else if (duration < 0.7) {
        kind = 'micro';
      } else if (duration < 1.5) {
        kind = 'medium';
      } else {
        kind = 'long';
      }
      return { start: p.start, end: p.end, duration, kind };
    });
}

export function detectFillers(words: TimedWord[]): FillerHit[] {
  const hits: FillerHit[] = [];
  const normed = words.map((w) => normalizeToken(w.word));

  for (let i = 0; i < words.length; i++) {
    const token = normed[i];
    if (!token) continue;

    // Check two-word discourse markers first to avoid double-counting.
    if (i + 1 < words.length) {
      const bigram = `${token} ${normed[i + 1]}`;
      if (DISCOURSE_BIGRAMS.has(bigram)) {
        hits.push({
          phrase: `${words[i].word} ${words[i + 1].word}`,
          kind: 'discourse-marker',
          start: words[i].start,
          end: words[i + 1].end,
          wordIndex: i,
        });
        i += 1;
        continue;
      }
    }

    if (FILLED_PAUSES.has(token)) {
      hits.push({
        phrase: words[i].word,
        kind: 'filled-pause',
        start: words[i].start,
        end: words[i].end,
        wordIndex: i,
      });
    } else if (DISCOURSE_SINGLE.has(token)) {
      hits.push({
        phrase: words[i].word,
        kind: 'discourse-marker',
        start: words[i].start,
        end: words[i].end,
        wordIndex: i,
      });
    }
  }
  return hits;
}

export function detectRepetitions(words: TimedWord[]): RepeatHit[] {
  const hits: RepeatHit[] = [];
  const normed = words.map((w) => normalizeToken(w.word));

  for (let i = 1; i < words.length; i++) {
    if (!normed[i]) continue;
    // Check immediate repeated bigram (e.g. "I think I think").
    if (i >= 3 && normed[i - 2] && normed[i - 1] && normed[i - 2] === normed[i] && normed[i - 1] === normed[i + 1]) {
      hits.push({
        phrase: `${words[i].word} ${words[i + 1].word}`,
        kind: 'bigram',
        start: words[i].start,
        end: words[i + 1].end,
        wordIndex: i,
      });
      i += 1;
      continue;
    }
    if (normed[i] === normed[i - 1]) {
      hits.push({
        phrase: words[i].word,
        kind: 'word',
        start: words[i - 1].start,
        end: words[i].end,
        wordIndex: i,
      });
    }
  }
  return hits;
}

/**
 * Rolling WPM curve over the clip using original-time word timestamps when available.
 * Falls back to proportional distribution within segment bounds if word timing is unavailable.
 */
export function computeRollingWpm(
  words: TimedWord[],
  segments: TimedSegment[],
  durationSec: number,
  windowSec = 5,
  stepSec = 1,
): RollingWpmPoint[] {
  if (durationSec <= 0 || windowSec <= 0 || stepSec <= 0) return [];
  const effectiveWindow = Math.min(windowSec, durationSec);

  let points: { time: number }[] = [];
  if (words.length > 0) {
    points = words.map((w) => ({ time: (w.start + w.end) / 2 }));
  } else {
    for (const seg of segments) {
      const n = countWords(seg.text);
      if (n === 0 || seg.end <= seg.start) continue;
      for (let i = 0; i < n; i++) {
        points.push({ time: seg.start + ((i + 0.5) / n) * (seg.end - seg.start) });
      }
    }
  }
  if (points.length === 0) return [];

  const series: RollingWpmPoint[] = [];
  for (let start = 0; start + effectiveWindow <= durationSec + 1e-6; start += stepSec) {
    const end = start + effectiveWindow;
    const count = points.filter((p) => p.time >= start && p.time < end).length;
    series.push({
      time: Number((start + effectiveWindow / 2).toFixed(2)),
      wpm: Math.round((count / effectiveWindow) * 60),
      words: count,
    });
  }
  return series;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

/**
 * Acoustic pitch contour & variation using pitchy (McLeod Pitch Method).
 * Returns acoustic estimates only — never confidence, emotion, or intent.
 */
export function analyzePitchContour(
  samples: Float32Array,
  sampleRate = 16_000,
  options: { frameSize?: number; hopSize?: number; minClarity?: number; minHz?: number; maxHz?: number } = {},
): PitchSummary {
  const frameSize = options.frameSize ?? 1024;
  const hopSize = options.hopSize ?? 320; // 20 ms at 16 kHz
  const minClarity = options.minClarity ?? 0.85;
  const minHz = options.minHz ?? 65;
  const maxHz = options.maxHz ?? 450;

  if (samples.length < frameSize || sampleRate <= 0) {
    return { medianHz: null, iqrHz: null, minHz: null, maxHz: null, rangeSemitones: null, contour: [] };
  }

  const detector = PitchDetector.forFloat32Array(frameSize);
  const frame = new Float32Array(frameSize);
  const contour: PitchPoint[] = [];

  for (let offset = 0; offset + frameSize <= samples.length; offset += hopSize) {
    frame.set(samples.subarray(offset, offset + frameSize));
    // Skip near-silent frames to avoid tracking low-level noise.
    let energy = 0;
    for (let i = 0; i < frameSize; i++) energy += frame[i] * frame[i];
    if (Math.sqrt(energy / frameSize) < 0.004) continue;

    const [hz, clarity] = detector.findPitch(frame, sampleRate);
    if (clarity >= minClarity && hz >= minHz && hz <= maxHz) {
      contour.push({
        time: Number(((offset + frameSize / 2) / sampleRate).toFixed(3)),
        hz: Number(hz.toFixed(1)),
        clarity: Number(clarity.toFixed(3)),
      });
    }
  }

  if (contour.length === 0) {
    return { medianHz: null, iqrHz: null, minHz: null, maxHz: null, rangeSemitones: null, contour: [] };
  }

  const sorted = contour.map((p) => p.hz).sort((a, b) => a - b);
  const medianHz = Number(quantile(sorted, 0.5).toFixed(1));
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const p5 = quantile(sorted, 0.05);
  const p95 = quantile(sorted, 0.95);
  const rangeSemitones = p5 > 0 && p95 >= p5 ? Number((12 * Math.log2(p95 / p5)).toFixed(1)) : 0;

  return {
    medianHz,
    iqrHz: Number((q3 - q1).toFixed(1)),
    minHz: sorted[0],
    maxHz: sorted[sorted.length - 1],
    rangeSemitones,
    contour,
  };
}
