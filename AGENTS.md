# Articulate engineering instructions

Open this folder as the project root in Codex or Antigravity. Read WORKFLOW.md and the current README before editing. Work on the Windows app in desktop. Leave the reference examples and offline package cache unchanged.

## Lead and workers

GPT-6.3 Astra in Codex owns the plan, cross-component contracts, independent review and release decision. Use lower-cost workers such as GPT-6.2 Sol for scoped implementation and tests when delegation is available. In Antigravity, select an available lower-cost model for the assigned task. Do not assume that the two clients share a session, credentials, model choices or live messages.

1. Start with a reproducible user problem. Agree on a visible outcome, one failure case, a test command and the files each worker may edit. Record the division of work in the active checkpoint before two clients edit the same checkout.
2. Give each file one writer. The lead owns shared configuration, integration and packaging. Workers may read adjacent code. Report a contract conflict to the lead before changing the other worker's files.
3. Return a short handoff with changed paths, exact checks and results, a remaining risk and the next reproduction step. Include no private media or transcript content. A worker's report alone does not establish acceptance.
4. The lead reads the changes, runs the relevant checks independently and tries to break the affected user flow. Send failures back with concrete evidence. Prefer one small regression test and one correction per failure. Re-run affected checks after each correction.
5. Once the goal passes, stop expanding scope. Summarize what was verified, which checks require real devices and anything still blocked. Follow the five-hour handoff in WORKFLOW.md if interrupted.

## Contracts and privacy

- Keep the web app and speech service on the same loopback origin. The default is http://127.0.0.1:4317. Serve built assets only from desktop/dist. Do not expose project files, arbitrary file paths or a general command runner.
- The browser sends a raw mono, 16 kHz, signed 16-bit PCM WAV to POST /api/analyze with Content-Type audio/wav and X-Articulate set to 1. The server validates host and origin, bounds the upload at 12 MiB and runs the local speech executable with fixed arguments without a shell. Clean temporary media and output on success and failure.
- Return text and a segments array. Each segment has numeric start and end in seconds and a text string. Keep timing in seconds throughout playback. Test the unit conversion against checks/jfk.wav. Use that sample and synthetic audio for automated tests.
- Start microphone or camera capture only after a deliberate action. Release tracks on every exit, including cancellation and errors. Keep media, transcripts and diagnostics local. Never include personal takes in an issue, prompt, test fixture, version control or distribution.
- Label speech estimates honestly. A quiet gap is an acoustic observation. Pitch, appearance and transcription errors cannot establish confidence, intelligence or intent. Do not grade accents. Preserve recording playback if recognition fails.
- Preserve the user's changes and local history. Avoid global installs and unrequested cleanup. Do not edit generated bundles by hand. Keep dependencies pinned, use the supplied offline cache and rebuild after source changes.
