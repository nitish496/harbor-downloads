# Verification summary — 2026-10-13
- Production Next build and strict TypeScript check passed.
- 5 security/regression unit tests passed: public address filtering, unsafe URL denial, path/symlink containment, filename validation, pinned lookup callback shapes.
- Browser suite: login, desktop and mobile overview, no horizontal overflow at 390px, settings/engine status, folder creation, actual HTTPS transfer/download, native WAV play/seek, accessible dialog and Escape dismissal. Accessibility scan: zero violations on scanned overview desktop/mobile and player.
- API integration: byte-exact public HTTPS file, true aria2 webseed torrent with piece verification, synthetic magnet acceptance and pause/resume, authentication errors, same-origin denial, private URL denial, file traversal denial, Unicode rename, folders, byte/suffix/invalid ranges.
- Real aria2 two-file selection verified with generated metadata; no peer payload downloaded.
- Full server + engine restart: complete HTTP/torrent records survive and files accessible; paused magnet stays paused.
- Simulated persisted partial direct file: validator-assisted recovery yields exact source bytes.
- Contrast checker: 11 pairs, 0 AA failures. Branding sweep: clean.
- Generated playback fixture and all verification downloads/folders removed afterward.

Not tested: physical phone on WiFi, public peer-swarm content fetch/performance, peer-fetched multi-file payloads, multi-GB transfers, every browser codec/Safari, abrupt machine power loss, exhaustive malicious torrent handling. Original private dashboard not observed; visual parity not scored. No fake transfer progress in production.

Progress-display update: 11 unit tests and 4 browser tests pass. Known-size transfer fixture displays 25.0%, 512.0 KB/s and peer/seeder counts; metadata fixture has no fabricated numerical progress; known-size zero-peer fixture reports Waiting for peers. Mobile view and accessibility scan pass. Owner's existing magnet task remains in place; live snapshot reports peers connected, zero payload bytes and unknown file size. This verifies the display fix, not eventual availability of that source.

2026-10-14 speed investigation: fixed stale aria2 task IDs after restart by reconnecting through job directory and treating transient RPC failures separately. Owner task successfully reattached; both global/per-job download limits read from live RPC as 0 (unlimited). Real getPeers telemetry replaces transport connection count in UI. 15 unit tests and 4 browser tests pass. Bounded HTTPS comparison received 8,303,824 bytes in 20 seconds (~0.4 MiB/s) before its timeout; this measures one server/path, not total ISP capacity. Actual peer comparison results are in peer-comparison.json. Existing user transfer was preserved.

# Verification — 2026-11-05 (engine, downloader and UI rebuild)
Verified in a Linux sandbox with real aria2 1.37.0 and Chromium:
- Multi-connection downloader, 7 tests against a local HTTP server: parallel range connections are byte-exact; an interrupted download resumes without re-requesting finished regions; servers without range support work on one connection; servers that refuse extra connections (503) still complete; Content-Disposition names are sanitized; segment planning is exact for >4 GB offsets; a **5 GB sparse file resumes and writes correctly past the 4 GB boundary**.
- ZIP64 streaming: small archives pass `unzip -t` byte-exact. A **4.3 GB archive** (`scripts/verify-zip64.ts`) matches its declared Content-Length, and Python's zipfile validates every CRC and the data past 4 GB.
- 10 end-to-end engine checks with real aria2 (`scripts/verify-engine.ts`, local web seed). Auth is required. Private-network URLs and cross-origin requests are rejected. The live SSE stream pushes state every second. Torrents download byte-exact, with range reads. Choose-files-before-start pauses for selection, then downloads only the chosen file. Download as ZIP produces a valid archive with an exact length. Magnets show their name immediately and duplicates are rejected. Pause all and resume all work. Speed limits and queue size apply to the running engine. Folders can be created, renamed and deleted.
- Restart recovery: a running and a paused magnet keep their state across a full server and engine restart.
- Crash hardening: after `kill -9` of the server, the orphaned aria2 is detected and replaced on the next start, so exactly one engine runs. aria2 exits are restarted with backoff. A port conflict now exits with a clear message instead of leaving a zombie process.
- Fixed a process crash: discarding an unfinished undici response body emitted an unhandled `AbortError` (an uncaught exception). All discards now go through a safe helper.
- Fixed aria2 RPC: `system.multicall` takes no top-level token, and the 2 MB default request size is raised to 16 MB so large `.torrent` files can be added.
- Dependencies: upgraded next 16.4.0 → 16.4.5 (critical RCE advisories) and undici 8.11.2 → 8.12.3 (including TLS validation with Agent connect options). `npm audit` reports 0 vulnerabilities.
- Playwright: 7 functional UI tests pass (sign-in errors, desktop/phone layouts without horizontal overflow, settings and engine status, folders, the add dialog via N and global paste, progress/ETA/metadata/peer/choose-files rendering with fixtures, library audio playback and seek, ZIP length). `e2e/a11y.spec.ts` scans every screen in dark and light themes.

Not verified here: real public-swarm speeds and metadata times (the sandbox blocks direct outbound connections, so no public peers or trackers are reachable); physical phones and Safari; multi-day runs; power loss during writes.
