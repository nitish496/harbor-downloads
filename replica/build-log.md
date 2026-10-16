# Build log
2026-10-13 S01 done: access-key login and device sign out; one trusted owner.
2026-10-13 S02 done: original responsive overview; actual stats; no demo download data in production.
2026-10-13 S03 done: real direct/magnet/torrent queue, pause/resume/retry/remove, file selection UI. Two-file selection applied through real aria2 and verified; public peer payload fetch untested.
2026-10-13 S04 done: completed file listing, logical folders, move, filename rename, deletion and streamed download; authenticated source layout never observed.
2026-10-13 S05 done: native supported-media player and original download fallback. WAV play/seek tested with clearly identified generated test fixture; removed afterward.
2026-10-13 S06 done: real disk capacity, engine status, phone LAN URLs, current scope and limits.
No public deployment or commits. Original authenticated screenshots unavailable; no visual parity claim.
2026-10-15 Android 0.2: phone metadata-first library and explicit native phone downloads; ARM64/ARMv7 signed APK; Android storage flush before completion and paused recovery added. Physical phone verification remains pending.
2026-10-15 Android 0.3: reproduced larger-file Android 17 external-storage/FUSE failure; new downloads use internal storage. Serialized worker/session shutdown; asynchronous metadata and private diagnostics added. Android 17 16 KB: 16 MB integrity, six restart cycles, background transfer and interrupted resume passed. Actual handset remains unverified.

## Android 0.4 — visible file actions
Replaced nested filename-tap menus with explicit Open file and Save to Downloads buttons. Single-file completed cards expose both actions directly, and their dialog uses standard action buttons. Multi-file lists have separate action buttons per file. Open intents include ClipData read grants. In-place signed update preserves downloaded data.

## Stitch website UI refresh — 2026-10-16
Reviewed the user's authenticated Stitch project and its four generated screens. Applied Quiet Cloud colors, compact mobile header with bottom navigation, metric grid, separated transfer/file cards, real throughput and storage summaries, explicit file actions, and updated settings presentation. Preserved backend and native APK. Screenshots saved under replica/clone-screens/stitch. Existing user transfers were not modified.

## Supplied HTML refinement — 2026-10-16
Applied the four user-provided Stitch HTML exports as the website reference, leaving APK changes for a separate request. Matched mobile 64px header, 20px gutters, 26/32px headings, 14/20px body scale, host status below brand, surface colors, card spacing and bottom navigation. Added functional clear-link action, counted transfer filters, real file-type filtering and labeled collection/transfer Open files buttons. Updated settings section labels. Static mock interactions and fabricated hardware/engine stats were not copied. Build, TypeScript, all 15 unit tests and 11 token contrast pairs pass. Browser checked all four phone views at 390px, clear input, file filters, Open files and desktop at 1440px; no horizontal overflow. Screenshots: replica/clone-screens/stitch/html-*.jpg.

## Shared catalog provisioning — 2026-10-16
User selected nitish496's Org. Created separate Harbor Supabase project bcfyarjruesiayceangf after $0/month quote. Applied owner-scoped four-table schema and ran transactional isolation checks with rolled-back generated fixtures. Security advisor empty. Added isolated /library sign-in and catalog client using publishable key only, pinned official SDK, no payload storage. Build and TypeScript pass; local catalog-contract suite totals 19 passing tests. Existing website and local file history remain separate; device agents, signed-in acceptance and Vercel release are pending. No claim of complete shared-download workflow.

## Vercel publication — 2026-10-16
User completed Vercel device authorization and explicitly requested deployment. Clean package deploy/web successfully built on Vercel; production https://web-gamma-ebon-98.vercel.app returns 200 and shows authenticated catalog sign-in. Native sync unfinished notice displayed. Existing Mac files and local server not uploaded.

## Short URL and Android web-style UI — 2026-10-16
Assigned harbor-space.vercel.app and added it as a production project domain; public unauthenticated HTTP200 verified (alias alone initially required SSO, resolved by domain attachment). Rebuilt native APK0.5 using reusable PhoneUi tokens, four tabs, metrics, filters, explicit file actions and settings that disclose cloud sync status. Android17 emulator UI and save-picker checks passed. Website now distributes the signed APK through public/android/Harbor.apk; source and private signing material remain local.
