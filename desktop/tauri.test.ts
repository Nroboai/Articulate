import { afterEach, expect, it, vi } from 'vitest';
import { analyzeViaBridgeOrHttp, getDesktopBridge, library, saveTake } from './src/store';

afterEach(() => vi.unstubAllGlobals());

function native() {
    const invoke = vi.fn();
    vi.stubGlobal('window', {
        location: { origin: 'http://tauri.localhost' },
        __TAURI__: { core: { invoke } },
    });
    return invoke;
}

it('selects the native bridge only for the packaged origin and fails closed there', () => {
    vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4317' }, __TAURI__: { core: { invoke: vi.fn() } } });
    expect(getDesktopBridge()).toBeUndefined();
    vi.stubGlobal('window', { location: { origin: 'http://tauri.localhost' } });
    expect(() => getDesktopBridge()).toThrow('native_bridge_unavailable');
});

it('frames UTF-8 metadata separately from the binary recording and loads typed media', async () => {
    const invoke = native();
    const data = new Uint8Array([128, 0, 9]);
    const meta = {
        id: 'draft', created: 1, prompt: 'Synthetic', sample: false,
        note: 'Δ test', text: '', duration: 1, voicedSeconds: 0, pitchHz: null,
        pauses: [], segments: [], peaks: [],
    };
    invoke.mockResolvedValueOnce({ takeId: 'stored', revision: 1 });
    const take = await saveTake({ ...meta, blob: new Blob([data], { type: 'audio/wav' }) });
    expect(take.id).toBe('stored');
    const [command, bytes] = invoke.mock.calls[0];
    expect(command).toBe('save_take');
    const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
    expect(JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)))).toEqual({ ...meta, mime: 'audio/wav' });
    expect(bytes.subarray(end)).toEqual(data);
    invoke.mockResolvedValueOnce([{ ...meta, id: 'stored', mime: 'audio/wav', revision: 1 }])
        .mockResolvedValueOnce(data.buffer);
    const [loaded] = await library('load');
    expect(loaded.blob.type).toBe('audio/wav');
    expect(new Uint8Array(await loaded.blob.arrayBuffer())).toEqual(data);
    expect(invoke).toHaveBeenLastCalledWith('get_take_media', { id: 'stored' });
});

it('does not start a cancelled request and cancels only the matching active job', async () => {
    const invoke = native();
    const signal = new AbortController();
    const wav = new Blob([new Uint8Array(44)]);
    await expect(analyzeViaBridgeOrHttp(wav, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(invoke).not.toHaveBeenCalled();
    let finish!: () => void;
    const started = new Promise<void>(resolve => {
        invoke.mockImplementationOnce(() => new Promise<void>(done => { finish = done; resolve(); }));
    });
    invoke.mockResolvedValue(undefined);
    const pending = analyzeViaBridgeOrHttp(wav, signal.signal);
    await started;
    const [command, bytes] = invoke.mock.calls[0];
    expect(command).toBe('analyze_audio');
    const requestId = new TextDecoder().decode(bytes.slice(4, -44));
    signal.abort();
    expect(invoke).toHaveBeenLastCalledWith('cancel_analyze', { requestId });
    finish();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
