# Articulate — Block 1 Report & Checkpoint

**Block 1 · 21 December 2026 · 09:56–10:03 IST (UTC+05:30)**  
**Project root:** `D:\Projects\Articulate`  
**Owner:** Antigravity (integration, tests, Electron runtime probe, SQLite migration prototype)  
**Review / Lead:** Codex (`GPT-6.3 Astra`)  
**Status:** **All Block 1 priorities complete and passing.** Temporary `_probe/` cleaned up. `NEXT.md` preserved (`NEXT.baseline.md` also saved).

---

## 1. Files Changed / Added

| Path | Action | Purpose |
| --- | --- | --- |
| `D:\Projects\Articulate\NEXT.baseline.md` | Created (backup) | Exact copy of original `NEXT.md` before any checks |
| `D:\Projects\Articulate\desktop\src\app.tsx` | Patched (`retry.patch`) | P0 delayed IndexedDB save fix; P1 retry prompt/camera isolation; P1 Library `source` & `retry` cleanup; P1 edited sample reachability |
| `D:\Projects\Articulate\desktop\src\Review.tsx` | Edited (surgical +9/-1 lines) | Preserved overall **Pace** (`words / duration * 60`); added separate **Articulation rate** (`words / voicedSeconds * 60`) with clear acoustic-estimate copy |
| `D:\Projects\Articulate\desktop\retry-check.cjs` | Created | Repo-local regression test covering multi-take switching, cancel third, save both, delete one, reload survivor, setup preservation, edited sample, delayed save (`--slow-save`), and separate Pace/Articulation rate |
| `D:\Projects\Articulate\desktop\sqlite-store\schema-v1.sql` | Created | Strict SQLite v1 schema (`takes`, `spans`, `ingest`, `pending_unlink`, triggers, `user_version = 1`) |
| `D:\Projects\Articulate\desktop\sqlite-store\sqliteStore.cjs` | Created | File-backed `node:sqlite` (`DatabaseSync`) + staged atomic media store + idempotency/conflict/revision/pagination/unlink queue/manifest export |
| `D:\Projects\Articulate\desktop\sqlite-store\sqliteStore.check.cjs` | Created | Real-disk `node:test` verification (named `.check.cjs` so `vitest` in `npm test` stays green without editing `package.json`) |

- Original source folder `C:\Users\nikhi\Documents\Codex\2026-12-20\new-chat-11\outputs\Articulate`: **untouched**
- `desktop/package.json`, `desktop/server.cjs`, `desktop/ui-check.cjs`, `WORKFLOW.md`, `NEXT.md`: **untouched**

Post-patch hashes:
- `desktop/src/app.tsx`: baseline `E7D6F77B3DFA1199B5C022D4120C86A17550BF98DC07DA550B0C8CB3FEF9E0D1` -> patched `B15F77D4DD8B74C02B8781B05F638C91DE3F10639C92108CEE69DCF8B12A360B`
- `desktop/src/Review.tsx`: patched `6763F0B37F888935E613DB5A9A0706457C8BAACC810042667424A040756C4297`
- Note: `SHA256.json` still records the original pre-patch release manifest and will be regenerated at release.

---

## 2. Before vs After Verification Results

| Check | Before patch | After patch | Notes |
| --- | --- | --- | --- |
| `npm.cmd ci --offline --ignore-scripts` | — | **PASS** (118 pkgs, 6s) | Offline cache `offline\npm` |
| `Phase1\storage-check.cjs` | **PASS** | — | In-memory schema probe |
| `Phase1\timing-check.cjs` | **2,190 ms diff reproduced** | — | See Section 4 |
| `git apply --check Phase1\retry.patch` | **PASS** (`0`) | Applied cleanly (`0`) | Exact baseline hash verified |
| `npm.cmd run typecheck` | **PASS** | **PASS** | `tsc --noEmit` |
| `vitest run` (`audio.test.ts`, `media.test.ts`) | **9/9 PASS** | **9/9 PASS** | `282ms` |
| `node --test server.test.cjs` | **5/5 PASS** | **5/5 PASS** | `1.41s` |
| `npm.cmd run build` | **PASS** (`478ms`) | **PASS** (`329ms`) | Vite + MediaPipe WASM |
| `node ui-check.cjs` | **PASS** | **PASS** | Desktop + mobile + sample + mic |
| `node ui-check.cjs --video` | **PASS** | **PASS** | CSP blocked `odml.pa.googleapis.com` |
| `Phase1\retry-audit.cjs` | **FAIL** (`setup=false`, `video=false`, `accessible=false`) | **PASS** (`true`, `true`, `true`) | Full multi-take flow verified |
| `Phase1\retry-audit.cjs --slow-save` | **FAIL** (`Active draft preserved: false`) | **PASS** (`true`) | Delayed IDB callback safe |
| `desktop\retry-check.cjs` | — | **PASS** | Includes Pace + Articulation rate |
| `desktop\retry-check.cjs --slow-save` | — | **PASS** | Repo-local delayed-save gate |
| `sqlite-store\sqliteStore.check.cjs` (Node `26.13.1`) | — | **PASS** (`31ms`) | Real disk, WAL, staged media, reopen |
| `sqlite-store\sqliteStore.check.cjs` (Electron `44.9.3` / Node `24.22.0`) | — | **PASS** (`28ms`) | Built-in `node:sqlite` works natively |

