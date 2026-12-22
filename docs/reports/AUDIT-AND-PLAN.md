# Articulate — Architecture Audit & Phased Migration Plan

**Date:** 21 December 2026 (IST)  
**Project root:** `D:\Projects\Articulate` (copied verbatim from `C:\Users\nikhi\Documents\Codex\2026-12-20\new-chat-11\outputs\Articulate`; `182 packaged files verified` via `node checks/verify.cjs --files-only`)  
**Role:** Independent engineering & architecture agent alongside Codex (`GPT-6.3 Astra` lead)  
**Status:** Read-only audit complete — **zero existing files modified**.

---

## 1. Environment & Verified Baseline

| Item | Observed value |
| --- | --- |
| CPU | AMD Ryzen 7 260 w/ Radeon 780M Graphics |
| RAM | 15.3 GB |
| GPU | NVIDIA GeForce RTX 5050 Laptop GPU — 8,151 MiB VRAM (7,310 MiB free), Driver `621.40` |
| Disk free | `D:` 274 GB free (`C:` 16.2 GB free — keep models, caches & builds on `D:`) |
| Runtimes | Node `v26.13.1`, npm `11.20.0`, Python `3.14.5`, git `2.54.0.windows.1` |
| Browser (QA) | Brave present at `C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe` |
| Local AI tools | `ollama`, `nvcc`, `cmake`, `ffmpeg` not currently on `PATH` |
| Project size | 263.47 MB (`models` 147.46 MB, `offline` 69 MB, `desktop` 33.77 MB, `speech` 11.51 MB, `checks` 0.34 MB) |
| Server test rerun | **`node --test server.test.cjs` — 5/5 PASS (1.78s)** (`jfk.wav` transcribed in 1.35s on CPU; silent WAV returned `{ text: "", segments: [] }` in 0.28s) |

> **Untested in this pass:** `npm.cmd run typecheck`, Vitest unit tests, `npm.cmd run build`, and `ui-check.cjs` were not re-run yet because `desktop/node_modules` is not installed yet in `D:\Projects\Articulate\desktop` (run `Developer-Setup.cmd` offline once approved).

---

## 2. Current Prototype Architecture Audit

### What Already Works Well (Preserve — Do Not Rebuild)
- **Strict local loopback & CSP (`desktop/server.cjs`):** Binds strictly to `127.0.0.1`, validates `Host`, `Origin`, and `X-Articulate: 1`, blocks traversal/symlinks via `realpath`, applies strict CSP (`connect-src 'self'`, `frame-ancestors 'none'`, `script-src 'self' 'wasm-unsafe-eval'`), bounds uploads at 12 MiB, serializes inference (`429` when busy), runs `whisper-cli.exe` via `execFile` without a shell, cleans temp dirs in `finally`.
- **Resampling, WAV encoding & noise gating (`desktop/src/audio.ts`):** Clean overlap-averaged stereo-to-mono 16 kHz PCM encoder, steady-noise gate with periodicity check, guaranteed `AudioContext.close()` in `finally`. Covered by 6 Vitest cases (`desktop/audio.test.ts`).
- **Capture lifecycle (`desktop/src/Recorder.tsx`):** Deliberate-action `getUserMedia`, track cleanup on cancel/error/unmount, disconnect detection (`track.onended`), live RMS level meter, graceful error recovery UI.
- **Offline model assets:**
  - `speech/whisper-cli.exe` (`whisper.cpp` b5907 CPU build) + `whisper-vad-speech-segments.exe`
  - `models/ggml-base.en.bin` (147.9 MB)
  - `models/ggml-silero-v6.2.0.bin` (885 KB)
  - `models/pose_landmarker_lite.task` (5.78 MB)
  - `desktop/vite.config.mjs` bundles MediaPipe WASM + `pose.task` into `dist/vision/`.
- **Whisper CLI hidden capabilities already present in shipped binary:** Verified via `--help`: `-ojf` (`--output-json-full`), `-dtw MODEL` (token-level timestamps), `-sow` (`--split-on-word`), `-ml N`, `-wt N`, `--prompt` / `--carry-initial-prompt` (critical for preserving fillers like *"um"*, *"uh"*), `-vt` / `-vsd` / `-vspd` / `-vp` VAD controls.

