# Harbor
A personal browser download manager hosted on your Mac. Original code and interface, inspired by common cloud-download workflows. No subscription, file-size quota, or configured speed throttling. Files still need to fit on disk; speed depends on your network and sources.

## Run on this Mac
Requires Node 22.13+ with `node:sqlite` (tested with Node 26) and aria2.

```sh
brew install aria2
npm install
npm run build
npm start
```

Open http://localhost:4310. Your access key is generated in `data/access-key.txt` with private permissions. Open that file on your Mac and paste its contents into the login form. To keep the Mac awake while Harbor runs, use `caffeinate -i npm start` instead. Stop with Control-C to save torrent state and pause direct transfers safely. Restarting restores transfer records and unfinished tasks.

For development: `npm run dev`.

## On your phone
For the independent Android torrent library, see **Android APK** below. For the Mac-hosted browser workspace, use the same trusted WiFi as the Mac. Open Settings in Harbor and copy the local network URL into your phone's browser. Sign in with the same key. The Mac must be awake and Harbor running. Downloads continue when the browser tab is closed. A file saved on your phone remains usable after the Mac turns off.

This local deployment uses HTTP. Use trusted WiFi only. It does not provide cloud privacy: sources/peers see the Mac's network IP. Do not forward the port publicly. Access away from home needs a separately configured secure tunnel or HTTPS setup.

## Features
- Direct HTTP/HTTPS downloads, magnet links and `.torrent` metadata upload.
- Real progress, pause/resume/retry, cancellation through removal.
- SQLite history, aria2 session recovery, direct HTTP Range resume when a validator exists.
- Completed-file browser, logical folders, filenames, downloads streamed without whole-file buffering.
- Original-quality browser media and byte-range seeking; incompatible formats download normally.
- Private cookie session, same-origin mutations, login attempt limits, file containment, and public-only direct URL fetches with pinned DNS and redirect validation.

## Limits and scope
- No guaranteed speed or infinite storage. Disk protection stops/pauses jobs near exhaustion.
- Four concurrent direct downloads; aria2's torrent concurrency queue uses five slots. Slots manage resources, not bandwidth quotas.
- Torrent metadata upload is bounded at 4MB to protect server memory. This is NOT a downloaded-payload cap.
- Finished downloads only for playback; no incomplete-torrent instant streaming or shared cache.
- No transcoding, extensions, cloud-drive integrations, public multi-user service, arbitrary local-file uploads, or managed cloud hosting.
- Torrent trackers and peers connect through aria2; untrusted torrent metadata can request network connections. Intended for one trusted owner, not a publicly exposed fetch service.
- Logical folders organize transfers; nested torrent folders retain their original structure. Renaming individual completed files may prevent engine-based torrent reseeding/rechecking. Harbor stops seeding after completion.
- Renaming a transfer label does not rename its actual files.
- Data and downloads live in `data/`, excluded from Git. `.env.example` lists overrides. Launch with `HARBOR_DATA_DIR=/your/disk/path npm start` to choose storage before first run.

## Checks
`npm test`, `npx tsc --noEmit`, `npm run build`, `npm run test:e2e` (local server running; test reads this project's generated key). See `replica/` for source evidence, architecture, feature matrix, and verification results.

## Convenient launchers
Double-click `Start Harbor.command` to start the app and keep the Mac awake while it runs. Double-click `Open Access Key.command` to view your key privately in TextEdit. If macOS asks to confirm opening a local command file, inspect the file first; it only starts this project or opens its generated key.

## Android APK
The personally signed Android 0.3 client is `android/dist/Harbor.apk` (Android 9+, ARM64/ARMv7). From a phone on the same trusted WiFi, open `http://YOUR_MAC_IP:4310/android/Harbor.apk` to install the update. Its default phone library saves magnet/torrent metadata first; actual files download directly onto the phone only after **Download to this phone**. The Mac is not required for this native phone flow after installation. **Mac workspace** retains the original Mac-hosted client. Completed phone files can be opened or exported using **Open / save files**. See `android/README.md` for storage, build and verification details.
