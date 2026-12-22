# Articulate Block 3 | Native Windows preview

22 December 2026, 18:30–20:17 IST. Accepted for local preview. Distribution approval remains open.

## Outcome

Run `Start-Articulate-Desktop.cmd` for the optimized Rust and Tauri build. The existing Electron app is available with `--electron` and the browser app with `--browser` or `Start-Articulate.cmd`. The three libraries are separate. Use Library export and import for a deliberate transfer. No personal library was opened, changed or migrated during this block.

## Recovery and ownership

The normal Windows sandbox failed before process creation with `helper_unknown_error: setup refresh had errors`. Approved Windows commands ran as nikhi and file edits were verified by readback and compilation. The project folder belongs to nikhi and the original unborn `.git` belongs to CodexSandboxOffline. Git refused the ownership mismatch. After inspecting the local configuration and hooks, I used `git -c safe.directory=D:/Projects/Articulate` for operations on this checkout only. This leaves Windows ownership, ACLs, sandbox protections and global trust unchanged. Plain Git under nikhi can still refuse the checkout.

Commit `53a7448da0ef6f1c8cbdf48520f9441957c8ff68` captured 54 source, test, configuration, notice and documentation files, including the original NEXT.md, before the first cycle. Models, binaries, recordings, dependencies, QA evidence, local credentials, caches and build outputs were excluded. Use `git -c safe.directory=D:/Projects/Articulate show 53a7448:NEXT.md` to read the previous checkpoint. Block 3 changes are in the working tree. Preserve new files as well as tracked diffs when transferring them.

## Recovery of the pending patch

The lead recovered the original multiline diff from `qa/Block3-preflight.json`, record `ev_6cabb76b…`, field `parameters.question`. Git checked the seven paths using the checkout’s line-ending handling. The candidate tests landed first. The old SQLite store failed the added word assertion because it omitted the lexical word and lost probability. The implementation then passed the disk and renderer tests.

The initial save now adopts the returned database ID and revision. Compare-and-set edits advance with SQL `RETURNING`. A competing edit leaves the rejected text available to copy. Delayed acknowledgements update only matching drafts. A follow-up browser reproduction found a success message still appeared for newer unsubmitted text. The corrected UI distinguishes earlier saved text from pending edits. The expanded slow-save test verifies the newer note survives a second save and reload. The SQLite adapter reconstructs lexical words, display text, probability and seconds from v1 spans.

## Native migration

- GPT-6.3 Astra owned integration, the seven-file patch, the native implementation, build settings and review. GPT-6.2 Sol added `desktop/electron-save.check.cjs`. GPT-6 Luna contributed `desktop/sqlite-store/legacy-fixture.cjs` and `desktop/src-tauri/tests/legacy.rs`. Review corrected source-ID versus stored-ID lookups, a missing required fixture field, cross-process reopen assertions and cleanup. The lead reran all acceptance checks.
- The React bundle is shared. Tauri restricts its main window to local commands for SQLite, media and speech. Rust uses the existing v1 SQL, validates WAVs, runs the original local Silero and Whisper executables with fixed arguments, and handles timeout, cancellation and cleanup. See [ARCHITECTURE.md](../ARCHITECTURE.md).
- Rust 1.100.1 stable x86_64 MSVC, Cargo 1.100.1, rustfmt 1.11.0, Clippy 0.1.100, Tauri CLI and crate 2.13.1, tauri-build 2.8.1 and rusqlite 0.44.0 were verified. Rustup was checked against its official SHA-256 and the Microsoft bootstrapper had a valid Microsoft Corporation signature. Rust tools and caches are local to D. Visual Studio Build Tools 2022 were installed in `D:\Tools\ArticulateBuildTools`, with MSVC 14.44.35207 and Windows SDK 10.0.26100.0. WebView2 158.0.4370.61 was present. No manual installation remains on this machine.
- The initial dependency-fetch PowerShell wrapper stalled after Cargo exited. I stopped that wrapper only. A separate locked offline fetch, compilation and the full offline native check succeeded. See [RUST-MIGRATION.md](../RUST-MIGRATION.md) for setup.

## Executed checks

| Check | Result |
| --- | --- |
| `node desktop/cycle.cjs` before application edits | 12/12, including 21 Vitest cases |
| Same runner after the candidate and after native integration | 12/12 both times. The final run included 27 Vitest, 6 speech and protocol, 1 disk suite, 5 server tests, alignment, typecheck, build, browser workflows, simulated devices, denied access, retry, delayed edits and deletes. |
| Electron built-in smoke with isolated userData and smoke output | Electron 45.8.2, Node 24.24.0, ABI 150. Preload isolation, external blocking, IPC, stale rejection, four-byte HTTP 206 and deletion passed. |
| `node desktop/electron-save.check.cjs` | One database row, revisions 1–3, competing revision 4, stale draft retained, reload, timed seek, playback, backup export, delete and import passed. The test uses native download handling to avoid a Playwright interception conflict. |
| `node desktop/sqlite-store/legacy-fixture.cjs` | Synthetic Node fixture passed. |
| `desktop\Native-Check.cmd` | Passed. TypeScript, Vite, Node fixture, rustfmt, Clippy with warnings denied, 5 Rust tests, locked offline optimized build and clean-copy WebView2 test. |
| Rust and Node v1 interoperability | Both directions passed, including duplicate source recognition, concurrent revision conflict, span boundaries, media, reopen, unlink queue, rollback and refusal of unsupported databases. |
| `node desktop/tauri.check.cjs --release` | Clean path containing spaces, scoped IPC, malformed requests, real local speech, busy and cancel, stale notes, reload, timed playback, backup restore and deletion passed. |
| `node checks/verify.cjs --files-only` | Fails at NEXT.md. The rollback copy already differed from the original transfer manifest. All 137 listed checks, runtime, model and offline-cache entries matched independently. No manifest rewrite. |

## Timing comparison

Single local CPU observations. Different runs and machine load limit speed comparisons.

| Fixture | Node two-stage | Rust two-stage | Words in each | First start and last end in both |
| --- | ---: | ---: | ---: | --- |
| Public JFK, 11 s | 1,277 ms | 1,433 ms | 22 | 0.32–10.62 s |
| Synthetic multi-pause, 16 s | 1,306 ms | 1,367 ms | 22 | 1.79–14.48 s |

The old single-stage benchmark ended at 8.34 s and 8.38 s respectively. The native tests also checked silent PCM, malformed input, and cancellation. No private audio, transcripts or diagnostics were used.

## Release decision

The optimized executable is `desktop/src-tauri/target/release/articulate.exe`. Its SHA-256 was `5784a61c245226eed4bdfd8ac0df842acbd144a61e0c7731d7a37e03e7985ad4` at verification. Copied speech binaries and models matched the originals. Keep both resource directories beside the executable.

The clean-copy check ran on this Windows machine. A fresh Windows installation, user-consented physical microphone and camera checks, and signed installer validation remain unverified. The desktop library still eagerly hydrates media and caps each listing at 500 takes. Test with synthetic large libraries before distribution. Leave the original transfer manifest intact until a separate reviewed release is assembled.
