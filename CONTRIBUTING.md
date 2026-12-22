# Contributing to Articulate

Thank you for your interest in contributing to **Articulate**! Whether you're reporting a bug, improving documentation, or shipping a feature across the shared UI, Electron, or Tauri 2 / Rust backend, your help is welcome.

## Guiding Principles

- **Privacy & local-first:** Do not introduce outbound network calls, telemetry, accounts, or cloud transcription. Keep CSP rules strict.
- **Public or synthetic data only:** Never commit personal recordings, transcripts, SQLite libraries, backups, or diagnostics. Use synthetic inputs or the public JFK sample.
- **Keep hosts aligned:** Shared UI lives in `desktop/src`. Schema changes must stay consistent between Node (`desktop/sqlite-store`) and Rust (`desktop/src-tauri/src/database.rs`).

## Getting Started

1. **Fork** the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/articulate.git
   cd articulate
   ```
2. **Create a feature branch:**
   ```bash
   git checkout -b feat/your-feature-name
   ```
3. **Install dependencies:**
   ```bash
   cd desktop
   npm ci --ignore-scripts
   ```
4. **Read the architecture guide:** See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/RUST-MIGRATION.md](docs/RUST-MIGRATION.md).

## Running Checks

From `desktop/`:

```bash
npm run typecheck
npx vitest run --exclude server.test.cjs
npm run build
```

When local speech binaries and models are installed (see [docs/SOURCES.md](docs/SOURCES.md)):

```powershell
# Full desktop quality gate (Windows PowerShell, from repo root)
node desktop/cycle.cjs

# Native Rust + Tauri 2 verification
.\desktop\Native-Check.cmd
```

## Pull Request Checklist

- [ ] Focused, readable commit messages following [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`).
- [ ] Typecheck, unit tests, and build pass.
- [ ] Rust changes pass `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`.
- [ ] No models, binaries, recordings, backups, secrets, or local caches staged.
- [ ] Documentation updated if behavior or commands changed.

## Reporting Bugs & Suggesting Features

Use the issue templates in `.github/ISSUE_TEMPLATE/`. For security or privacy vulnerabilities, please follow [SECURITY.md](SECURITY.md).