### Concrete Bugs & Edge Cases Found (Source Inspection)
1. **Concurrency abort missing in `desktop/src/app.tsx` (`processAudio`, lines 57–61):** Calling `processAudio()` increments `job.current` and overwrites `pending.current`, **but never aborts the previous `AbortController`**. If a user triggers a second sample/import while the first `/api/analyze` is running, the old request holds the server's `inferenceActive` lock and the new request fails with `429` ("Transcription was unavailable").
2. **`response.once('close')` check in `desktop/server.cjs` (line 177):** Fires on normal response completion as well as client abort; guarding with `if (!response.writableEnded)` avoids unnecessary abort signals after response send completes.
3. **Strict WAV header assumption in `desktop/server.cjs` (`readWav`, line 55):** Checks `audio.readUInt32LE(4) === size - 8` and expects `fmt ` strictly before `data`; valid third-party WAVs with trailing metadata or minor size-field drift are rejected as `400`.
4. **Duplicate `pace()` calculation & total-duration distortion (`app.tsx:13`, `Review.tsx:22–26`):** Duplicated helper; computes WPM against total recording duration (including leading/trailing silence) rather than articulation/voiced duration or rolling windows.
5. **No caching of `PoseLandmarker` (`desktop/src/Framing.tsx:39–45`):** Reloads WASM and `pose.task` model from scratch on **every single click** of *Check framing*.
6. **Untested retry / two-unsaved-takes / cancellation path (`NEXT.md`):** `ui-check.cjs` does not yet cover switching two unsaved takes with distinct notes, cancelling a third attempt, and deleting just one.
7. **`start(t)` mutates setup state on retry (`desktop/src/app.tsx:48–56`):** Retrying overwrites `custom` and `camera` immediately even if the user later cancels before recording.
8. **Duplicate `whisper-cli.exe` error resilience (`desktop/server.cjs:93–94`):** Assumes `result.transcription` is always an array; empty/partial JSON output throws an untyped 500.

### Technical Debt & Missing Features
- **Already pinned/installed in `desktop/package.json` but unused in `src/`:**
  - `electron` (`45.8.2`), `electron-vite` (`6.0.0`) — no `electron/` main/preload shell yet.
  - `wavesurfer.js` (`7.12.12`) + Regions plugin — `Review.tsx` still uses a static 120-bar CSS waveform + `<input type="range">`.
  - `pitchy` (`4.1.0`) — `audio.ts` still uses a hand-rolled YIN estimator sampled every 160 ms producing only a single median `pitchHz`.
  - `zod` (`4.6.7`) — no runtime validation on `/api/analyze` response or storage schema.
  - `@mediapipe/tasks-vision` `FaceLandmarker` — only `PoseLandmarker` (shoulders, single frame) is wired.
  - `tailwindcss` (`4.3.5`) / `@tailwindcss/vite` (`4.3.5`) — CSS is currently hand-authored (`base.css`, `recorder.css`, `review.css`).
  - `@axe-core/playwright` (`4.14.1`) — not yet invoked in `ui-check.cjs`.
- **Storage debt (`desktop/src/store.ts`):** Raw video/audio `Blob`s live in browser IndexedDB (`articulate-practice` v1), tied to the browser profile and port `4317`, unencrypted, non-portable across browsers/desktop shells, and risky for large multi-minute video libraries.
- **Speech intelligence gaps:** No word-level timestamps, no filler-word detection, no repetition/hesitation detection, no rolling WPM curve, no pitch contour/variation, no interactive word highlighting.
- **AI coaching gaps:** Rule-based 4-branch `if` block in `Review.tsx:83–91`; no grammar/vocab feedback, no interview simulator, no AI-generated drill recommendations, no GPU-accelerated inference.
- **Visual communication gaps:** Single paused-frame shoulder midpoint check only; no posture tilt, framing stability over time, head movement tracking, or gesture activity summary.
- **Production/installer gaps:** No Electron build/packaging config (e.g., `electron-builder`), no Windows installer, no automated axe accessibility checks, no regression tests for multi-take switching.

---

## 3. Target Electron + SQLite Architecture (Option B)

> **Key constraint:** Keep the existing `server.cjs` browser-preview path working during migration so Codex's checks and `Start-Articulate.cmd` never break.

