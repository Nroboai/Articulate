import { ArrowLeft, ArrowRight, AudioLines, Bookmark, ChevronRight, Clock3, Download, Lightbulb, Pause, Play, RotateCcw, Trash2 } from 'lucide-react';
import { type SyntheticEvent, useEffect, useRef, useState } from 'react';
import type { Take } from './store';
import {
  classifyPauses,
  computeRates,
  computeRollingWpm,
  detectFillers,
  detectRepetitions,
} from './speechMetrics';
import Framing from './Framing';
import './review.css';

type Props = {
  take: Take;
  previous?: Take;
  onRetry: () => void;
  onNote: (note:string) => void;
  onBack: () => void;
  onSave: (note: string) => void;
  onDelete: () => void;
  saved: boolean;
  saving: boolean;
};

const formatTime = (seconds: number) => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const pace = (take: Take) => computeRates(take.text, take.duration, take.voicedSeconds).overallWpm;
const articulationPace = (take: Take) => computeRates(take.text, take.duration, take.voicedSeconds).articulationWpm;

export default function Review({ take, previous, onNote, onRetry, onBack, onSave, onDelete, saved, saving }: Props) {
  return <TakeReview key={take.id} take={take} previous={previous} onNote={onNote} onRetry={onRetry} onBack={onBack} onSave={onSave} onDelete={onDelete} saved={saved} saving={saving} />;
}

