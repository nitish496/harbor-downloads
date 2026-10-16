# Backend completion
- Implemented: single owner, random private access key, scrypt hash, hashed server sessions, HttpOnly SameSite cookies, logout, login attempt limit, origin/Host checks. HTTPS secure cookies and public multi-user auth are outside this local HTTP scope.
- Implemented: SQLite schema with owner foreign keys/indexes/status constraints; SQL in schema.sql. Every API except login checks owner session and data queries check owner id.
- Implemented: direct worker with DNS-pinned public addresses and manual redirect revalidation; no proxy or netrc reuse. Four parallel HTTP jobs, streamed writes, known-length disk check, ongoing low-disk stop.
- Implemented: aria2 loopback RPC with random process secret; polling serialized against mutations, magnet metadata child tracking, no download/upload rate limits, session saved every 5s and on graceful shutdown.
- Implemented: torrent metadata parsing/path validation, 4MB metadata bound, payloads uncapped by application. Trackers/peers handled by aria2; trusted-owner deployment, not a public fetch service.
- Implemented: completed-only file access, realpath containment, allowlisted inline types, nosniff/sandbox headers, byte Range and suffix Range, streamed file responses.
- No third-party accounts, analytics, paid services, payment/email processor or cloud secrets.
- Dependency install audit reported 0 vulnerabilities; lockfile included.
- Filesystem data directory 0700, access key 0600. User-managed backups, not automatic cloud backup. No claim that local file storage is backed up.
