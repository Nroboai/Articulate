import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, ArrowRight, Headphones, Mic, Video, RefreshCw, Clock3, PenLine, LockKeyhole, Upload, Play, AudioLines, BookOpen, ChevronRight, X, Check, ChartNoAxesColumn, LoaderCircle } from 'lucide-react';
import { decks } from './prompts';
import { Landscape, Motif } from './Art';
import { library, getDesktopBridge, saveTake, reconcileSave, SaveConflict, analyzeViaBridgeOrHttp, type Take } from './store';
import { exportTakesToBundle, parseAndVerifyBundle } from './exportBundle';
import { analyzeAudio } from './audio';
import Review from './Review';
import Recorder from './Recorder';
import './base.css';
type Screen = 'Practice' | 'Library' | 'Progress' | 'Record' | 'Analyze' | 'Review';
function duration(n: number) { return Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0'); }
function pace(t: Take) { return t.text.trim() ? Math.round(t.text.trim().split(/\s+/).length * 60 / t.duration) : 0; }
function App() {
    const [view, setView] = useState<Screen>('Practice'), [deck, setDeck] = useState(0), [idx, setIndex] = useState(0), [camera, setCamera] = useState(false), [seconds, setSeconds] = useState(60), [custom, setCustom] = useState('');
    const [active, setActive] = useState<Take>(), [prior, setPrior] = useState<Take>(), [takes, setTakes] = useState<Take[]>([]), [notice, setNotice] = useState(''), [warning, setWarning] = useState(''), [privacy, setPrivacy] = useState(false);
    const [retry, setRetry] = useState(false), [edit, setEdit] = useState(false), [search, setSearch] = useState(''), [source, setSource] = useState<Screen>('Practice');
    const pending = useRef<AbortController | undefined>(undefined), file = useRef<HTMLInputElement>(null), importInput = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDialogElement>(null), job = useRef(0);
    const deckData = decks[deck], prompt = custom || deckData.items[idx], busy = view === 'Record' || view === 'Analyze';
    useEffect(() => { library('load').then(setTakes).catch(() => setNotice('The local library is unavailable. You can still practise.')); }, []);
    useEffect(() => { if (privacy || edit)
        dialog.current?.showModal();
    else
        dialog.current?.close(); }, [privacy, edit]);
    useEffect(() => { window.scrollTo(0, 0); }, [view]);
    const writing = useRef<{ id: string; latestNote: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const saved = takes.some(t => t.id === active?.id);
    const changed = (take?: Take) => !!take && !takes.some(t => t.id === take.id && t.note === take.note) && (!take.sample || !!take.note || takes.some(t => t.id === take.id));
    const dirty = changed(active) || changed(prior);
    useEffect(() => {
        if (!busy && !(view === 'Review' && dirty))
            return;
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [busy, view, dirty]);
    function go(v: Screen) {
        if (view === 'Review' && dirty && !confirm('Leave and discard unsaved takes?'))
            return;
        setNotice('');
        setWarning('');
        setRetry(false);
        setActive(undefined);
        setPrior(undefined);
        setView(v);
        setSearch('');
    }
    function choose(i: number) { setDeck(i); setIndex(deck === i ? (idx + 1) % decks[i].items.length : 0); setCustom(''); setNotice(''); window.scrollTo(0, 0); }
    function start(t?: Take) { if (t && changed(prior) && !confirm('Another retry will replace the older unsaved comparison. Continue?'))
        return; if (!t) {
        setPrior(undefined);
        setSource('Practice');
    }
    setRetry(!!t); setNotice(''); setWarning(''); setView('Record'); }
    async function processAudio(input?: Blob, sample = false, label?: string) {
        const id = ++job.current;
        pending.current?.abort();
        const ctrl = new AbortController();
        pending.current = ctrl;
        setView('Analyze');
        setWarning('');
        setNotice('');
        try {
            const blob = input || await fetch('/sample.wav').then(r => { if (!r.ok)
                throw Error(); return r.blob(); });
            if (!blob)
                throw Error('Invalid sample');
            const { wav, ...stats } = await analyzeAudio(blob);
            if (id !== job.current)
                return;
            if (stats.duration < .5 || stats.duration > 182)
                throw Error('length');
            let text = '', segments: Take['segments'] = [], words: Take['words'] = undefined, alignment: Take['alignment'] = undefined;
            try {
                const data = await analyzeViaBridgeOrHttp(wav, AbortSignal.any([ctrl.signal, AbortSignal.timeout(120000)]));
                text = data.text.trim();
                segments = data.segments;
                words = data.words;
                alignment = data.alignment;
            }
            catch {
                if (id === job.current)
                    setWarning('Transcription was unavailable. You can still replay the take and review timing.');
            }
            if (id !== job.current)
                return;
            const title = sample ? 'Sample speech · John F. Kennedy' : label || (retry && active ? active.prompt : prompt);
            const t = { ...stats, text, segments, words, alignment, id: crypto.randomUUID(), created: Date.now(), prompt: title, blob, note: '', sample };
            setPrior(retry && !sample && !label ? active : takes.find(a => !a.sample && a.prompt === title));
            setActive(t);
            if (!retry) setSource('Practice');
            setRetry(false);
            setView('Review');
        }
        catch (e) {
            if (id !== job.current)
                return;
            setNotice(e instanceof Error && e.message === 'length' ? 'Use a clip between half a second and three minutes.' : 'Couldn’t read the audio. Try recording again or import a WAV file.');
            setView(retry ? 'Review' : 'Practice');
            setRetry(false);
        }
    }
    function editNote(note: string) {
        if (!active) return;
        if (writing.current?.id === active.id) writing.current.latestNote = note;
        setNotice('');
        setActive(current => current && { ...current, note });
    }
    async function update(mode: 'save' | 'delete', note = '') {
        if (!active || writing.current) return;
        const next = { ...active, note };
        writing.current = { id: active.id, latestNote: note };
        setSaving(true);
        setNotice('');
        try {
            if (mode === 'save') {
                const persisted = await saveTake(next);
                setTakes(current => [persisted, ...current.filter(t => t.id !== persisted.id && t.id !== next.id)]
                    .sort((a, b) => b.created - a.created));
                setActive(current => reconcileSave(current, next, persisted));
                setPrior(current => reconcileSave(current, next, persisted));
                setNotice(writing.current.latestNote !== next.note
                    ? 'Earlier notes saved. Your newer edits are still unsaved.'
                    : getDesktopBridge() ? 'Saved on this device.' : 'Saved in this browser.');
            }
            else {
                setTakes(await library('delete', next));
                // Guard against deleting a different take if the user switched drafts while deletion was pending.
                setActive(current => {
                    if (current && current.id !== next.id) return current;
                    if (prior && changed(prior)) return prior;
                    setView(source);
                    return undefined;
                });
                setPrior(current => (current && current.id !== next.id ? current : undefined));
                setNotice('Take deleted.');
                setWarning('');
            }
        }
        catch (error) {
            setNotice(error instanceof SaveConflict
                ? 'This take changed or was deleted. Your notes are still here. Copy them before reloading the app.'
                : 'Couldn’t update the library. Check available storage and try again.');
        }
        finally {
            writing.current = null;
            setSaving(false);
        }
    }
    async function exportLibrary() {
        try {
            const bundle = await exportTakesToBundle(takes);
            const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `articulate-library-${new Date().toISOString().slice(0, 10)}.json`;
            link.click();
            URL.revokeObjectURL(url);
            setNotice(`Exported ${bundle.takes.length} take(s). Keep this file private.`);
        } catch {
            setNotice('Couldn’t export the library. Check available memory and try again.');
        }
    }
    async function importLibrary(fileObj: File) {
        try {
            const incoming = await parseAndVerifyBundle(await fileObj.text());
            let current = takes;
            let added = 0;
            let skipped = 0;
            for (const take of incoming) {
                if (current.some(t => t.id === take.id)) { skipped++; continue; }
                current = await library('save', take);
                added++;
            }
            setTakes(current);
            setNotice(`Imported ${added} take(s)${skipped ? `, skipped ${skipped} existing` : ''}.`);
        } catch (err) {
            setNotice(err instanceof Error ? `Import rejected: ${err.message}` : 'Couldn’t import that backup file.');
        }
    }
    const personal = takes.filter(t => !t.sample), timed = personal.filter(pace), filtered = takes.filter(t => (t.prompt + ' ' + t.text + ' ' + t.note).toLowerCase().includes(search.toLowerCase()));
    function rows(list: Take[]) {
        return <div className="rows">{list.map(t => <button key={t.id} onClick={() => { setActive(t); setPrior(takes.find(p => p.created < t.created && p.prompt === t.prompt && !p.sample)); setSource(view); setView('Review'); setNotice(''); setWarning(''); }}>
 <span className="circle"><Play size={16}/></span><span className="rowtitle">{t.prompt}<small>{new Date(t.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{t.sample ? ' · Sample' : ''}</small></span><span>{duration(t.duration)}</span><ChevronRight size={18}/></button>)}</div>;
    }
    return <><header className="top"><div className="frame">
 <div className="brand"><img width="37" height="37" alt="" src="/mark.svg"/>Articulate</div>
 <nav>{(['Practice', 'Library', 'Progress'] as const).map((s, i) => { const Icon = [AudioLines, BookOpen, ChartNoAxesColumn][i]; return <button key={s} aria-current={view === s ? 'page' : undefined} disabled={busy} onClick={() => go(s)}><Icon size={17}/>{s}</button>; })}</nav>
 <button className="private" disabled={busy} onClick={() => setPrivacy(true)}><LockKeyhole size={15}/>On this device</button>
 </div></header><main className="frame">
 {notice && <p className="banner" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}><X size={16}/></button></p>}
 {warning && <p className="banner" role="alert">{warning}</p>}
 {view === 'Practice' && <>
 <div className="line"><h1 className="heading">Practice studio</h1><div className="actions"><button onClick={() => { setRetry(false); processAudio(undefined, true); }}><Headphones size={17}/>Try sample</button><button onClick={() => file.current?.click()}><Upload size={16}/>Import audio</button><input hidden type="file" ref={file} accept="audio/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f)
            return; if (f.size > 32000000) {
            setNotice('Use an audio file smaller than 32 MB.');
            return;
        } setRetry(false); processAudio(f, false, f.name); }}/></div></div>
 <section className="hero"><Landscape /><div className="copy"><div className="eyebrow"><span />{custom ? 'Your prompt' : deckData.name + '  /  ' + String(idx + 1).padStart(2, '0') + ' of 05'}</div>
 <h2>{prompt}</h2>
 <div className="actions switches"><button onClick={() => choose(deck)}><RefreshCw size={15}/>Next prompt</button><button onClick={() => setEdit(true)}><PenLine size={15}/>Write your own</button></div></div>
 <div className="controls"><div className="choice">{[false, true].map(v => <button key={String(v)} aria-pressed={camera === v} onClick={() => setCamera(v)}>{v ? <Video size={17}/> : <Mic size={17}/>}{v ? 'Video' : 'Audio'}</button>)}</div>
 <label className="time"><Clock3 size={17}/><select aria-label="Recording length" value={seconds} onChange={e => setSeconds(+e.target.value)}>{[30, 60, 90, 120, 180].map(n => <option key={n} value={n}>{n === 60 ? '1 minute' : n % 60 ? n + ' seconds' : n / 60 + ' minutes'}</option>)}</select></label>
 <button className="primary" onClick={() => start()}><span className="dot"/>Start recording</button></div></section>
 <div className="subline"><h2>Practice sets</h2><span>Choose a topic to change the prompt</span></div>
 <div className="sets">{decks.slice(1).map((d, i) => <button aria-pressed={!custom && deck === i + 1} key={d.name} onClick={() => choose(i + 1)}><Motif i={i}/><div>{d.title}<small>5 prompts</small></div><ArrowUpRight size={19}/></button>)}</div>
 {deck !== 0 && <button className="return" onClick={() => choose(0)}>Back to everyday stories</button>}
 {takes.length > 0 && <><div className="subline"><h2>Recent takes</h2><button onClick={() => go('Library')}>View all <ArrowRight size={15}/></button></div>{rows(takes.slice(0, 3))}</>}
 </>}
 {view === 'Library' && <><div className="line"><h1 className="heading">Library</h1><div className="actions"><button onClick={() => importInput.current?.click()}><Upload size={16}/>Import backup</button><input hidden type="file" ref={importInput} accept="application/json,.json" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importLibrary(f); }}/>{takes.length > 0 && <button onClick={() => void exportLibrary()}>Export backup</button>}<button className="primary" onClick={() => go('Practice')}>New practice <ArrowRight size={17}/></button></div></div>
 {takes.length > 0 ? <><input className="search" placeholder="Search prompts, notes and transcripts" aria-label="Search library" value={search} onChange={e => setSearch(e.target.value)}/>{filtered.length ? rows(filtered) : <p>No matching takes.</p>}</> : <section className="blank"><BookOpen /><h2>Your saved takes will appear here.</h2><p>Record a response, review it and choose Save.</p></section>}</>}
 {view === 'Progress' && <><h1 className="heading">Progress</h1><p>Based on saved takes, excluding the sample.</p>
 <div className="sets stats">{[[personal.length, 'Saved takes'], [duration(personal.reduce((s, t) => s + t.duration, 0)), 'Practice time (min:sec)'], [timed.length ? Math.round(timed.reduce((s, t) => s + pace(t), 0) / timed.length) : '—', 'Average words per minute']].map(([num, label]) => <div key={label}>{num}<small>{label}</small></div>)}</div>
 <div className="subline"><h2>Speaking pace</h2></div>{!timed.length ? <p>Save a transcribed take to see your pace over time.</p> : <div className="graph">{timed.slice(0, 10).reverse().map(t => <div key={t.id}><small>{new Date(t.created).toLocaleDateString()}</small><div><span style={{ width: 100 * pace(t) / Math.max(...timed.map(pace)) + '%' }}/></div>{pace(t)} wpm</div>)}</div>}
 <button className="primary" onClick={() => go('Practice')}>Continue practising <ArrowRight size={16}/></button></>}
 {view === 'Record' && <Recorder prompt={retry && active ? active.prompt : prompt} seconds={retry ? 20 : seconds} camera={retry && active ? active.blob.type.startsWith('video/') : camera} onFinish={b => processAudio(b)} onCancel={() => { setView(retry ? 'Review' : 'Practice'); setRetry(false); }}/>}
 {view === 'Analyze' && <section className="blank" role="status"><LoaderCircle className="spin"/><h2>Listening back on your device…</h2><p>Checking your pace, pauses and transcript.</p><button onClick={() => { job.current++; pending.current?.abort(); setView(retry ? 'Review' : 'Practice'); setRetry(false); }}>Cancel</button></section>}
 {view === 'Review' && active && prior && (!prior.sample || changed(prior)) && <div className="banner">{changed(prior) ? 'Save the other take before leaving to keep it.' : 'Compare with your other take.'}<button onClick={() => { const current = active; setActive(prior); setPrior(current); setNotice(''); setWarning(''); }}>Switch takes</button></div>}
 {view === 'Review' && active && <Review saving={saving} onNote={editNote} take={active} previous={prior} saved={saved} onBack={() => go(source)} onRetry={() => start(active)} onSave={n => update('save', n)} onDelete={() => update('delete')}/>}
 </main><dialog ref={dialog} onClose={() => { setPrivacy(false); setEdit(false); }}><button className="close" onClick={() => dialog.current?.close()} aria-label="Close"><X /></button>
 {privacy ? <><LockKeyhole /><h2>Private by design</h2><p>English speech is transcribed by Whisper on this computer. No account or cloud upload is needed.</p><p>{getDesktopBridge() ? 'Saved recordings and notes stay in this app’s local library. Anyone using this Windows profile can open saved takes.' : 'Recordings and notes are saved only when you choose Save, in this browser profile. Clearing site data removes them. Anyone using this profile can open saved takes.'}</p><p>Camera access is requested only when you start a video take.</p></> : edit ? <form onSubmit={e => { e.preventDefault(); const val = String(new FormData(e.currentTarget).get('topic')).trim(); if (!val)
        return; setCustom(val); dialog.current?.close(); }}><h2>Write your own prompt</h2><textarea aria-label="Your prompt" name="topic" defaultValue={custom} autoFocus required maxLength={200} placeholder="What would you like to speak about?"/><button className="primary"><Check size={18}/>Use prompt</button></form> : null}</dialog></>;
}
createRoot(document.getElementById('root')!).render(<App />);
