# Rust and Tauri 2 development

## Run this checkout

Use `Start-Articulate-Desktop.cmd` for the optimized Windows build. The launcher accepts `--electron` and `--browser` for the existing alternatives. `Start-Articulate.cmd` still starts the original browser server. Libraries are separate. See [ARCHITECTURE.md](ARCHITECTURE.md) for backup transfer.

Run from the project root in Windows PowerShell.

```powershell
node desktop/cycle.cjs
node desktop/electron-save.check.cjs
.\desktop\Native-Check.cmd
```

The first command rewrites NEXT.md. Preserve the latest handoff before rerunning it. The native check rebuilds React, runs the Node fixture, Rust formatting, Clippy, tests, an optimized locked offline build and the isolated WebView2 check. Keep `articulate.exe`, `speech\` and `models\` together under `desktop\src-tauri\target\release\`. The React UI is embedded. The app does not require a running Node process.

## Tool locations and reproducibility

The prepared checkout uses ignored `.block3\cargo`, `.block3\rustup`, `.block3\tauri-cli` and `.block3\npm-cache` on D. The native check prefers those tools and otherwise uses PATH. No global npm package or permanent PATH change is required. For interactive Rust commands in this checkout use the following session settings.

```powershell
$env:CARGO_HOME = Join-Path $PWD '.block3\cargo'
$env:RUSTUP_HOME = Join-Path $PWD '.block3\rustup'
$env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
Set-Location desktop\src-tauri
cargo test --offline --locked
cargo clippy --offline --locked --all-targets -- -D warnings
```

On a new machine, supply the original public WAV, speech binaries, models, and pinned desktop dependencies separately from Git. Do not overwrite the supplied offline cache. Install the [Microsoft C++ Build Tools](https://aka.ms/vs/17/release/vs_BuildTools.exe) with the x64/x86 toolset and Windows 11 SDK. Check [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/) and [Rustup for Windows](https://rust-lang.org/tools/install/). The local toolchain file pins Rust 1.100.1 MSVC with Clippy and rustfmt. Seed the new Cargo cache once with `cargo fetch --locked --target x86_64-pc-windows-msvc` from `desktop/src-tauri`. Subsequent Windows checks use the lockfile offline. The separate Tauri CLI 2.13.1 was used for environment inspection and generating the icon from `desktop/public/mark.svg`. Cargo builds the app directly.

## Safety and scope

The test launcher passes `--smoke-test` to isolate SQLite and WebView2. Only its child process receives a temporary loopback debugging port. Run tests with the public sample or synthetic inputs. The test runner copies the executable and its required resources to a temporary directory and removes that copy afterward. Distribution bundling is disabled. Signing, installer generation and a clean-machine release check remain separate work.
