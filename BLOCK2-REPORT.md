# Articulate — Block 2 Report & Checkpoint

**Block 2 · 21 December 2026 · 10:14–10:32 IST (UTC+05:30)**  
**Project root:** `D:\Projects\Articulate`  
**Status:** **All Block 2 objectives implemented and verified.** All 12 `desktop/cycle.cjs` gates + real **Electron `45.8.2` E2E smoke test** passed offline.

---

## 1. Lead Decisions Executed

1. **Electron `45.8.2` kept pinned (no silent downgrade):**
   - Downloaded official `electron-v45.8.2-win32-x64.zip` (151.2 MB) into `D:\Projects\Articulate\_electron_cache\`.
   - SHA-256 verified against `desktop/node_modules/electron/checksums.json`:
     - Expected: `995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3`
     - Actual:   `995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3`
   - Extracted into `desktop/node_modules/electron/dist` (`path.txt` = `electron.exe`).
   - Verified built-in **`node:sqlite` (`DatabaseSync` with `STRICT` tables)** natively in **Electron `45.8.2` / Node `24.24.0` / ABI `150`**.
2. **Two-stage speech pipeline implemented & benchmarked:**
   - Stage 1: `speech/whisper-vad-speech-segments.exe` (Silero v6.2.0) detects exact original-time speech regions (~27–39 ms) and short-circuits silent audio (`asrMs: 0`, silent WAV dropped from ~280–378 ms to **117 ms**).
   - Stage 2: `speech/whisper-cli.exe` runs **WITHOUT `--vad`** using `-ojf` to preserve original-time token offsets; `snapWordsToVad()` snaps only words smeared into leading/internal/trailing silence onto Silero's speech boundaries (`alignment: 'vad-snapped' | 'original-time' | 'segment-fallback' | 'silent'`).
   - Note: `-dtw base.en` was tested on `whisper.cpp b5907` and emitted `t_dtw: -1` in `-ojf` output, so we did **not** rely on it.

---

## 2. Two-Stage Speech Benchmark Results

| Clip | Mode | Latency (ms) | Words | First word start (s) | Last word end (s) | Drift vs expected |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `jfk.wav` (11.0s) | single-stage `--vad` | 1,121 | 22 | 0.01 | 8.34 | **-2.28s** |
| `jfk.wav` (11.0s) | **two-stage (VAD gate + non-VAD)** | 1,228 | 22 | **0.32** | **10.62** | **~0.00s** |
| `multi-pause` (16.0s: 1.5s lead + 2.5s mid + 1.0s tail) | single-stage `--vad` | 1,236 | 22 | 0.04 | 8.38 | **-6.10s** |
| `multi-pause` (16.0s) | **two-stage (VAD gate + non-VAD)** | 1,275 | 22 | **1.79** | **14.48** | **~0.03s start / 0.12s end** |

*Observed tradeoff:* +40–107 ms CPU overhead on spoken clips in exchange for eliminating **2.28s–6.10s** of word-timestamp drift (and faster silent-clip detection).

---

## 3. Files Added / Updated in Block 2

| Path | Action | Summary |
| --- | --- | --- |
| `desktop/speechPipeline.cjs` | Created | Shared two-stage Silero VAD + non-VAD Whisper `-ojf` pipeline, BPE lexical word grouper, `snapWordsToVad`, strict JSON validation (returns `502` on malformed output) |
| `desktop/speech-benchmark.cjs` | Created | Multi-pause & JFK alignment benchmark comparing single-stage `--vad` vs two-stage |
| `desktop/speechPipeline.check.cjs` | Created | Tests malformed JSON, BPE grouping, `snapWordsToVad`, VAD centiseconds parser, and Electron protocol security helpers |
| `desktop/src/speechMetrics.ts` | Created | Pure TS engine: `computeRates` (overall + articulation WPM), `classifyPauses` (`leading`/`trailing`/`micro`/`medium`/`long`), `detectFillers` (`filled-pause` vs `discourse-marker`), `detectRepetitions` (word + bigram), `computeRollingWpm`, `analyzePitchContour` (`pitchy`) |
| `desktop/speechMetrics.test.ts` | Created | 9 Vitest reliability tests covering every metric |
| `desktop/src/exportBundle.ts` | Created | Portable versioned JSON+base64 export/import bundle validated with `zod` and SHA-256 checksums |
| `desktop/exportBundle.test.ts` | Created | 3 Vitest tests covering round-trip, tampered checksum, wrong version, duplicate ID, out-of-bounds pause |
| `desktop/electron/protocol.cjs` | Created | `app://` path-containment resolver, `articulate-media://` HTTP byte-range parser, CSP header, outbound URL allowlist |
| `desktop/electron/preload.cjs` | Created | Minimal `contextBridge` API (`window.articulate`) — zero Node/fs/shell exposure |
| `desktop/electron/main.cjs` | Created | Hardened Electron main process (`contextIsolation`, `sandbox`, `nodeIntegration: false`, outbound blocker, permission handler, `app://` + `articulate-media://` with `206` Range + CORS for `app://articulate`, SQLite & speech IPC, isolated smoke hook) |
| `desktop/src/store.ts` | Updated | Unified `library()` + `analyzeViaBridgeOrHttp()` transparently using Electron IPC or browser IndexedDB fallback |
| `desktop/src/audio.ts` | Updated | Wired `pitchy` contour stats (`pitchIqrHz`, `pitchRangeSemitones`) while preserving existing median `pitchHz` & tests |
| `desktop/src/Review.tsx` & `review.css` | Updated | Interactive inline word-timed transcript with playback highlighting & click-to-seek, filler/repeat indicators, pause kind badges, rolling WPM sparkline, pitch range (p5–p95), honest acoustic-estimate copy |
| `desktop/src/app.tsx` | Updated | Wired `analyzeViaBridgeOrHttp`, persisted `words`/`alignment`/`pitchIqrHz`/`pitchRangeSemitones`, added Library **Export backup** / **Import backup**, guarded delayed deletion against switched active take |
| `desktop/server.cjs` | Updated | Reuses `speechPipeline.cjs` (same loopback/origin/header/CSP/12 MiB protections) |
| `desktop/server.test.cjs` | Updated | Silent WAV assertion checks `text === ''`, `segments === []`, `words === []`, `alignment === 'silent'` |
| `desktop/retry-check.cjs` | Updated | Added `--slow-delete` mode testing delayed deletion while switching to an unsaved draft |
| `desktop/cycle.cjs` | Updated | Expanded from 6 to **12 automated gates** |

