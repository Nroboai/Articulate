# Articulate on Windows

The same React and TypeScript app runs in three hosts. Vite builds only `desktop/dist`. All three use the local Whisper base.en and Silero models.

| Host | UI and analysis | Library |
| --- | --- | --- |
| Tauri 2 | WebView2 loads the embedded production bundle at `http://tauri.localhost`. Scoped IPC runs the Rust pipeline. | SQLite v1 in the app’s local data directory under `studio.articulate.practice\library` |
| Electron | Sandboxed renderer at `app://articulate` uses the preload bridge and Node speech pipeline. | SQLite v1 under Electron userData in `library` |
| Browser | The server serves built assets and `POST /api/analyze` from the same loopback origin, normally `http://127.0.0.1:4317`. | IndexedDB for the current origin and browser profile |

## Persistence

`desktop/src/store.ts` selects the bridge. Tauri uses `desktop/src/tauri.ts`, Electron uses `desktop/electron/preload.cjs`. The first save returns the stored ID and current revision. Further edits use the stored ID and expected revision in one SQL update with `RETURNING`. A rejected revision leaves the draft intact. The active and comparison drafts reconcile only matching IDs and revisions. Text typed after submission stays in the draft.

Rust and Node share `desktop/sqlite-store/schema-v1.sql`. Source IDs in `ingest` are distinct from generated take IDs. The v1 duplicate fingerprint uses the original field order and JavaScript number formatting. It predates word spans. Both implementations store word display text and probability in `spans` and reconstruct lexical words. Seconds are rounded to milliseconds at the database boundary and converted back on read. The original schema does not persist the optional alignment label or pitch-range fields.

Media is staged beside the library, synced, then published under a generated key. Deletion queues unlinks through the v1 trigger. Rust retries the queue on open and delete. The renderer receives bytes by take ID. It never supplies media paths. The current desktop adapters load up to 500 entries and hydrate media into memory. Larger libraries need pagination and lazy loading before broad distribution.

## Native boundary

The Tauri app has one main window, a local-only capability and seven commands. The window rejects external navigation and new windows. CSP allows the bundled app, local IPC and necessary blob media. No filesystem, process or shell plugin is installed. For binary requests the first four bytes encode the little-endian header length. UTF-8 JSON metadata precedes a recording of at most 64 MiB. For analysis the header is the request ID and the payload is a WAV of at most 12 MiB. Invalid frames and malformed WAVs are rejected.

Capture begins only from the recording controls. React normalizes speech input to mono 16 kHz signed PCM16. Rust starts fixed local executables directly with fixed model paths, checks cancellation and timeouts, and uses a temporary directory per request. Silero gates silence. Whisper runs on the original timeline, then words are aligned to VAD boundaries. Failure leaves local recording playback available. The browser retains host, origin, content type and app-header checks. WebView2 needs no loopback server.

## Library transition

The native application uses its own profile. Launch the previous host, export a backup from Library, then import it in the destination. Check playback, notes and row counts before discarding any original. Export files contain unencrypted media and text. No automatic copy, deletion, or profile scan occurs.