function TakeReview({ take, previous, onNote, onRetry, onBack, onSave, onDelete, saved, saving }: Props) {
  const [url, setUrl] = useState('');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const note = take.note;
  const [mediaError, setMediaError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mode, setMode] = useState<'normal' | 'listen' | 'muted'>('normal');
  const media = useRef<HTMLMediaElement | null>(null);
  const videoElement = useRef<HTMLVideoElement | null>(null);
  const video = take.blob.type.startsWith('video/');
  const extension = take.blob.type.includes('mp4') ? 'mp4' : take.blob.type.includes('webm') ? 'webm' : take.blob.type.includes('wav') ? 'wav' : 'bin';
  const wordsPerMinute = pace(take);
  const articulationWpm = articulationPace(take);
  const hasVoice = take.voicedSeconds > 0;
  const previousPace = previous ? pace(previous) : null;
  const longestPause = Math.max(0, ...take.pauses.map(pause => pause.end - pause.start));
  const pauseCount = take.pauses.length;
  const spokenPercent = take.duration > 0 ? Math.round(100 * Math.min(1, take.voicedSeconds / take.duration)) : 0;
  const peaks = take.peaks.length ? take.peaks : Array.from({ length: 60 }, () => 0);
  const words = take.words ?? [];
  const classifiedPauses = classifyPauses(take.pauses, take.duration, take.segments[0]?.start, take.segments.at(-1)?.end);
  const fillers = words.length ? detectFillers(words) : [];
  const filledPauses = fillers.filter(f => f.kind === 'filled-pause');
  const discourseMarkers = fillers.filter(f => f.kind === 'discourse-marker');
  const repeats = words.length ? detectRepetitions(words) : [];
  const rollingWpm = computeRollingWpm(words, take.segments, take.duration, Math.min(5, Math.max(2, take.duration / 3)), 1);
  const fillerIndices = new Set(fillers.map(f => f.wordIndex));
  const repeatIndices = new Set(repeats.map(r => r.wordIndex));
  const activeWord = words.findIndex(w => time >= w.start && time < w.end);
  const maxRollingWpm = Math.max(1, ...rollingWpm.map(p => p.wpm));
  const activeSegment = take.segments.findIndex(segment => time >= segment.start && time < segment.end);

  useEffect(() => {
    const source = URL.createObjectURL(take.blob);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [take.blob]);

  function seek(seconds: number) {
    const element = media.current;
    if (!element) return;
    const maximum = Number.isFinite(element.duration) ? element.duration : take.duration;
    const position = Math.min(maximum, Math.max(0, seconds));
    element.currentTime = position;
    setTime(position);
  }

  async function togglePlayback() {
    const element = media.current;
    if (!element) return;
    if (!element.paused) {
      element.pause();
      return;
    }
    try {
      await element.play();
      setMediaError(false);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setMediaError(true);
    }
  }

  const coaching = !hasVoice
    ? 'Replay this take to check the audio. Try a new take after checking your microphone and speaking a short opening sentence.'
    : wordsPerMinute === null
    ? 'Replay the take to check that your voice is audible. When you’re ready, try a short opening sentence on a new take.'
    : longestPause >= 1.5
    ? 'Replay your longest pause. If it interrupts a thought, try moving the pause to the end of the sentence.'
    : wordsPerMinute !== null && wordsPerMinute >= 170
      ? 'Try delivering the same idea with a short pause after your main point. Give the listener a moment to absorb it.'
      : 'Replay your opening sentence. On the next take, state your main idea up front and use the remaining time for one concrete detail.';
  const mediaProps = {
    src: url || undefined,
    preload: 'metadata',
    onTimeUpdate: (event: SyntheticEvent<HTMLMediaElement>) => setTime(event.currentTarget.currentTime),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
    onError: () => setMediaError(true),
  };

  return (
    <section className="review">
      <button className="review-back" onClick={onBack}><ArrowLeft size={16} /> Back</button>
      <header className="review-heading">
        <div>
          <p className="review-kicker">{take.sample ? 'Sample take' : 'Session review'}</p>
          <h1>Review your take</h1>
          <p className="review-prompt">{take.prompt}</p>
        </div>
        <button className="review-button review-button--outline" onClick={onRetry}><RotateCcw size={16} /> Retry for 20 seconds</button>
      </header>
      <div className="review-grid">
        <div className="review-stack">
          <article className="review-card">
            <div className="review-card-heading">
              <span className="review-icon"><AudioLines size={19} /></span>
              <h2>Recording</h2>
              {url && <a className="review-download" href={url} download={`articulate-${take.id}.${extension}`}><Download size={15} /> Download recording</a>}
            </div>
            {video && <div className="review-modes" role="group" aria-label="Playback mode">
              <button aria-pressed={mode === 'normal'} onClick={() => setMode('normal')}>Watch and listen</button>
              <button aria-pressed={mode === 'listen'} onClick={() => setMode('listen')}>Listen only</button>
              <button aria-pressed={mode === 'muted'} onClick={() => setMode('muted')}>Watch muted</button>
            </div>}
            {video
              ? <video className="review-video" hidden={mode === 'listen'} muted={mode === 'muted'} playsInline ref={element => { media.current = element; videoElement.current = element; }} {...mediaProps} />
              : <audio ref={element => { media.current = element; }} {...mediaProps} />}
            <div className="review-player">
              <div className="review-playback">
                <button className="review-play" type="button" onClick={togglePlayback} disabled={!url} aria-label={playing ? 'Pause recording' : 'Play recording'}>
                  {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
                </button>
                <span>{formatTime(time)} / {formatTime(take.duration)}</span>
              </div>
              <div className="review-waveform-wrap">
                <div className="review-waveform" aria-hidden="true">
                  {peaks.map((peak, index) => {
                    const point = (index + 0.5) / peaks.length * take.duration;
                    const paused = take.pauses.some(pause => point >= pause.start && point < pause.end);
                    return <span key={index} className={point <= time ? 'is-played' : paused ? 'is-pause' : undefined} style={{ height: `${Math.max(6, Math.min(100, peak * 100))}%` }} />;
                  })}
                </div>
                <input className="review-seek" type="range" min={0} max={take.duration || 0} step={0.01} value={Math.min(time, take.duration)} disabled={!url || !take.duration} aria-label="Recording position" aria-valuetext={formatTime(time)} onChange={event => seek(event.currentTarget.valueAsNumber)} />
              </div>
            </div>
            {mediaError && <p className="review-muted" role="status">This recording could not be played.</p>}
            {video && mode !== 'listen' && <Framing video={videoElement} playing={playing} />}
            {pauseCount > 0 && (
              <div className="review-pauses">
                <span><Clock3 size={14} /> Pauses</span>
                {classifiedPauses.map((pause, index) => (
                  <button key={index} className={`pause-${pause.kind}`} onClick={() => seek(pause.start)} aria-label={`Seek to ${pause.start.toFixed(1)} seconds`} title={`${pause.duration.toFixed(1)}s ${pause.kind} pause`}>{formatTime(pause.start)} · {pause.kind}</button>
                ))}
              </div>
            )}
          </article>
          <article className="review-card">
            <h2>Transcript</h2>
            {words.length > 0 ? (
              <>
                <p className="review-words" role="group" aria-label="Word-timed transcript">
                  {words.map((w, index) => {
                    const cls = [
                      activeWord === index ? 'is-active' : '',
                      fillerIndices.has(index) ? 'is-filler' : '',
                      repeatIndices.has(index) ? 'is-repeat' : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <span key={index}>
                        <button type="button" className={cls || undefined} aria-current={activeWord === index ? 'true' : undefined} title={`${w.start.toFixed(2)}s`} onClick={() => seek(w.start)}>
                          {w.text}
                        </button>
                        {index < words.length - 1 ? ' ' : ''}
                      </span>
                    );
                  })}
                </p>
                <p className="review-muted">Click any word to jump to its {take.alignment === 'vad-snapped' ? 'VAD-aligned' : 'original-time'} timestamp. Automatic recognition can miss fillers or accents.</p>
              </>
            ) : take.segments.length ? (
              <div className="review-transcript">
                {take.segments.map((segment, index) => (
                  <button type="button" aria-current={activeSegment === index ? 'true' : undefined} key={index} onClick={() => seek(segment.start)}>
                    <span>{formatTime(segment.start)}</span><span>{segment.text}</span><ChevronRight size={15} />
                  </button>
                ))}
              </div>
            ) : take.text.trim() ? <p>{take.text}</p> : <p className="review-muted">A transcript is unavailable for this take. You can still listen to the recording and review its timing.</p>}
          </article>
        </div>
        <div className="review-stack">
          <article className="review-card">
            <h2>Take breakdown</h2>
            {hasVoice || wordsPerMinute !== null ? <dl className="review-stats">
              <div><dt>Pace</dt><dd>{wordsPerMinute === null ? 'Unavailable' : `${wordsPerMinute} wpm`}</dd></div>
              {hasVoice && articulationWpm !== null && <div><dt>Articulation rate</dt><dd>{articulationWpm} wpm</dd></div>}
              {hasVoice && <>
                <div><dt>Detected pauses</dt><dd>{pauseCount}</dd></div>
                <div><dt>Longest pause</dt><dd>{longestPause ? `${longestPause.toFixed(1)} sec` : '—'}</dd></div>
                <div><dt>Voiced time</dt><dd>{spokenPercent}%</dd></div>
              </>}
              {take.pitchHz !== null && <div><dt>Estimated pitch</dt><dd>{Math.round(take.pitchHz)} Hz</dd></div>}
              {take.pitchRangeSemitones !== null && take.pitchRangeSemitones !== undefined && <div><dt>Pitch range (p5–p95)</dt><dd>{take.pitchRangeSemitones.toFixed(1)} st</dd></div>}
              {words.length > 0 && <div><dt>Filled pauses / discourse</dt><dd>{filledPauses.length} / {discourseMarkers.length}</dd></div>}
              {words.length > 0 && <div><dt>Immediate repeats</dt><dd>{repeats.length}</dd></div>}
            </dl> : <p className="review-muted">The audio analysis detected no voiced sound. Speech estimates are unavailable.</p>}
            {rollingWpm.length > 1 && (
              <div className="review-rolling" aria-label="Speaking speed over time">
                <h3>Speed over time (wpm)</h3>
                <div className="review-sparkline">
                  {rollingWpm.map((pt, i) => (
                    <span key={i} title={`${pt.time.toFixed(1)}s: ${pt.wpm} wpm`} style={{ height: `${Math.max(12, Math.round((pt.wpm / maxRollingWpm) * 100))}%` }} />
                  ))}
                </div>
              </div>
            )}
            {(hasVoice || wordsPerMinute !== null) && <p className="review-muted">Pace uses transcript word count and total recording time. Articulation rate uses estimated voiced time only. Pauses, voiced time, and pitch are estimates from the audio signal.</p>}
            {previous && hasVoice && previous.voicedSeconds > 0 && (
              <div className="review-comparison">
                <h3>Compared with your previous take</h3>
                <p>{pauseCount === previous.pauses.length
                  ? 'Same number of detected pauses.'
                  : `${Math.abs(pauseCount - previous.pauses.length)} ${pauseCount < previous.pauses.length ? 'fewer' : 'more'} detected ${Math.abs(pauseCount - previous.pauses.length) === 1 ? 'pause' : 'pauses'}.`}
                  {' '}{previousPace !== null && wordsPerMinute !== null && `Pace was ${previousPace} wpm and is now ${wordsPerMinute} wpm.`}</p>
              </div>
            )}
          </article>
          <article className="review-card review-coach">
            <div className="review-card-heading"><span className="review-icon"><Lightbulb size={18} /></span><h2>Try this next</h2></div>
            <p>{coaching}</p>
            <button className="review-retry" onClick={onRetry}>Start a 20-second retry <ArrowRight size={16} /></button>
          </article>
        </div>
      </div>
      <article className="review-card review-notes">
        <label htmlFor="review-note">Practice notes</label>
        <textarea id="review-note" maxLength={10000} value={note} onChange={event => onNote(event.currentTarget.value)} placeholder="What would you keep or change next time?" rows={3} />
        <div className="review-note-actions">
          {saved && !confirmDelete && <button className="review-delete" onClick={() => setConfirmDelete(true)}><Trash2 size={16} /> Delete take</button>}
          {saved && confirmDelete && <div className="review-confirm"><span>Delete this saved take?</span><button className="review-delete" disabled={saving} onClick={onDelete}>Delete</button><button className="review-back" onClick={() => setConfirmDelete(false)}>Cancel</button></div>}
          <button className="review-button review-button--save" disabled={saving} onClick={() => onSave(note)}><Bookmark size={16} /> {saved ? 'Save notes' : 'Save take'}</button>
        </div>
      </article>
    </section>
  );
}