```mermaid
flowchart LR
    subgraph Renderer["Electron Renderer (React 19 + TS + Vite)"]
        UI["Practice / Recorder / Review / Library / Progress"]
        WS["WaveSurfer.js + Regions (fillers, pauses, words)"]
        VIS["MediaPipe Pose + Face (cached worker)"]
    end

    subgraph Preload["Secure Preload Bridge (contextIsolation: true, sandbox: true)"]
        API["window.articulate API (typed, zod-validated)"]
    end

    subgraph Main["Electron Main Process (Node)"]
        IPC["Scoped IPC Handlers (no shell, no arbitrary paths)"]
        DB["SQLite (takes, words, pauses, fillers, metrics, sessions, migrations)"]
        MEDIA["Local Media Store (%APPDATA%/Articulate/media/<uuid>.<ext>)"]
        ASR["Local Speech Service (whisper-cli.exe + optional CUDA sidecar)"]
        LLM["Optional Local LLM Adapter (Ollama/llama.cpp on 127.0.0.1)"]
    end

    UI --> WS
    UI --> VIS
    UI <--> API
    API <--> IPC
    IPC --> DB
    IPC --> MEDIA
    IPC --> ASR
    IPC --> LLM
```

### Security & Privacy Invariants for Electron
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- Block all outbound network requests via `session.defaultSession.webRequest.onBeforeRequest` (allow only app origin/custom protocol + explicit opt-in local LLM loopback port if enabled).
- Serve renderer assets from a locked custom protocol (e.g. `app://articulate/...`) or loopback origin — never `file://` with relaxed CORS, never expose filesystem paths or generic shell execution.
- Serve recorded media through a validated custom media protocol (`articulate-media://<take-id>`) with `Range` request support for instant seeking in `<audio>` / `<video>`.
- Explicit permission handler allowing `media` only from the app origin during active user-initiated recording.
- Opt-in local encryption option evaluated in Phase 5; default keeps files strictly inside the user's Windows profile directory with clear Export/Delete controls (including deleting the backing media file on disk!).

### SQLite Storage & Data Migration Plan
- **Engine choice:** First verify whether Electron `45.8.2`'s bundled Node runtime exposes `node:sqlite` (`DatabaseSync`, already used in `media.test.ts` on Node 26.13.1). Using built-in `node:sqlite` avoids native C++ ABI rebuilds (`better-sqlite3`). Fallback if absent in Electron 45: `better-sqlite3` compiled against Electron ABI (or a local Node helper process).
- **Schema v1 (versioned via `PRAGMA user_version` + transactional migrations):**
  - `takes`: `id`, `created_at`, `prompt`, `source` (`mic|video|import|sample`), `duration_sec`, `voiced_sec`, `media_rel_path`, `media_mime`, `media_bytes`, `transcript_text`, `wpm_avg`, `wpm_articulation`, `pitch_median_hz`, `pitch_iqr_hz`, `filler_count`, `pause_count`, `repeat_count`, `note`, `is_sample`, `analysis_version`
  - `segments`: `id`, `take_id` (FK CASCADE), `idx`, `start_sec`, `end_sec`, `text`
  - `words`: `id`, `take_id` (FK CASCADE), `segment_id` (FK CASCADE), `idx`, `word`, `start_sec`, `end_sec`, `probability`, `is_filler`, `filler_kind`, `is_repeat`
  - `pauses`: `id`, `take_id` (FK CASCADE), `start_sec`, `end_sec`, `duration_sec`, `kind` (`internal|leading|trailing`)
  - `metrics_series`: `take_id` (FK CASCADE), `metric` (`wpm|pitch|energy`), `window_start_sec`, `value`
  - `feedback_items`: `id`, `take_id` (FK CASCADE), `source` (`rule|local-llm`), `category`, `severity`, `start_sec`, `end_sec`, `excerpt`, `suggestion`
  - `drills`: `id`, `title`, `category`, `prompt_text`, `target_duration_sec`, `target_wpm_min`, `target_wpm_max`, `is_builtin`
  - `visual_frames`: `id`, `take_id` (FK CASCADE), `timestamp_sec`, `shoulder_midpoint_x`, `shoulder_tilt_deg`, `near_edge`, `head_yaw_deg`, `head_pitch_deg`, `landmark_visibility` (only opt-in geometric observations — **never** psychological labels)
  - `settings`: `key`, `value_json`
- **IndexedDB → SQLite one-time importer:**
  - Read existing takes from `articulate-practice` IndexedDB (if run from browser origin `http://127.0.0.1:4317`, offer a **one-click Export Library Archive** `.zip`/JSON+media bundle in the web preview and **Import Backup** inside Electron).
  - Never delete IndexedDB data automatically during migration — import non-destructively, verify row counts & media sizes, keep original intact until the user confirms.
  - Validate every imported record with `zod` and store media under `%APPDATA%\Articulate\media\<uuid>.<ext>`.

---

## 4. Phased Roadmap

