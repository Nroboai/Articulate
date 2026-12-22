# Changelog

All notable changes to **Articulate** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-22

### Added
- Native **Rust + Tauri 2** Windows desktop host (`desktop/src-tauri`) sharing the exact React bundle and SQLite v1 schema with Electron.
- Scoped native IPC boundary with binary framing, WAV validation, cancellation, timeouts, and per-request temporary directory cleanup.
- Unified launcher (`Start-Articulate-Desktop.cmd`) supporting native Tauri 2, `--electron`, and `--browser`.
- Legacy cross-process SQLite v1 interoperability checks (`desktop/sqlite-store/legacy-fixture.cjs`, `desktop/src-tauri/tests/legacy.rs`).
- Electron save/revision/backup verification script (`desktop/electron-save.check.cjs`).
- Repository polish: `README.md`, `LICENSE` (MIT), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.github/` issue & PR templates, CI workflow, and organized `docs/` directory.

### Fixed
- SQLite adapter now reconstructs lexical words, display text, probabilities, and timestamps accurately from v1 word spans.
- Initial save adopts the stored database ID and revision atomically; concurrent edits preserve rejected drafts with SQL `RETURNING` compare-and-set.
- Slow-save acknowledgement UI distinguishes previously saved text from pending draft edits.

## [0.2.0] - 2026-12-21

### Added
- Sandboxed Electron desktop shell (`desktop/electron`) with SQLite v1 persistence and preload IPC bridge.
- Two-stage local speech pipeline combining Silero VAD v6.2.0 gating with Whisper `base.en` transcription and VAD-aligned word timestamps.
- Automated multi-gate quality runner (`desktop/cycle.cjs`) covering typecheck, Vitest, SQLite, Playwright UI, simulated media, retry, and draft safety checks.

## [0.1.0] - 2026-12-21

### Added
- React 19 + TypeScript + Vite speaking practice studio with waveform review, pace/articulation/pause/pitch/filler metrics, rule-based coaching, 20 practice prompts across 4 decks, optional MediaPipe framing check, and IndexedDB library.
- Localhost loopback server (`desktop/server.cjs`) with strict CSP and request validation.
