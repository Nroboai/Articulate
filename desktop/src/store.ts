import type { TimedWord } from './speechMetrics';
import { tauriBridge } from './tauri';

export type Take = {
    id: string;
    created: number;
    prompt: string;
    blob: Blob;
    duration: number;
    peaks: number[];
    pauses: {
        start: number;
        end: number;
    }[];
    voicedSeconds: number;
    pitchHz: number | null;
    pitchIqrHz?: number | null;
    pitchRangeSemitones?: number | null;
    text: string;
    segments: {
        start: number;
        end: number;
        text: string;
    }[];
    words?: TimedWord[];
    alignment?: 'original-time' | 'vad-snapped' | 'segment-fallback' | 'silent';
    note: string;
    sample: boolean;
    revision?: number;
};

export type AnalyzeResponse = {
    text: string;
    segments: { start: number; end: number; text: string }[];
    words?: TimedWord[];
    alignment?: 'original-time' | 'vad-snapped' | 'segment-fallback' | 'silent';
    vadSegments?: { start: number; end: number }[];
};

export type DesktopBridge = {
    listTakes: () => Promise<(Omit<Take, 'blob'> & { mime?: string })[]>;
    getTakeMedia: (id: string, mime?: string) => Promise<{ bytes: ArrayBuffer; mime: string } | null>;
    saveTake: (record: Omit<Take, 'blob'>, mediaBytes: ArrayBuffer, mime: string) => Promise<{ takeId: string; revision: number }>;
    updateNote: (id: string, expectedRevision: number, note: string) => Promise<{ ok: boolean; revision?: number }>;
    deleteTake: (id: string) => Promise<boolean>;
    analyzeAudio: (requestId: string, wavBytes: ArrayBuffer) => Promise<AnalyzeResponse>;
    cancelAnalyze: (requestId: string) => Promise<void>;
};

declare global {
    interface Window {
        articulate?: DesktopBridge & { isElectron: true };
    }
}

export function getDesktopBridge(): DesktopBridge | undefined {
    return typeof window !== 'undefined' && window.articulate?.isElectron ? window.articulate : tauriBridge();
}

async function connect() {
    return new Promise<IDBDatabase>((ok, fail) => {
        const request = indexedDB.open('articulate-practice', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('takes', { keyPath: 'id' });
        request.onerror = () => fail(request.error);
        request.onsuccess = () => ok(request.result);
    });
}

async function indexedDbLibrary(action: 'load' | 'save' | 'delete', take?: Take): Promise<Take[]> {
    const db = await connect();
    try {
        return await new Promise<Take[]>((ok, fail) => {
            const tx = db.transaction('takes', action === 'load' ? 'readonly' : 'readwrite');
            const store = tx.objectStore('takes');
            if (action === 'save' && take)
                store.put(take);
            if (action === 'delete' && take)
                store.delete(take.id);
            const req = store.getAll();
            tx.oncomplete = () => ok((req.result as Take[]).sort((a, b) => b.created - a.created));
            tx.onabort = () => fail(tx.error);
        });
    }
    finally {
        db.close();
    }
}

async function hydrateDesktopTakes(bridge: DesktopBridge): Promise<Take[]> {
    const metas = await bridge.listTakes();
    const results: Take[] = [];
    for (const meta of metas) {
        const media = await bridge.getTakeMedia(meta.id, meta.mime);
        if (!media) continue;
        results.push({ ...meta, blob: new Blob([media.bytes], { type: media.mime }) });
    }
    return results.sort((a, b) => b.created - a.created);
}

export class SaveConflict extends Error {}

export async function saveTake(take: Take): Promise<Take> {
    const bridge = getDesktopBridge();
    if (!bridge) {
        await indexedDbLibrary('save', take);
        return take;
    }
    if (take.note.length > 10_000) throw new RangeError('note_limit');
    if (take.revision !== undefined) {
        const result = await bridge.updateNote(take.id, take.revision, take.note);
        if (!result.ok) throw new SaveConflict();
        if (result.revision !== take.revision + 1) throw new Error('invalid_revision');
        return { ...take, revision: result.revision };
    }
    const { blob, ...meta } = take;
    const { takeId, revision } = await bridge.saveTake(meta, await blob.arrayBuffer(), blob.type || 'audio/webm');
    if (!takeId || !Number.isSafeInteger(revision) || revision < 1) throw new Error('invalid_receipt');
    return { ...take, id: takeId, revision };
}

// An IPC response may arrive after a note edit or a switch to the other draft.
export function reconcileSave(current: Take | undefined, submitted: Take, persisted: Take) {
    if (!current || current.id !== submitted.id || current.revision !== submitted.revision) return current;
    return { ...current, id: persisted.id, revision: persisted.revision };
}

/**
 * Unified storage entrypoint: uses SQLite IPC inside either desktop shell,
 * and falls back transparently to browser IndexedDB (`articulate-practice` v1).
 */
export async function library(action: 'load' | 'save' | 'delete', take?: Take): Promise<Take[]> {
    const bridge = getDesktopBridge();
    if (!bridge) {
        return indexedDbLibrary(action, take);
    }
    if (action === 'save' && take) {
        await saveTake(take);
    } else if (action === 'delete' && take) {
        await bridge.deleteTake(take.id);
    }
    return hydrateDesktopTakes(bridge);
}

export async function analyzeViaBridgeOrHttp(wav: Blob, signal: AbortSignal): Promise<AnalyzeResponse> {
    const bridge = getDesktopBridge();
    if (bridge) {
        signal.throwIfAborted();
        const bytes = await wav.arrayBuffer();
        signal.throwIfAborted();
        const requestId = crypto.randomUUID();
        const onAbort = () => { void bridge.cancelAnalyze(requestId).catch(() => {}); };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            const result = await bridge.analyzeAudio(requestId, bytes);
            signal.throwIfAborted();
            return result;
        } finally {
            signal.removeEventListener('abort', onAbort);
        }
    }
    const resp = await fetch('/api/analyze', {
        method: 'POST',
        body: wav,
        headers: { 'Content-Type': 'audio/wav', 'X-Articulate': '1' },
        signal,
    });
    if (!resp.ok) throw Error('analysis_failed');
    return await resp.json() as AnalyzeResponse;
}
