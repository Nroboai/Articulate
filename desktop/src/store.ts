import type { TimedWord } from './speechMetrics';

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

export type ElectronBridge = {
    isElectron: true;
    listTakes: () => Promise<Omit<Take, 'blob'>[]>;
    getTakeMedia: (id: string) => Promise<{ bytes: ArrayBuffer; mime: string } | null>;
    saveTake: (record: Omit<Take, 'blob'>, mediaBytes: ArrayBuffer, mime: string) => Promise<{ takeId: string; revision: number }>;
    updateNote: (id: string, expectedRevision: number, note: string) => Promise<{ ok: boolean; revision?: number }>;
    deleteTake: (id: string) => Promise<boolean>;
    analyzeAudio: (requestId: string, wavBytes: ArrayBuffer) => Promise<AnalyzeResponse>;
    cancelAnalyze: (requestId: string) => Promise<void>;
};

declare global {
    interface Window {
        articulate?: ElectronBridge;
    }
}

export function getElectronBridge(): ElectronBridge | undefined {
    return typeof window !== 'undefined' && window.articulate?.isElectron ? window.articulate : undefined;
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

async function hydrateElectronTakes(bridge: ElectronBridge): Promise<Take[]> {
    const metas = await bridge.listTakes();
    const results: Take[] = [];
    for (const meta of metas) {
        const media = await bridge.getTakeMedia(meta.id);
        if (!media) continue;
        results.push({ ...meta, blob: new Blob([media.bytes], { type: media.mime }) });
    }
    return results.sort((a, b) => b.created - a.created);
}

/**
 * Unified storage entrypoint: uses Electron SQLite IPC when running inside the desktop shell,
 * and falls back transparently to browser IndexedDB (`articulate-practice` v1).
 */
export async function library(action: 'load' | 'save' | 'delete', take?: Take): Promise<Take[]> {
    const bridge = getElectronBridge();
    if (!bridge) {
        return indexedDbLibrary(action, take);
    }
    if (action === 'save' && take) {
        if (take.revision !== undefined) {
            await bridge.updateNote(take.id, take.revision, take.note);
        } else {
            const { blob, ...meta } = take;
            const bytes = await blob.arrayBuffer();
            await bridge.saveTake(meta, bytes, blob.type || 'audio/webm');
        }
    } else if (action === 'delete' && take) {
        await bridge.deleteTake(take.id);
    }
    return hydrateElectronTakes(bridge);
}

export async function analyzeViaBridgeOrHttp(wav: Blob, signal: AbortSignal): Promise<AnalyzeResponse> {
    const bridge = getElectronBridge();
    if (bridge) {
        const requestId = crypto.randomUUID();
        const onAbort = () => { void bridge.cancelAnalyze(requestId); };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            return await bridge.analyzeAudio(requestId, await wav.arrayBuffer());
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
