import type { DesktopBridge } from './store';

type Invoke = <T>(command: string, args?: Record<string, unknown> | Uint8Array) => Promise<T>;

declare global {
    interface Window {
        __TAURI__?: { core: { invoke: Invoke } };
    }
}

function frame(header: string, data: ArrayBuffer, maxHeader: number, maxBytes: number) {
    const meta = new TextEncoder().encode(header);
    if (!meta.length || meta.length > maxHeader || !data.byteLength || data.byteLength > maxBytes) {
        throw new RangeError('invalid_request');
    }
    const message = new Uint8Array(4 + meta.length + data.byteLength);
    new DataView(message.buffer).setUint32(0, meta.length, true);
    message.set(meta, 4);
    message.set(new Uint8Array(data), 4 + meta.length);
    return message;
}

// Tauri's built-in global is present only in the local WebView2 shell.
// Expose the same narrow operations as Electron without adding a browser dependency.
export function tauriBridge(): DesktopBridge | undefined {
    if (typeof window === 'undefined' || window.location?.origin !== 'http://tauri.localhost') return;
    const invoke = window.__TAURI__?.core.invoke;
    if (!invoke) throw new Error('native_bridge_unavailable');
    return {
        listTakes: () => invoke('list_takes'),
        async getTakeMedia(id, mime) {
            const bytes = await invoke<ArrayBuffer>('get_take_media', { id });
            if (!(bytes instanceof ArrayBuffer) || !mime) throw new Error('invalid_media');
            return { bytes, mime };
        },
        saveTake: (record, data, mime) => invoke('save_take',
            frame(JSON.stringify({ ...record, mime }), data, 8 * 1024 * 1024, 64 * 1024 * 1024)),
        updateNote: (id, expectedRevision, note) => invoke('update_note', { id, expectedRevision, note }),
        deleteTake: id => invoke('delete_take', { id }),
        analyzeAudio: (requestId, data) => invoke('analyze_audio', frame(requestId, data, 128, 12 * 1024 * 1024)),
        cancelAnalyze: requestId => invoke('cancel_analyze', { requestId }),
    };
}