---

## 4. Verification Results (All Green)

### Full `node desktop/cycle.cjs` — **12/12 PASS (68s)**
1. `Type check` (`tsc --noEmit`) — **PASS**
2. `Audio, metrics, bundle and storage` (Vitest: 4 files, **21/21 tests**) — **PASS** (`444ms`)
3. `Speech pipeline and Electron protocol` (**6/6 tests**) — **PASS** (`105ms`)
4. `File-backed SQLite store` (**1/1 suite**) — **PASS** (`41ms`)
5. `Offline speech service` (`server.test.cjs`, **5/5 tests**) — **PASS** (`1.59s`; JFK `1.27s`, silent `117ms`)
6. `Two-stage speech benchmark` — **PASS** (`JFK drift fixed: 2.28s`, `Multi-pause drift fixed: 6.10s`)
7. `Production bundle` (`vite build`) — **PASS** (`462ms`)
8. `Practice, retry and library` (`ui-check.cjs`) — **PASS**
9. `Video, pose and denied access` (`ui-check.cjs --video`) — **PASS** (CSP blocked `odml.pa.googleapis.com`)
10. `Multi-take, setup and edited sample` (`retry-check.cjs`) — **PASS**
11. `Delayed save draft safety` (`retry-check.cjs --slow-save`) — **PASS**
12. `Delayed delete draft safety` (`retry-check.cjs --slow-delete`) — **PASS**

### Real Electron `45.8.2` E2E Smoke Test — **PASS**
- Caught and fixed one real cross-scheme bug during testing: `articulate-media://` needed `corsEnabled: true` + `Access-Control-Allow-Origin: app://articulate` for `fetch()` range requests from `app://articulate`.
- Verified after fix:
  - `electron`: **`45.8.2`**, `node`: **`24.24.0`**, `abi`: **`150`**
  - `bridgeOk`: `true`, `nodeHidden`: `true`, `heading`: `"Practice studio"`
  - `blockedExternal`: `true` (`https://example.invalid/` rejected)
  - `saveTake` → `listTakes` (`savedCount: 1`) → `updateNote` (`revision: 2`) → stale revision rejected (`stale_or_missing`) → `articulate-media://` Range `bytes=0-3` (**HTTP `206`, `rangeLen: 4`**) → `deleteTake` (`afterDeleteCount: 0`)

---

## 5. Completed vs Pending Features

### Completed (Blocks 1 & 2)
- [x] P0 delayed IndexedDB save safety & P1 delayed delete safety
- [x] P1 retry setup preservation & edited sample accessibility
- [x] P1 multi-take regression tests (`retry-check.cjs`, `--slow-save`, `--slow-delete`)
- [x] Electron `45.8.2` verified runtime + hardened main/preload/custom protocols (`app://`, `articulate-media://`) + outbound blocker
- [x] File-backed SQLite v1 store (`node:sqlite`, WAL, strict schema, triggers, optimistic revisions, staged atomic media, pending unlink queue)
- [x] Portable `zod` + SHA-256 export/import bundle + Library UI controls
- [x] Browser preview fallback preserved intact (`server.cjs` + IndexedDB)
- [x] Two-stage Silero VAD gate + non-VAD Whisper `-ojf` pipeline with `snapWordsToVad` & multi-pause benchmark
- [x] Word-level timestamps, inline interactive highlighting & click-to-seek (with segment fallback)
- [x] Filler detection (`filled-pause` vs `discourse-marker`), repetition detection (word + bigram), pause classification (`leading`/`trailing`/`micro`/`medium`/`long`)
- [x] Overall WPM, articulation rate, rolling WPM sparkline, `pitchy` pitch range (p5–p95) & IQR

### Pending (Blocks 3–5)
- [ ] **Annotated real-speech filler & timing validation** (real recordings containing *"um"/"uh"/"like"* + multiple pauses; evaluate optional Whisper `--prompt` carefully for false positives vs recall)
- [ ] **Electron UI polish & interactive desktop test** (dedicated `Start-Articulate-Desktop.cmd` launcher, Electron Playwright E2E recording/playback/import, packaging config with `electron-builder` NSIS installer)
- [ ] **Phase 3 — AI coaching & RTX 5050 local LLM evaluation** (personalized feedback, grammar/vocab diffs, interview simulator, impromptu challenges, benchmark Qwen 2.5 3B/7B / Llama 3.2 3B / Gemma 3 4B + GPU `whisper.cpp`)
- [ ] **Phase 4 — Visual communication** (cache `PoseLandmarker`/`FaceLandmarker`, posture tilt, head movement stability, gesture activity — non-psychological only)
- [ ] **Phase 5 — Production quality** (`@axe-core/playwright` accessibility gate in `cycle.cjs`, Web Worker audio decode, `wavesurfer.js` region view evaluation, Windows installer, clean-machine offline test, regenerate `SHA256.json`)
- [ ] **Real-device testing** (physical mic/camera, varied background noise, shoulder framing with speaker consent)