### Phase 1 — Architecture & Desktop Foundation (Current)
1. **Fix existing preview bugs first** (with Codex approval / assigned ownership): abort stale `pending.current` fetch in `app.tsx`, guard `response.writableEnded` in `server.cjs`, add multi-take switch/cancel/delete regression test in `ui-check.cjs`.
2. **Verify `node:sqlite` + offline Electron binary** inside `desktop/` (`Developer-Setup.cmd` offline check; inspect if `electron.exe` is cached or needs one-time download).
3. **Add `electron/` shell** (`main.ts`, `preload.ts`, `protocol.ts`, `db.ts`, `mediaStore.ts`, `electron.vite.config.ts`) sharing `desktop/src/` UI unchanged.
4. **Add repository interface (`TakeStore`)** in `desktop/src/store.ts` with two adapters: `indexedDbStore` (browser preview) and `electronSqlStore` (Electron desktop).
- **Acceptance criteria:** Existing browser preview tests remain green; Electron app launches offline on Windows, records/imports/transcribes/saves/reloads/deletes using SQLite + filesystem media store; all outbound network blocked.

### Phase 2 — Speech Intelligence
1. **Word-level timestamps:** Upgrade `whisper-cli.exe` invocation to `-ojf -dtw base.en -sow` (keep fallback to segment timing if token alignment is absent). Test against `checks/jfk.wav`.
2. **Filler-word detection + reliability suite:** Use optional `--prompt` hint (e.g., preserving *"um, uh, ah, er"*) carefully — benchmark **false positives / precision / recall** on `jfk.wav`, silent WAV, and synthetic/labeled transcripts before enabling by default! Distinguish single fillers (`um`, `uh`, `er`) from contextual discourse markers (`like`, `actually`, `basically`, `so`, `right`, `you know`) and show confidence/context instead of hard verdicts.
3. **Repetition & hesitation detection:** Immediate duplicate words/bigrams, false starts, micro-pauses (0.25–0.7s) vs long pauses (>1.5s), separating leading/trailing silence from internal pauses.
4. **Dynamic speaking speed:** Rolling 5–10s WPM curve + overall vs articulation WPM (excluding pauses >0.5s).
5. **Pitch & vocal variation:** Replace hand-rolled single-median estimator in `audio.ts` with `pitchy` (`McLeod Pitch Method`) frame-by-frame (20–40ms hop) returning contour series, median, interquartile range (IQR), and voiced clarity — labeled honestly as acoustic estimates, never "confidence score".
6. **Interactive transcript & waveform:** Wire `wavesurfer.js` + Regions plugin with synced pause/filler/repeat badges and word-level highlighting on playback.

### Phase 3 — AI Coaching & RTX 5050 Local Model Evaluation
- **Hardware headroom (RTX 5050 Laptop, 8 GB VRAM, 15.3 GB RAM):**
  - **ASR upgrade (GPU):** Evaluate `whisper.cpp` CUDA build (or `faster-whisper` CUDA / `whisper-large-v3-turbo` Q5/FP16 — ~1.5–2 GB VRAM, leaving 5–6 GB free) vs current CPU `base.en` (1.35s for 11s clip). Keep CPU `base.en` as guaranteed fallback!
  - **Local coaching LLM (fits comfortably in 8 GB VRAM at 4-bit quantization):**
    - Candidate 1: **Qwen 2.5 3B / 7B Instruct (Q4_K_M)** (~2.0–4.7 GB VRAM) — strong structured JSON coaching & grammar edits.
    - Candidate 2: **Llama 3.2 3B Instruct (Q4_K_M)** (~2.0 GB VRAM) — fast turnaround on laptop.
    - Candidate 3: **Gemma 3 4B IT (Q4_K_M)** (~2.8 GB VRAM) — strong rewriting/clarity feedback.
  - Benchmark latency, VRAM peak, JSON schema adherence (`zod`), and hallucination rate on non-private fixtures before choosing a default.
