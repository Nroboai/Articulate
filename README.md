<div align="center">
  <a href="https://github.com/Nroboai/articulate">
    <img src="assets/logo.svg" alt="Articulate Logo" width="84" height="84">
  </a>

  <h1 align="center">Articulate</h1>

  <p align="center">
    <strong>A private, offline-first Windows speaking practice studio powered by local Whisper, Silero VAD, and Tauri 2.</strong>
    <br />
    Record, review, measure pace &amp; pauses, and retry — with zero cloud uploads and zero accounts.
    <br />
    <br />
    <a href="#getting-started"><strong>Get Started »</strong></a>
    &nbsp;·&nbsp;
    <a href="docs/ARCHITECTURE.md">Architecture</a>
    &nbsp;·&nbsp;
    <a href="https://github.com/Nroboai/articulate/issues/new?template=bug_report.md">Report Bug</a>
    &nbsp;·&nbsp;
    <a href="https://github.com/Nroboai/articulate/issues/new?template=feature_request.md">Request Feature</a>
  </p>

  <p align="center">
    <a href="https://github.com/Nroboai/articulate/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Nroboai/articulate/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI" alt="CI Status"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-d5f78b?style=for-the-badge&labelColor=164e40" alt="MIT License"></a>
    <img src="https://img.shields.io/badge/Platform-Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows">
    <img src="https://img.shields.io/badge/Tauri-2.13-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri 2">
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React 19">
    <img src="https://img.shields.io/badge/Rust-MSVC-DEA584?style=for-the-badge&logo=rust&logoColor=black" alt="Rust">
  </p>

  <p align="center">
    <img src="assets/preview-desktop.png" alt="Articulate review workspace showing the public JFK sample waveform, transcript, metrics, coaching prompt, and notes" width="900">
    <br />
    <sub>Review screen rendered using the public John F. Kennedy sample clip (<code>jfk.wav</code>). No personal audio or cloud services used.</sub>
  </p>
</div>

---

<!-- TABLE OF CONTENTS -->
<details>
  <summary><strong>Table of Contents</strong></summary>
  <ol>
    <li><a href="#why-articulate">Why Articulate?</a></li>
    <li><a href="#features">Features</a></li>
    <li><a href="#architecture">Architecture &amp; Hosts</a></li>
    <li><a href="#built-with">Built With</a></li>
    <li><a href="#getting-started">Getting Started</a></li>
    <li><a href="#project-structure">Project Structure</a></li>
    <li><a href="#benchmarks">Local Speech Benchmarks</a></li>
    <li><a href="#privacy--limitations">Privacy &amp; Limitations</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license--credits">License &amp; Credits</a></li>
  </ol>
</details>

---

## Why Articulate?

Practicing a pitch, interview answer, or talk shouldn't mean uploading your voice or webcam recordings to a third-party server. **Articulate** runs completely on your Windows PC:

- **100% local speech analysis** using `whisper.cpp` (`base.en`) and **Silero VAD v6.2.0** on CPU.
- **No accounts, no telemetry, strict CSP** blocking outbound connections across all three hosts.
- **Deliberate practice loop:** pick a prompt, record 30s–3m, inspect word-aligned pauses and metrics, write one thing to change, and run a focused **20-second retry**.

---

## Features

| Area | What you get |
| --- | --- |
| **Practice Decks** | 20 curated prompts across 4 decks (*Everyday*, *Interview*, *Pitch*, *Explain*), plus custom prompts |
| **Audio & Video Capture** | Record 30s–3m in audio or video, import audio clips under 32 MB, or try the built-in JFK sample |
| **Interactive Review** | WaveSurfer.js waveform player, click-to-seek VAD-aligned transcript words, and clickable pause markers (`micro` / `medium` / `long` / `leading` / `trailing`) |
| **Speech Metrics** | Pace (WPM), articulation rate, detected pauses, longest pause, voiced time, estimated pitch & range (semitones via `pitchy`), filled pauses / discourse markers, immediate repeats, and rolling WPM chart |
| **Video & Framing** | Listen-only mode, watch-muted mode, and optional on-device MediaPipe shoulder-framing check on a selected still frame |
| **Retry & Coaching** | Rule-based *"Try this next"* suggestion, 20-second retry flow, and side-by-side comparison against your previous take |
| **Local Library** | SQLite v1 (Tauri/Electron) or IndexedDB (browser) storage with optimistic revision checking (`RETURNING`), search, deletion, and backup export/import |

---

## Architecture

One shared **React + TypeScript** frontend (`desktop/dist`) runs identically inside three isolated Windows hosts. Both desktop shells share the exact same **SQLite v1 schema** (`desktop/sqlite-store/schema-v1.sql`) and binary backup format.

