# Android 0.3 verification — 2026-10-15

## Reproduced failure and fixes
The Android 17 / API 37 ARM64 emulator used real 16 KB pages. A larger-file download into external app storage failed while the Android MediaProvider FUSE process aborted (`NodeTracker::CheckTracked`); Harbor exited with a recorded signal. The original small-file 0.2 test had passed, so the small fixture alone did not establish larger-file stability.

New transfers now write to private internal app storage, bypassing the emulated shared-storage/FUSE path. Existing completed files keep their original location. On first resume, an older unfinished external transfer starts afresh in internal storage; original external data is retained. Engine commands and polling use one worker, and session destruction waits for worker termination. Metadata requests are asynchronous and upload-only. Native-session errors and OS process-exit reasons are available through the local Diagnostics report.

## Passed checks
- Signed APK builds with SDK 35, minimum Android 9/API 28 (the native dependency's supported minimum). ARM64 and ARMv7 are packaged; no x86 library.
- APK v3 signature verifies; in-place update preserves the existing saved library.
- Android 15 regression: metadata-only import, explicit payload download, exact fixture bytes and restart persistence passed.
- Android 17: imported a torrent via document picker, saved file details without payload, explicitly downloaded its 3,850-byte payload, and verified bytes/restart persistence.
- Actual BitTorrent BEP 9 metadata exchange against a generated controlled tracker/peer passed on Android 17, with zero payload piece requests before Download. This is a real metadata-protocol test, not a mocked app response.
- The previously failing 16 MB / 64-piece case passes using internal storage on Android 17: positive file-data speed, six pause/service-restart cycles, continued progress with Activity in the background, force-stop/manual resume, and final byte-exact SHA-256 `341aacac661ccb210720bedaa9ead5d668fe5ea41a73532fc147c71e34040df1`.
- Diagnostics includes the actual Android/device/page-size information and system process-exit history after a forced interruption. Links, tracker URLs, file names and credentials are omitted; reports are not uploaded automatically.
- Native ARM64 ELF LOAD segments are aligned to 16 KB; runtime verification used actual 16 KB pages.

## Evidence and limits
`verification/phone-stress-results.json`, `verification/magnet-proof-results.json`, `verification/phone-proof-results.json`, screenshots and `verification/android17-fuse-failure.txt` retain the generated test evidence. Test scripts use a bounded loopback source; they did not fetch any user's content. The stress source is deliberately paced and does not benchmark maximum internet speed. Public swarm throughput, the user's exact handset crash, device battery policies, multi-GB completion and all media-player formats remain unverified. A fast WiFi connection does not establish the upload capacity or connectivity of remote peers. No application payload-rate cap is configured.

Current APK SHA-256: `064f664366c7a84e6b9d631a977a1f551feed18c9f62efa2fd797a33a009b77c`.

## 0.5 native UI refresh — 2026-10-16
The phone UI now follows the web design: warm surfaces, violet primary controls, native four-tab navigation, 2x2 live metrics, transfer filters, completed-file library, storage/settings/diagnostics. Native download service and PhoneStore paths unchanged. In-place install on existing Android 17 ARM64 emulator retained four generated records and completed payloads. All tabs, filter switching, diagnostics and Android save picker passed. Screenshots: verification/ui-05-{overview,transfers,files,settings}.png. Physical handset UI and public swarm performance remain unverified. Shared cloud sync remains explicitly unfinished.
APK SHA256 cacc108c4ef94d3814d20db34f0d9e62a443d7004299d34d6ad2de15e9dcaf53. Signing certificate SHA256 8794967eb48a8ac57fe4384c1bc43e1b6617c87db1514c375087edf95c53d961. Package versionCode 5/versionName 0.5, same app identity and signing key.
Generated fixture download through redesigned Transfers → Saved → Download completed; visible Overview completed count increased from3 to4. Test initially tried an off-screen Ready filter and was corrected to verify via visible count instead. No emulator root permission needed. Public Vercel installer downloaded once and SHA256 exactly matched the signed local APK. Physical-phone verification remains pending.


## 1.0 — compile verification (no device or emulator available)
- All `android/src` Java compiled against the Android 15 framework (`org.robolectric:android-all:15-robolectric-12650502`) plus `libs/libtorrent4j.jar`, with both `--release 17` and `--release 8` (the target `build.py` uses): 0 errors.
- `HostAddressTest` passes.
- Resource XML (manifest, theme, logo vector) parses.
- **Not verified:** dexing/APK packaging (no Android SDK build-tools; Google Maven returned 403 for d8), behaviour on a real device or emulator, real-swarm speeds, and the 0.5 → 1.0 record migration on a device with existing downloads. Rebuild with `python3 android/build.py`, install over 0.5, and check one existing and one new torrent before relying on it.
