# Articulate review and handoff

This is a resumable work plan for Codex and Antigravity. It does not schedule jobs, log into either product or reset usage limits. A five-hour block is a ceiling for a substantial iteration. Finish earlier when the acceptance checks pass. If a limit interrupts work, save the checkpoint as soon as possible and resume at its first unresolved check when access returns.

## Start a block

Use the latest checkpoint below. When switching tools, open the same project folder or transfer the reviewed source changes and the checkpoint together. Confirm the current files match the handoff before acting. If Antigravity is signed out, Codex can continue independently. Assign Antigravity a new, unclaimed task after sign-in.

**Codex lead prompt**

> Act as the GPT-6.3 Astra engineering lead for Articulate. Read AGENTS.md, README.md and the latest WORKFLOW.md checkpoint. Reproduce the highest-impact unresolved issue in the practice, review and retry flow. Define a measurable acceptance test. Assign disjoint implementation and test work to available lower-cost workers. Keep integration and release decisions yourself. Check the actual changes, rerun tests and try the failure path. Convert the strongest remaining defect into the next narrow prompt. Stop when the agreed checks pass or record a precise handoff at the block boundary.

**Antigravity worker prompt**

> Open the Articulate project root and read AGENTS.md and WORKFLOW.md. Take the role assigned by the Codex lead in the latest checkpoint. If no files are assigned, do a read-only review of the production app with the bundled public speech sample. Check keyboard operation, narrow layouts, denied microphone access and retry after failed analysis. Report the most consequential reproducible defect with steps, expected and observed behavior, likely source path and a regression test proposal. Only edit explicitly assigned files. Return the exact checks you ran and any untested paths to the lead. Use local resources only and never capture personal audio or video.

## Five-hour block

| Elapsed time | Lead action | Evidence to retain |
| --- | --- | --- |
| 0–20 min | Read the last handoff, reproduce the issue and define success. | One failing example and each worker's scope |
| 20–110 min | Run independent worker tasks against agreed interfaces. | Changed paths, targeted checks and results |
| 110–165 min | Review the changes, rebuild and exercise the whole affected flow. | The first failing step or a verified success |
| 165–235 min | Feed observed failures back to workers and retest fixes. | Regression test and before/after result |
| 235–280 min | Check privacy, keyboard access and the production build in a browser. | Tested environment, outcomes and gaps |
| 280–300 min | Save a clean handoff and decide whether another block is needed. | Next action, owner, open risks and reproduction steps |

**Feedback prompt for each correction**

> I reproduced [observed behavior] by [steps]. The expected result is [testable outcome]. Change only [owned files]. Add a test that exposes the failure, make the smallest defensible fix and rerun [command]. Report the before and after results, the cause and any remaining risk.

If the same check fails twice, the lead should reduce it to a smaller example and revisit the interface or assumption before assigning another attempt. If access to a device or external client is unavailable, record that limitation and keep working on independent local checks.

## Verification

Use the README instructions for local setup first. Run these commands from the project root in PowerShell, stopping to inspect any failure before relying on the build.

~~~powershell
Set-Location .\desktop
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
node .\server.cjs --open
~~~

Stop the foreground server with Ctrl+C after testing. Run the focused checks from desktop with `node --test server.test.cjs` and `node .\node_modules\vitest\vitest.mjs run audio.test.ts`.

| Check | Acceptance criterion |
| --- | --- |
| Audio and speech | Synthetic silence, tone and quiet-gap tests pass. The public WAV produces recognizable words and segment times within the clip. |
| Local service | Reject unrelated hosts, foreign origins, malformed WAVs and oversized input. Do not leak temporary files or personal content through errors. |
| Practice and retry | Complete a take, replay and seek, then retry. Check that prior feedback stays attached to the right take. Confirm any offered delete action removes the intended data after refresh. |
| Accessibility and recovery | Navigate controls by keyboard, check visible focus and a narrow viewport, and recover from denied permissions or a failed analysis. Verify no capture continues after leaving the screen. |
| Release | Start the built app from a clean extracted copy, including a path with spaces. Check that it works offline. Exclude personal recordings, temporary output and credentials from the release. |