```mermaid
flowchart LR
    UI["React 19 + TypeScript UI<br/>(WaveSurfer, Pitchy, MediaPipe)"]

    subgraph Hosts["Isolated Local Hosts"]
        Tauri["Tauri 2 (Rust)<br/>WebView2 + 7 scoped IPC cmds"]
        Electron["Electron<br/>Sandboxed preload bridge"]
        Browser["Browser Preview<br/>127.0.0.1:4317 loopback"]
    end

    subgraph Engine["Local On-Device Pipeline"]
        VAD["Silero VAD v6.2.0<br/>Silence gating"]
        Whisper["whisper.cpp (base.en)<br/>Word timestamps"]
        DB["SQLite v1 / IndexedDB<br/>Local library & media"]
    end

    UI --> Tauri & Electron & Browser
    Tauri & Electron & Browser --> VAD --> Whisper
    Tauri & Electron --> DB
```

| Host | Launch Command | UI Origin | Storage |
| --- | --- | --- | --- |
| **Tauri 2 (Recommended)** | `Start-Articulate-Desktop.cmd` | `http://tauri.localhost` | SQLite v1 in `%LOCALAPPDATA%\studio.articulate.practice\library` |
| **Electron** | `Start-Articulate-Desktop.cmd --electron` | `app://articulate` | SQLite v1 under Electron `userData\library` |
| **Browser Preview** | `Start-Articulate.cmd` or `--browser` | `http://127.0.0.1:4317` | IndexedDB for that origin & profile |

> **Note:** Each host keeps a separate library. Use **Export backup** → **Import backup** inside **Library** to move takes between hosts. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for deep-dive details on binary framing, revision locking, and security boundaries.

---

## Built With

