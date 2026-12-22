@echo off
setlocal
cd /d "%~dp0" || exit /b 1
rem Project-local tools take priority when installed.
if exist "..\.block3\cargo\bin\cargo.exe" (
  set "CARGO_HOME=%~dp0..\.block3\cargo"
  set "RUSTUP_HOME=%~dp0..\.block3\rustup"
  set "PATH=%~dp0..\.block3\cargo\bin;%PATH%"
)
set "CARGO_TARGET_DIR=%~dp0src-tauri\target"
set "CARGO_BUILD_JOBS=4"
where.exe cargo.exe >nul 2>nul || (echo See docs\RUST-MIGRATION.md for native setup. & exit /b 1)
call npm.cmd run typecheck || exit /b 1
call npm.cmd run build || exit /b 1
node sqlite-store\legacy-fixture.cjs || exit /b 1
cd src-tauri || exit /b 1
cargo fmt --all -- --check || exit /b 1
cargo clippy --locked --offline --all-targets -- -D warnings || exit /b 1
cargo test --locked --offline -- --nocapture || exit /b 1
cargo build --release --locked --offline || exit /b 1
node ..\tauri.check.cjs --release || exit /b 1
