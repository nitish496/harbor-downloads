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