## Checkpoint log

### Block 3 handoff | 22 December 2026 | 18:30–20:17 IST

The lead accepted the Windows native preview for local use. See [BLOCK3-REPORT.md](BLOCK3-REPORT.md) for the complete environment, before and after results and scope. The native executable, Electron and browser use separate libraries. No live profile or device was used. The source-only rollback is `53a7448`. The implementation is in the working tree, including the new Rust crate and test files.

The 12 original gates, isolated Electron smoke and save/backup tests, and `desktop\Native-Check.cmd` passed. The latter includes rustfmt, Clippy, five Rust tests, an optimized offline build and WebView2 launched from a clean folder with spaces. The lead corrected the legacy fixture's stored ID lookup and verified the note from Node before deletion. A delayed-edit browser regression showed an inaccurate saved message. A second save and reload now confirm the newer text. Real hardware, fresh-machine installation and release signing remain open. The old transfer verifier still stops at NEXT.md.

For a new block, preserve NEXT.md before running the browser cycle. Use `git -c safe.directory=D:/Projects/Articulate status -sb` for this exact checkout. The sandbox helper failed to start. Approved Windows commands ran as nikhi. Do not transfer generated targets, cached toolchains, profiles or private data. The lead owns the next release check. Start with `desktop\Native-Check.cmd` and follow [RUST-MIGRATION.md](RUST-MIGRATION.md).

#### Original Block 3 assignments

Rollback point `53a7448` preserves the original NEXT.md. The lead owns integration, the seven-file checkpoint patch, QA, shared configuration, native commands, speech and release. Reproduce a first desktop save losing its ID, then two edits, a competing writer and a delayed save. Accept only one stored recording, advancing revisions, a retained stale draft and playable timed words after reload. Run `node desktop/cycle.cjs` and isolated Electron smoke.

- GPT-6.2 Sol owns only `desktop/electron-save.check.cjs`. Exercise the built renderer in a disposable Electron profile with the sample, saves, stale writer, reopen, playback and backup. Run `node desktop/electron-save.check.cjs` after the patched build.
- GPT-6 Luna owns only `desktop/src-tauri/tests/legacy.rs` and `desktop/sqlite-store/legacy-fixture.cjs`. Use a temporary v1 library created by Node, verify Rust migration, revisions, span and unlink parity and Node reopening. Run the fixture self-test and `cargo test --test legacy` when available.
- The five-hour ceiling is 23:30 IST. No personal recordings or live profile in any test.

### Speech and audio handoff · 21 December 2026 · 09:01–09:05 IST (UTC+05:30)

GPT-6.3 Astra reviewed two GPT-6.2 Sol assignments. The server worker owned desktop/server.cjs and desktop/server.test.cjs. The audio worker owned desktop/src/audio.ts and desktop/audio.test.ts. The goal was a local recording-to-transcript path with timing in seconds.

- Independent reruns on Windows with Node 26.13.1 passed all six audio checks and all five server checks. The 11-second sample produced a final speech timestamp of 10.51 seconds. A silent copy returned an empty transcript. A separate concurrent request check returned one success and one busy response.
- Review found that four seconds of steady synthetic background noise counted as four seconds of voice. The revised detector returned zero. Tests also preserve a short tone in noise and a sustained tone. Acoustic measurements remain estimates.
- The lead added browser resource restrictions, strengthened the timing check and verified silent input. Both test servers closed. These checks used a simulated audio decoder and a real local speech engine. They do not verify a physical microphone or browser launch.
- The integration lead owns the browser and packaging checks. From desktop, run `npm.cmd run build` followed by `npm.cmd run check:ui` once the interface and browser checks are in place. Record the results in a new entry. Antigravity's next task is read-only review using the prompt above. No Antigravity session was active for this handoff.

