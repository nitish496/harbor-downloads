# Harbor for Android 0.3

A personally signed Android 9+ torrent library and downloader for ARM64 and ARMv7 phones. The default screen runs on the phone independently of the Mac. The optional **Mac workspace** button opens the existing Mac-hosted client.

## Install and use
1. Download `dist/Harbor.apk` or open `http://YOUR_MAC_IP:4310/android/Harbor.apk` while both devices share trusted WiFi. Install it as an update to Harbor.
2. Paste a magnet and tap **Save magnet**, or choose **Import .torrent**. Only torrent metadata/file details are fetched or saved. Metadata retrieval needs a reachable peer; unavailable magnets stay saved for retry.
3. Review **View file list**. **Saved — not downloading** means the payload has not started.
4. Tap **Download to this phone** to start the native torrent engine. Watch actual file-data speed, percentage, peers and seeders; Pause stops payload transfer.
5. After completion, choose **Open / save files**, select a file, then open it or **Save a copy to Downloads…** using Android's folder picker.

The phone uses its own network and storage. The Mac is only needed to obtain this APK or use the optional Mac workspace. New completed files initially live in Harbor's private internal download folder on the phone; uninstalling Harbor removes them, so export copies you want to keep. The saved torrent list also lives on the phone. This is metadata-first downloading rather than a shared cloud cache.

No application payload-size or download-rate cap is set. Available phone storage, reachable seeds, network conditions and Android background-service policies limit actual transfers. A foreground notification and temporary wake lock keep active work visible. Android 15 can time-limit background data-sync work; reopen Harbor and resume when prompted. If Android kills the process, records recover as paused and file pieces are checked on explicit resume. Older unfinished transfers using external app storage restart in internal storage when resumed after this update; their old files are retained. Already-completed files keep their original location.

`.torrent` metadata import is limited to 4 MB; magnet metadata uses the engine's bounded metadata buffer. These limits do not cap downloaded file size. Unsafe paths and torrent symbolic links are rejected. Completed files use a read-only content provider. OS backup is disabled; no access keys or source links are bundled in the APK.

## Rebuild
Installed Android SDK build-tools 35.0.0, platform android-35, JDK 17+ and the pinned jars in `libs/` are required:

```sh
python3 android/build.py --sdk /path/to/android-sdk --jdk /path/to/jdk/home
```

The personal signing key/password files stay in ignored `.tooling/`, with private permissions. Keep them for compatible updates. Distribution files are `dist/Harbor.apk` and its SHA-256 checksum. libtorrent4j 2.1.0-39/native ARM libraries are from Maven Central; official third-party license notices are packaged under APK `assets/licenses/`.

Use **Diagnostics → Copy report** after an unexpected exit and paste the report into the support chat. It includes the device/Android version, memory page size, last native stage, Java error frames, system process-exit reasons, connected peers and tracker failure counts. It excludes torrent links, tracker URLs, filenames and access keys; nothing is uploaded automatically.

Engine commands and polling share a serialized worker. Metadata exchange uses upload-only/stop-when-ready flags and an asynchronous alert flow, so it does not block another transfer’s progress updates. Native session destruction waits for worker termination. Foreground-service rejection becomes a local diagnostic rather than an uncaught startup exception. Repeated Download taps and simultaneous duplicate-torrent downloads are guarded.

See `verification.md` for the exact emulator checks and physical-device limits.

### Version 0.5
Native Overview, Transfers, My files and Settings now match the Harbor website style. Metrics come from this phone, and the shared website link is https://harbor-space.vercel.app. This is a UI update, not completed cloud synchronization. Install over the existing app to preserve its private files. Signed installer is distributed from the website at /android/Harbor.apk.
