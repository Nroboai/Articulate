import { describe, expect, it } from 'vitest';
import {
  analyzePitchContour,
  classifyPauses,
  computeRates,
  computeRollingWpm,
  detectFillers,
  detectRepetitions,
  type TimedWord,
} from './src/speechMetrics';

function word(text: string, start: number, end: number): TimedWord {
  return { word: text, text, start, end, probability: 0.9 };
}

describe('computeRates', () => {
  it('computes overall WPM and articulation rate separately', () => {
    const res = computeRates('One two three four five six', 6, 3);
    expect(res).toEqual({ wordCount: 6, overallWpm: 60, articulationWpm: 120 });
  });

  it('returns null rates for empty transcript or zero duration', () => {
    expect(computeRates('   ', 10, 5)).toEqual({ wordCount: 0, overallWpm: null, articulationWpm: null });
    expect(computeRates('hello', 0, 0)).toEqual({ wordCount: 1, overallWpm: null, articulationWpm: null });
  });
});

describe('classifyPauses', () => {
  it('labels leading, micro, medium, long, and trailing pauses accurately', () => {
    const result = classifyPauses(
      [
        { start: 0, end: 0.6 },
        { start: 1.5, end: 1.9 },
        { start: 3.0, end: 4.1 },
        { start: 5.0, end: 6.8 },
        { start: 9.0, end: 10.0 },
      ],
      10,
      0.6,
      9.0,
    );
    expect(result.map((p) => p.kind)).toEqual(['leading', 'micro', 'medium', 'long', 'trailing']);
    expect(result[3].duration).toBeCloseTo(1.8);
  });
});

describe('detectFillers', () => {
  it('separates filled pauses from contextual discourse markers and avoids double-counting bigrams', () => {
    const words = [
      word('Um', 0.1, 0.3),
      word('I', 0.4, 0.5),
      word('mean,', 0.5, 0.7),
      word('like', 0.8, 1.0),
      word('you', 1.1, 1.2),
      word('know', 1.2, 1.4),
      word('great', 1.5, 1.8),
    ];
    const hits = detectFillers(words);
    expect(hits.map((h) => [h.phrase, h.kind])).toEqual([
      ['Um', 'filled-pause'],
      ['I mean,', 'discourse-marker'],
      ['like', 'discourse-marker'],
      ['you know', 'discourse-marker'],
    ]);
  });

  it('ignores ordinary words that only contain filler substrings', () => {
    const words = [word('umbrella', 0, 0.4), word('likelihood', 0.5, 0.9), word('otherwise', 1, 1.4)];
    expect(detectFillers(words)).toEqual([]);
  });
});

describe('detectRepetitions', () => {
  it('detects immediate repeated words and repeated bigrams', () => {
    const words = [
      word('The', 0, 0.2),
      word('the', 0.2, 0.4),
      word('team', 0.5, 0.8),
      word('I', 1.0, 1.1),
      word('think', 1.1, 1.3),
      word('I', 1.4, 1.5),
      word('think', 1.5, 1.7),
      word('won', 1.8, 2.0),
    ];
    const hits = detectRepetitions(words);
    expect(hits.map((h) => [h.phrase, h.kind])).toEqual([
      ['the', 'word'],
      ['I think', 'bigram'],
    ]);
  });
});

describe('computeRollingWpm', () => {
  it('computes dynamic WPM windows from word timestamps and falls back to segments', () => {
    const words = [
      word('a', 0.2, 0.4),
      word('b', 0.5, 0.7),
      word('c', 0.8, 1.0),
      word('d', 1.1, 1.3),
      word('e', 6.2, 6.4),
    ];
    const fromWords = computeRollingWpm(words, [], 10, 5, 5);
    expect(fromWords).toEqual([
      { time: 2.5, wpm: 48, words: 4 },
      { time: 7.5, wpm: 12, words: 1 },
    ]);

    const fromSegs = computeRollingWpm([], [{ start: 0, end: 5, text: 'one two three four five' }], 5, 5, 5);
    expect(fromSegs).toEqual([{ time: 2.5, wpm: 60, words: 5 }]);
  });
});

describe('analyzePitchContour', () => {
  it('tracks constant tone with near-zero variation and wider variation on pitch step', () => {
    const rate = 16_000;
    const steady = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / rate) * 0.4);
    const steadyRes = analyzePitchContour(steady, rate);
    expect(steadyRes.medianHz).toBeCloseTo(200, 0);
    expect(steadyRes.iqrHz).toBeLessThan(2);
    expect(steadyRes.contour.length).toBeGreaterThan(20);

    const varied = new Float32Array(rate * 2);
    for (let i = 0; i < varied.length; i++) {
      const hz = i < rate ? 150 : 300;
      varied[i] = Math.sin((2 * Math.PI * hz * i) / rate) * 0.4;
    }
    const variedRes = analyzePitchContour(varied, rate);
    expect(variedRes.rangeSemitones).toBeCloseTo(12, 0);
    expect(variedRes.iqrHz!).toBeGreaterThan(100);
  });

  it('returns null summary for silence', () => {
    const res = analyzePitchContour(new Float32Array(16_000), 16_000);
    expect(res.medianHz).toBeNull();
    expect(res.contour).toEqual([]);
  });
});