### Template for the next handoff

Append one entry per handoff. Record local date, time and time zone. Update after each completed gate when a limit is close. A fresh block starts by rerunning the last unresolved command.

~~~text
Block / start / stop / time zone
Objective and acceptance test
Lead and worker assignments, including owned paths
Source revision or changed files
Checks run, environment and actual results
Feedback received, correction and retest result
Skipped checks, blockers and residual risks
Next action, owner and exact reproduction command
~~~
### Integrated Windows preview | 21 December 2026 | 09:05 to 09:13 IST

GPT-6.3 Astra led speech and audio review. GPT-6.2 Sol workers implemented speech, signal processing, capture, review and browser checks. The main Codex session integrated the React UI, library, progress, playback, local assets, verification runner and release.

- Feedback led to a steady-noise regression test, a mobile artwork adjustment, a fix for an incorrectly renamed sample label, and a new saved-notes assertion. A synthetic camera pattern correctly yields no shoulders. The check now expects that result and still fails if the model is unavailable.
- TypeScript, nine Vitest cases, five local server tests and production build passed. The desktop and mobile workflow passed, including a simulated microphone, public sample, retry, save, reload, notes and deletion. The final video gate was run separately after an interrupted combined run. It passed simulated capture, muted video, listen-only playback, the local pose model, Progress and permission denial. No user camera or microphone was activated.
- Antigravity reported no authenticated CLI session. Its assignment remains an independent review only. The optional review command requires a signed-in client. Use the assignment in GEMINI.md and return its evidence to the Codex lead.
- Remaining verification requires a real device and the speaker's consent. Check a real voice under different noise conditions and shoulder framing in an actual video. Keep all clips private. No recurring job was created.

### Block 2 — Desktop foundation, speech intelligence & 12-gate QA · 21 December 2026 · 10:14–10:32 IST

Antigravity implemented Block 2 per lead decisions; see `BLOCK2-REPORT.md` for full evidence.

- Electron `45.8.2` downloaded from official release with SHA-256 verified (`995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3`) and confirmed built-in `node:sqlite` (`DatabaseSync`) under Node `24.24.0` / ABI `150`.
- Added hardened Electron shell (`desktop/electron/main.cjs`, `preload.cjs`, `protocol.cjs`) with `contextIsolation`, `sandbox`, `nodeIntegration: false`, outbound network blocker, `app://` containment, and `articulate-media://` HTTP `206` Range support. Real Electron `45.8.2` E2E smoke test passed (caught and fixed `corsEnabled` + `Access-Control-Allow-Origin` on `articulate-media://`).
- Implemented two-stage speech pipeline (`desktop/speechPipeline.cjs`): Silero VAD gate + non-VAD Whisper `-ojf` + `snapWordsToVad()`. Eliminated `2.28s` drift on `checks/jfk.wav` and `6.10s` drift on the 16s multi-pause fixture; silent WAV dropped to `117ms`.
- Added `speechMetrics.ts` (overall WPM, articulation rate, rolling WPM, filler/discourse separation, immediate repeats, pause classification, `pitchy` contour/range), `exportBundle.ts` (`zod` + SHA-256), unified `store.ts` bridge, interactive word-timed transcript in `Review.tsx`, Library export/import, and delayed-delete guard in `app.tsx`.
- Expanded `desktop/cycle.cjs` to **12 gates — all 12 PASS** (`tsc`, 21 Vitest tests, 6 pipeline/protocol tests, SQLite disk suite, 5 server tests, two-stage benchmark, Vite build, desktop/mobile UI, video/pose/CSP, multi-take retry, `--slow-save`, `--slow-delete`).
- Next block (Block 3): add `@axe-core/playwright` accessibility gate, evaluate `Start-Articulate-Desktop.cmd` + real-recording filler/prompt benchmarks, Phase 3 local coaching + RTX 5050 LLM evaluation, and Phase 4 cached Pose/Face analysis.