- **Desktop & Backend:** [Tauri 2](https://v2.tauri.app/) · [Rust](https://www.rust-lang.org/) · [rusqlite](https://github.com/rusqlite/rusqlite) · [Electron](https://www.electronjs.org/) · [Node.js](https://nodejs.org/)
- **Frontend:** [React 19](https://react.dev/) · [TypeScript](https://www.typescriptlang.org/) · [Vite](https://vite.dev/) · [Tailwind CSS 4](https://tailwindcss.com/) · [Lucide Icons](https://lucide.dev/) · [Zod](https://zod.dev/)
- **Audio, Speech & Vision:** [whisper.cpp](https://github.com/ggml-org/whisper.cpp) · [Silero VAD](https://github.com/snakers4/silero-vad) · [WaveSurfer.js](https://wavesurfer.xyz/) · [Pitchy](https://github.com/ianprime0509/pitchy) · [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/guide)
- **Testing & QA:** [Vitest](https://vitest.dev/) · [Playwright](https://playwright.dev/) · [axe-core](https://github.com/dequelabs/axe-core)

---

## Getting Started

> **Important:** Speech binaries (`speech/`), model weights (`models/`), build artifacts (`target/`, `dist/`), and offline caches are intentionally excluded from Git. Download the pinned upstream binaries and models listed in [docs/SOURCES.md](docs/SOURCES.md) before running local transcription.

### Prerequisites

- **Windows 10 / 11** (64-bit) with WebView2 runtime
- **Node.js 22+** (verified locally with Node 24/26)
- **For building Tauri 2 / Rust from source:**
  - [Rustup for Windows](https://rust-lang.org/tools/install/) (toolchain pinned in `desktop/src-tauri/rust-toolchain.toml`)
  - [Microsoft C++ Build Tools](https://aka.ms/vs/17/release/vs_BuildTools.exe) (x64/x86 toolset + Windows 11 SDK)
  - See [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/) and [docs/RUST-MIGRATION.md](docs/RUST-MIGRATION.md)

### Installation

1. **Clone the repository:**
   ```powershell
   git clone https://github.com/Nroboai/articulate.git
   cd articulate
   ```

2. **Install frontend dependencies:**
   ```powershell
   cd desktop
   npm ci --ignore-scripts
   ```

3. **Supply local speech binaries & models (required for transcription):**
   Place the pinned files from [docs/SOURCES.md](docs/SOURCES.md) into:
   - `speech/` (`whisper-cli.exe`, `whisper-vad-speech-segments.exe`, `*.dll`, `LICENSE.txt`)
   - `models/` (`ggml-base.en.bin`, `ggml-silero-v6.2.0.bin`, `pose_landmarker_lite.task`)

4. **Run checks & build the UI:**
   ```powershell
   npm run typecheck
   npx vitest run --exclude server.test.cjs
   npm run build
   ```

5. **Launch Articulate:**
   - **Native Tauri 2 build:** `Start-Articulate-Desktop.cmd` (or build with `desktop\Native-Check.cmd`)
   - **Electron shell:** `Start-Articulate-Desktop.cmd --electron`
   - **Browser preview:** `Start-Articulate.cmd` → opens `http://127.0.0.1:4317`

### Developer Verification

Run from the repository root in Windows PowerShell:

```powershell
# Full frontend, SQLite, speech, and Playwright quality gate
node desktop/cycle.cjs

# Electron save / revision conflict / backup check
node desktop/electron-save.check.cjs

# Rust formatting, Clippy, unit tests, release build, and WebView2 smoke test
.\desktop\Native-Check.cmd
```

---

## Project Structure

```text
Articulate/
├── .github/                  # Issue templates, PR template, and CI workflow
├── assets/                   # Vector logo and public-sample README preview
├── checks/                   # Transfer integrity verifier (verify.cjs)
├── desktop/
│   ├── electron/             # Sandboxed Electron main & preload shell
│   ├── public/               # App mark and static assets
│   ├── sqlite-store/         # Shared SQLite v1 schema and Node adapter
│   ├── src/                  # React 19 + TypeScript studio UI & speech metrics
│   ├── src-tauri/            # Rust + Tauri 2 native host & SQLite/speech pipeline
│   ├── cycle.cjs             # Automated multi-gate quality runner
│   └── server.cjs            # Loopback-only browser preview server
├── docs/
│   ├── ARCHITECTURE.md       # Hosts, persistence, native IPC, and security design
│   ├── RUST-MIGRATION.md     # Rust/Tauri 2 build setup and reproducibility guide
│   ├── SOURCES.md            # Pinned upstream binaries, models, and checksums
│   └── reports/              # Development audits, block reports, and checkpoints
├── Start-Articulate-Desktop.cmd
├── Start-Articulate.cmd
├── Developer-Setup.cmd
├── CHANGELOG.md
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md
├── SECURITY.md
├── THIRD-PARTY.txt
└── LICENSE
```

---

## Benchmarks

Single-machine local CPU observations comparing the two-stage Silero VAD + Whisper `base.en` pipelines (from [docs/reports/BLOCK3-REPORT.md](docs/reports/BLOCK3-REPORT.md)):

| Fixture | Node Two-Stage | Rust Two-Stage | Words | Aligned Range |
| --- | ---: | ---: | ---: | ---: |
| Public JFK (`11 s`) | `1,277 ms` | `1,433 ms` | `22` | `0.32–10.62 s` |
| Synthetic multi-pause (`16 s`) | `1,306 ms` | `1,367 ms` | `22` | `1.79–14.48 s` |

---

## Privacy & Limitations

- **On-device processing:** Audio is normalized to mono 16 kHz PCM16, gated with Silero VAD, and processed via temporary per-request directories removed on completion.
- **Unencrypted local storage:** SQLite/IndexedDB libraries and exported backups are unencrypted on disk. Keep backups private and never commit them to Git.
- **Estimation caveats:** Pace, pitch, and pauses are estimates; Whisper may miss fillers, accents, or proper nouns; coaching suggestions are rule-based; framing checks apply only to the selected still frame.
- **Preview status:** Tested with public/synthetic inputs on Windows. Fresh-machine installer signing, physical mic/camera acceptance runs, and paginated loading beyond 500 library entries remain open roadmap items.

---

## Roadmap

- [x] React 19 + TypeScript speaking studio with waveform review & metrics
- [x] Two-stage Silero VAD + Whisper `base.en` local speech pipeline
- [x] Sandboxed Electron host with SQLite v1 persistence
- [x] Native Rust + Tauri 2 Windows host sharing UI & SQLite v1 schema
- [x] Optimistic revision locking (`RETURNING`) & backup export/import
- [ ] Paginated library & lazy media loading beyond 500 takes
- [ ] Signed Windows installer & clean-machine release verification
- [ ] User-consented physical microphone & camera test pass

See the [open issues](https://github.com/Nroboai/articulate/issues) for proposed enhancements and known limitations.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request.

1. Fork the project
2. Create your feature branch (`git checkout -b feat/amazing-feature`)
3. Commit your changes (`git commit -m "feat: add amazing feature"`)
4. Push to the branch (`git push origin feat/amazing-feature`)
5. Open a Pull Request

For security or privacy concerns, see [SECURITY.md](SECURITY.md).

---

## License & Credits

Distributed under the **MIT License**. See [LICENSE](LICENSE) for details.

Upstream model, runtime, and sample attributions are listed in [docs/SOURCES.md](docs/SOURCES.md) and [THIRD-PARTY.txt](THIRD-PARTY.txt).

<div align="center">
  <sub>If Articulate helps you practice speaking with confidence, consider giving the repo a ⭐</sub>
</div>