- **Coaching features (strictly grounded in transcript + acoustic metrics, zero fabricated claims):**
  - Personalized structured feedback (clarity, conciseness, opening/closing strength, concrete filler/pause tie-backs with timestamps).
  - Grammar & vocabulary suggestions (side-by-side diff, optional rewrite).
  - Interview simulator (role-based follow-up questions driven by user's prior answer).
  - Impromptu speaking challenges (random topic, countdown prep, 60–90s live drill).
  - AI-generated next-drill recommendations tied to tracked trends.
- **Hard rule:** Fully optional, local-first by default, zero paid APIs activated automatically.

### Phase 4 — Visual Communication (Non-Psychological Only)
- Cache `PoseLandmarker` and `FaceLandmarker` instances across frames/takes (fixes `Framing.tsx` reload overhead).
- Sample periodic keyframes (e.g., 1–2 fps) on user request rather than running continuous heavy inference unless enabled.
- Geometric, observable metrics only:
  - Shoulder framing (center offset, edge clipping, shoulder line tilt angle).
  - Head movement stability (yaw/pitch variance, looking away from camera direction estimate).
  - Hand/arm gesture visibility & motion range (when upper body is in frame).
- **Explicit guardrail:** Never produce confidence, truthfulness, anxiety, intelligence, or personality assessments from camera or pitch data.

### Phase 5 — Production Quality & Windows Installer
- **UI/UX polish:** Consistent design system (optionally adopting pinned Tailwind v4 or unifying existing CSS tokens), smooth dark/light contrast compliance, keyboard shortcuts (`Space` play/pause, `J/L` seek, `R` retry, `S` save).
- **Performance:** Offload audio decoding/analysis to a Web Worker; stream/range-load video; lazy-load MediaPipe WASM.
- **Accessibility & privacy audit:** Add `@axe-core/playwright` assertions to `ui-check.cjs`; verify keyboard-only navigation, focus traps in `<dialog>`, live-region announcements, track release on every exit, zero outbound requests in Electron + browser.
- **Regression suite:** TypeScript + Vitest (audio, metrics, fillers, SQLite migrations) + Node server tests + Playwright UI/video/a11y/multi-take tests + Electron E2E smoke test.
- **Windows installer:** Package with `electron-builder` (NSIS per-user installer, no admin required), bundling `speech/`, `models/` (CPU fallback guaranteed; optional GPU pack downloadable on user consent), `dist/vision/`, clean license notices (`THIRD-PARTY.txt`), and zero user recordings/temp files.

---

## 5. Proposed File Ownership (Coordination with Codex / GPT-6.3 Astra)

Per `AGENTS.md`, **one writer per file**; Codex (`GPT-6.3 Astra`) owns shared config, integration, and release decisions.

| Area | Proposed Owner | Files |
| --- | --- | --- |
| Shared config, `package.json`, `WORKFLOW.md`, `NEXT.md`, integration & release | **Codex (`GPT-6.3 Astra`)** | `desktop/package.json`, `desktop/vite.config.mjs`, `WORKFLOW.md`, `NEXT.md`, `electron-builder` config |
| Bug fixes & regression tests (first immediate batch) | **Codex / GPT-6.2 Sol** | `desktop/src/app.tsx`, `desktop/server.cjs`, `desktop/ui-check.cjs` |
| Read-only audit, Electron/SQLite design & Phase 2 speech intelligence prototype (once assigned) | **Antigravity** | `AUDIT-AND-PLAN.md` (new, done), proposed new isolated modules: `desktop/src/speechMetrics.ts`, `desktop/speechMetrics.test.ts`, `desktop/electron/*` (only after lead approval) |

---

## 6. Immediate Recommended Next Action

Before editing shared core files, confirm:
1. Should we run `D:\Projects\Articulate\Developer-Setup.cmd` (offline `npm ci` + `cycle.cjs`) to install `node_modules` from the local cache and capture the full baseline (TypeScript + Vitest + server + build + Playwright UI/video)?
2. Which files are assigned to **Antigravity** vs **Codex (`GPT-6.2 Sol`)** for **Block 1**?
   - Recommended Block 1 split:
     - **Track A (small bugfix gate):** Abort stale fetch in `app.tsx`, guard `writableEnded` in `server.cjs`, add two-unsaved-takes + cancel + delete-one test to `ui-check.cjs`.
     - **Track B (Electron + SQLite spike):** Verify `node:sqlite` availability in Electron `45.8.2` and confirm whether `electron.exe` is in `offline/npm` cache before scaffolding `desktop/electron/`.
3. **Checkpoint prompt for next turn / Codex lead:**
   > Read `D:\Projects\Articulate\AUDIT-AND-PLAN.md` and `AGENTS.md`. Approve file ownership for Block 1. First install `desktop/node_modules` offline and run `node desktop/cycle.cjs` to establish the baseline. Then reproduce and fix: (1) missing `pending.current?.abort()` in `processAudio` (`desktop/src/app.tsx`), (2) `response.writableEnded` guard in `desktop/server.cjs`, and (3) the missing two-unsaved-takes/cancel/delete-one case in `desktop/ui-check.cjs`. Keep external network blocked and leave all original prototype files in `C:\Users\nikhi\Documents\Codex\...` untouched.
