# Articulate • Windows preview

## Start speaking

1. Extract the complete archive. A short destination such as D:\Tools works well. Keep the Articulate folder together.
2. Run **Start-Articulate.cmd**. Keep the console open. If the browser does not open, visit http://127.0.0.1:4317 in a current Chromium browser such as Brave, Edge or Chrome. The prebuilt app needs Node.js on PATH. This machine had Node 26.13.1. No package download or Electron installation is needed to practise.
3. Choose **Try sample** for the fastest check. You should see a short John F. Kennedy transcript with a waveform, timings and a coaching suggestion.
4. Choose one of 20 prompts or write your own. Pick Audio or Video, choose 30 seconds to 3 minutes, then press Start recording. You can also import a short audio clip under 32 MB.
5. Listen to the recording and click a pause or transcript segment. For video, try listening without the picture, watching muted or pausing on a frame to check shoulder placement. Use notes to choose one change, save the take and try a 20-second retry.
6. Open Library to find or delete a saved take. Progress excludes demo takes. Save or download anything important before leaving. Stop the local server with Ctrl+C in its console.

## Data and limits

- Speech runs locally using Whisper base.en and Silero on the CPU. English works best. A short WAV and transcript are temporarily written to the Windows temp folder and removed when processing finishes normally. The service accepts requests only on the loopback address. No account is needed.
- Library entries stay in IndexedDB in the browser profile at the specific local address. They do not move with this folder. Clearing site data or using a different browser, profile or port changes access. This is not encrypted storage. Downloads remain separate after deleting a take.
- The application content security policy blocks outbound connections, including MediaPipe diagnostic requests. Keep it in place. Test sessions use public or synthetic input. A real camera and microphone have not been tested.
- The framing check is optional and applies only to the selected still frame. Visibility varies with framing and lighting. A missing pose is not a performance judgment. Pace, pitch and quiet gaps are estimates. Recognition can miss fillers, accents or names. Coaching is rule-based.
- This is a browser-based Windows preview. The Electron shell and automatic daily reminders are outside this build. If port 4317 is occupied, check for an existing Articulate console. Do not expose the local server to the network.

## Development and review

The application source and the built UI are in **desktop**. The development cache is under **offline**. Run **Developer-Setup.cmd** once to prepare developer dependencies and run the checks. It uses the offline cache, disables install scripts and leaves global packages alone. The Playwright tests expect the installed Brave browser under Program Files. They create disposable profiles and use simulated devices.

Read **AGENTS.md**, **WORKFLOW.md** and **NEXT.md** before starting a change. Run `node desktop/cycle.cjs` from the root after each correction. The runner rewrites NEXT.md with the first unverified test and a focused follow-up prompt. When checks pass it stops. A human or a running agent must apply the next change. The five-hour workflow uses checkpoints and respects service usage limits. No background schedule is installed.

**Antigravity-Review.cmd** is an optional online development tool. It asks your signed-in Antigravity CLI to review the project under the instructions in GEMINI.md. Use it only with project files you are willing to share with that service. It is never called by the app or the tests. Do not put personal recordings in the project directory.

The SHA256.json list describes the initial files. Run `node checks/verify.cjs --files-only` before editing for a transfer check. The original toolkit remains separate.
