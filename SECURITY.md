# Security Policy

## Local-First Security Model

Articulate is designed to process speaking practice locally on Windows with zero required network access:

- **Strict CSP:** Outbound connections are blocked in all hosts (`connect-src 'self'`).
- **Scoped Native Boundary (Tauri 2):** Single window, local-only capability, seven typed commands, no filesystem/shell/process plugins, and external navigation blocked.
- **Sandboxed Electron:** Preload bridge with context isolation and `app://articulate` protocol.
- **Loopback Browser Preview:** Binds strictly to `127.0.0.1:4317` with host, origin, content-type, and custom header validation.
- **Validated Binary Payloads:** Recordings (≤ 64 MiB) and WAV analysis inputs (≤ 12 MiB) are strictly validated before processing.

## Important Storage Notice

Local SQLite/IndexedDB libraries and exported backup files are **unencrypted** on disk. Do not commit personal recordings, transcripts, backups, or database files to Git or attach them to public issues.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report privately through [GitHub Security Advisories](https://github.com/Nroboai/articulate/security/advisories/new) with:

- Affected host (Tauri 2, Electron, or browser preview)
- Reproduction steps using synthetic or public sample input
- Impact assessment and suggested remediation (if known)
