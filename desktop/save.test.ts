import { afterEach, expect, it, vi } from 'vitest';
import { reconcileSave, SaveConflict, saveTake, type Take } from './src/store';

afterEach(() => { vi.unstubAllGlobals(); });

function fixture(): Take {
    return {
        id: 'draft', created: 1, prompt: 'Synthetic', blob: new Blob([new Uint8Array([0, 1])], { type: 'audio/wav' }),
        duration: 1, peaks: [], pauses: [], voicedSeconds: 0, pitchHz: null, text: '', segments: [],
        note: 'first', sample: false,
    };
}

it('uses the returned ID and revision on initial save and every edit', async () => {
    const insert = vi.fn().mockResolvedValue({ takeId: 'stored', revision: 4 });
    const update = vi.fn()
        .mockResolvedValueOnce({ ok: true, revision: 5 })
        .mockResolvedValueOnce({ ok: true, revision: 6 })
        .mockResolvedValueOnce({ ok: false, reason: 'stale_or_missing' });
    vi.stubGlobal('window', { articulate: { isElectron: true, saveTake: insert, updateNote: update } });
    const initial = fixture();
    const first = await saveTake(initial);
    expect(first).toEqual({ ...initial, id: 'stored', revision: 4 });
    const active = reconcileSave(initial, initial, first);
    expect(active?.id).toBe(first.id);
    const second = await saveTake({ ...first, note: 'second' });
    const third = await saveTake({ ...second, note: 'third' });
    expect(third).toEqual({ ...first, revision: 6, note: 'third' });
    const draft = { ...third, note: 'unsaved' };
    await expect(saveTake(draft)).rejects.toBeInstanceOf(SaveConflict);
    expect(draft.note).toBe('unsaved');
    expect(update.mock.calls).toEqual([['stored', 4, 'second'], ['stored', 5, 'third'], ['stored', 6, 'unsaved']]);
    expect(insert).toHaveBeenCalledOnce();
});

it('reconciles only the submitted draft even after switching or typing', () => {
    const initial = fixture();
    const persisted = { ...initial, id: 'stored', revision: 1 };
    const other = { ...initial, id: 'other' };
    expect(reconcileSave(other, initial, persisted)).toBe(other);
    expect(reconcileSave(undefined, initial, persisted)).toBeUndefined();
    expect(reconcileSave({ ...initial, note: 'newer' }, initial, persisted))
        .toEqual({ ...persisted, note: 'newer' });
    const advanced = { ...persisted, revision: 3 };
    expect(reconcileSave(advanced, persisted, { ...persisted, revision: 2 })).toBe(advanced);
});

it('rejects a missing acknowledgement even when the bridge reports success', async () => {
    vi.stubGlobal('window', { articulate: { isElectron: true, updateNote: async () => ({ ok: true }) } });
    await expect(saveTake({ ...fixture(), revision: 1 })).rejects.toThrow('invalid_revision');
});
