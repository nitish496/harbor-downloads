# Harbor for Android 1.0

A personally signed Android 9+ torrent client for ARM64 and ARMv7 phones. It runs entirely on the phone; the optional **Mac workspace** (Settings) opens the Harbor running on your Mac.

## Install and use
1. Build the APK (see [Rebuild](#rebuild)), then copy `dist/Harbor.apk` to the phone or open `http://YOUR_MAC_IP:4310/android/Harbor.apk` on the same trusted Wi-Fi, and install it over the previous Harbor (your library is kept).
2. Tap **+**. Paste a magnet link (a magnet already on the clipboard is filled in for you), or tap **Open .torrent**. Turn on **Choose files before downloading** to pick files first; otherwise the download starts as soon as the torrent’s details arrive.
3. Each card shows live progress, speed, ETA, peers and seeds. The round button pauses, resumes, retries or opens. **⋯** on a card: Files & selection, Copy magnet link, Delete. **⋯** in the header: Pause all / Resume all.
4. Finished downloads appear in **Library**. Tap a file to open it in another app, or **Save a copy…** to put it in Downloads or any folder.

There is no size cap and no speed cap. Phone storage, reachable peers and your network decide how big and how fast. Files live in Harbor’s private storage until you save a copy; uninstalling removes them.

## What 1.0 changed
- **Faster discovery:** 21 extra public trackers are added to magnets and public torrents (never to private torrents), DHT bootstraps from four routers, and local peer discovery, UPnP and NAT-PMP are on. The engine allows 200 peer connections with a faster connection ramp-up. Fetching a magnet’s details now waits up to 5 minutes (it used to give up after 90 s) and shows how many peers are answering.
- **Stability:** cards are created once and updated in place (0.5 rebuilt the whole screen every 1.5 s). Torrent parsing, disk reads and file copying never run on the UI thread. File lists are virtualized, so torrents with thousands of files open instantly. Progress is written asynchronously and only when it changes. The notification permission is asked once.
- **Features:** delete (with an option to keep finished files in Library), Pause all / Resume all, per-file selection before or during a download, ETA, copy magnet link, dark graphite + signal-orange interface with the new Harbor mark.
- Records saved by 0.5 are migrated automatically in the background on first launch.

`.torrent` imports are limited to 4 MB. That limit applies to the small metadata file only, not to downloads. Unsafe paths and symbolic-link torrents are rejected. Completed files are shared through a read-only content provider. OS backup is disabled; no access keys or source links are bundled in the APK.

## Rebuild
Installed Android SDK build-tools 35.0.0, platform android-35, JDK 17+ and the pinned jars in `libs/` are required:

```sh
python3 android/build.py --sdk /path/to/android-sdk --jdk /path/to/jdk/home
```

The personal signing key/password files stay in ignored `.tooling/`, with private permissions. Keep them for compatible updates. Distribution files are `dist/Harbor.apk` and its SHA-256 checksum. libtorrent4j 2.1.0-39/native ARM libraries are from Maven Central; official third-party license notices are packaged under APK `assets/licenses/`.

Use **Settings → Diagnostics → Copy report** after an unexpected exit and paste the report into the support chat. It includes the device/Android version, memory page size, last native stage, Java error frames, system process-exit reasons, connected peers and tracker failure counts. It excludes torrent links, tracker URLs, filenames and access keys; nothing is uploaded automatically.

Engine commands and polling share a serialized worker. Metadata exchange uses upload-only/stop-when-ready flags and an asynchronous alert flow, so it does not block another transfer’s progress updates. Native session destruction waits for worker termination. Foreground-service rejection becomes a local diagnostic rather than an uncaught startup exception. Repeated Download taps and simultaneous duplicate-torrent downloads are guarded.

See `verification.md` for the exact emulator checks and physical-device limits.