---

## 3. Proposed 429 Concurrency Investigation

Tested directly against `createArticulateServer()` + headless Brave before touching any cancellation code:
- Double-click `Try sample`: **`[200]`** (first click switches `view` to `Analyze` and hides the button)
- `Try sample` -> `Cancel` -> immediate `Try sample`: **`[200]`**, `alertText: []`
- `Try sample` -> wait until `POST /api/analyze` is **actually in-flight** -> `Cancel` -> immediate `Try sample`: **`[200]`**, `alertText: []`

**Result:** **Not reproducible through the UI.** Left cancellation logic in `app.tsx` and `server.cjs` untouched.

---

## 4. Whisper VAD Timestamp Shift Root Cause (2,190 ms)

Verified with `speech\whisper-vad-speech-segments.exe` on `checks\jfk.wav` (11.00s):
- Silero VAD detected 4 speech segments in **27.15 ms**:
  - Segment 0: `0.32 – 2.27s` (1.95s)
  - Segment 1: `3.27 – 4.41s` (1.14s)
  - Segment 2: `5.38 – 7.68s` (2.30s)
  - Segment 3: `8.16 – 10.62s` (2.46s)
  - Total speech duration: **7.85s** (silences stripped: `0.32s` lead + `1.00s` + `0.97s` + `0.48s` = `2.45s` internal)
- `whisper-cli.exe` (`b5907`) with `--vad -ojf` remapped the **segment** bounds back to original time (`320..10510 ms`), **but left lexical token offsets in VAD-concatenated time (`10..8170 ms`)** — explaining the exact **2,190 ms** endpoint mismatch vs non-VAD (`320..10360 ms`).
- **Recommendation for Phase 2 (for Codex validation):** Run `whisper-vad-speech-segments.exe` (~27 ms) purely as a silence/speech gate, then run `whisper-cli.exe` **without `--vad`** (optionally with `-dtw base.en` / `-ojf`) for clips containing speech so token timestamps stay strictly in original audio time — then validate on multi-pause annotated fixtures before enabling word-level highlighting.

---

## 5. Electron Runtime & `node:sqlite` Findings

- `desktop/node_modules/electron/dist/electron.exe` is **absent** (because `npm ci --ignore-scripts` skipped `install.js`, and `offline/npm` does not carry Electron binaries).
- **Local cache hit:** `C:\Users\nikhi\AppData\Local\electron\Cache\902aaaf97776b0cc78be070e68179849dc7cd5aca622b2a809146b1684b69562\electron-v44.9.3-win32-x64.zip` (151.17 MB, SHA-256 `41a1ffa0541cb0f2c9b9fe920dd2cef1793ad0ea2ada1a9582958880f4d1b23c`).
- Tested offline (in temp dir `_probe/`, removed after testing):
  - `ELECTRON=44.9.3`, `NODE=24.22.0`, `CHROME=152.0.7977.167`, `ABI=149`
  - `node:sqlite` (`DatabaseSync` with `STRICT` tables) **PASS** in both Electron main process (`app.quit()`) and `ELECTRON_RUN_AS_NODE=1`.
  - Full file-backed `sqliteStore.check.cjs` **PASS** inside Electron `44.9.3` (`28ms`).
- **Blocker / decision needed:** `desktop/package.json` pins `electron: 45.8.2`, while the offline cache holds `electron-v44.9.3-win32-x64.zip`. Do **not** silently downgrade `package.json`. Either download & verify `45.8.2` when online (and re-run the `node:sqlite` probe on `45.8.2`), or explicitly approve pinning `44.9.3` offline.

---

## 6. Remaining Blockers & Residual Risks

1. **Electron version mismatch (`45.8.2` pinned vs `44.9.3` cached)** — needs Codex lead decision before wiring `desktop/electron/` scripts and packaging.
2. **Whisper VAD token-time shift (`2.19s`)** — root cause identified; must be resolved and benchmarked on multi-pause annotated clips before Phase 2 word-level highlights/fillers ship.
3. **Real-device testing pending** — physical mic/camera, varied background noise, real shoulder framing, and `node:sqlite` inside packaged Electron `45.8.2` on a clean machine without Node.
4. **IndexedDB export UI + Electron IPC/protocol shell** — not implemented yet (next block after Codex review).
5. **Non-reproduced edge cases to monitor:** `update('delete')` if a user switches takes mid-delete; `readWav` rejecting valid WAVs with non-standard trailing chunks.

---

## 7. Next Actionable Prompt for Codex (`GPT-6.3 Astra`)

> Review `D:\Projects\Articulate\BLOCK1-REPORT.md` and the diffs in `desktop/src/app.tsx`, `desktop/src/Review.tsx`, `desktop/retry-check.cjs`, and `desktop/sqlite-store/`. Confirm the Block 1 checks pass locally. Decide: (1) pin `electron@44.9.3` for offline Electron scaffolding or fetch & verify `electron@45.8.2` first, (2) approve the two-step VAD-gate + non-VAD Whisper alignment test plan for resolving the 2,190 ms token shift on multi-pause clips, and (3) assign Block 2 ownership for the `TakeStore` adapter, Electron main/preload/protocol shell (`app://` + `articulate-media://`), and IndexedDB export UI. Keep external network blocked and regenerate `SHA256.json` only at release.
