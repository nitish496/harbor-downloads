# Harbor

Your own torrent and download server, running on your Mac and used from any browser or phone. It's a self-hosted alternative to cloud downloaders like Seedr. Harbor has **no 2 GB cap, no file-size limit and no subscription**. Files only have to fit on your disk.

### From a link to your library

| Add | Control | Open |
| --- | --- | --- |
| Paste an HTTP link or magnet, or import a torrent file. | Choose files, pause, retry, and set throughput limits. | Stream completed media in a browser or open it on Android. |

[Run on macOS](#run-on-your-mac) · [Android setup](android/README.md) · [Local checks](#checks) · [MIT license](LICENSE)

## Features

**Downloading**
- Magnets, `.torrent` files and direct HTTP/HTTPS links. Paste several at once, one per line.
- Multi-connection direct downloads. Large files are split into parts fetched in parallel, and idle connections take over the slowest part. Downloads resume after a restart when the server proves the file is unchanged (ETag/Last-Modified).
- Faster torrent discovery: the DHT is bootstrapped even on first run, and local peer discovery and peer exchange are on. A maintained public tracker list is added to public torrents and refreshed daily. Private torrents never get extra trackers.
- **Choose files before downloading**: Harbor fetches the file list first and waits for your pick. You can also change the selection while a download runs.
- Pause, resume and retry per download, plus **Pause all / Resume all** and multi-select bulk pause, resume and delete.
- Queue control: "Download next" jumps an item to the front. You can set how many torrents and direct downloads run at once and how many connections each direct download uses.
- Optional download and upload speed limits (unlimited by default). They apply instantly.
- Live updates over a server-sent event stream (falls back to polling), with a throughput sparkline and live speed in the tab title.
- Details per download: per-file progress, connected peers with client names, a copyable magnet link and the info hash.

**Library**
- Play finished downloads in the browser, in original quality with seeking. Sidecar `.srt`/`.vtt` subtitles load automatically.
- **Download as ZIP**: a whole torrent folder streams as one archive. It uses ZIP64, so archives and files over 4 GB work, and sends an exact size so the browser shows real progress.
- Folders, renaming, deleting single files, search and file-type filters.

**Anywhere**
- Phone access over Wi-Fi: scan the QR code in Settings or open `http://<your-mac>.local:4310`.
- Installs as an app: on iPhone use Share → Add to Home Screen, and Android uses the PWA manifest. There's also a native Android app (below).
- Dark and light themes that follow the system or can be set manually.

## Run on your Mac

Requires Node 22.13+ (Node 26 recommended) and aria2.

```sh
brew install aria2
npm install
npm run build
npm start
```

Open http://localhost:4310 and sign in with the key in `data/access-key.txt`. The key file is created on first start with private permissions. Run `caffeinate -i npm start` to keep the Mac awake, or double-click `Start Harbor.command`. Press Control-C to stop: torrent state is saved and direct downloads pause safely. Everything resumes on the next start.

Development: `npm run dev`. `.env.example` lists the overrides. `HARBOR_DATA_DIR=/path/to/disk npm start` chooses where data and downloads live; set it before the first run.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `N` | Add a download |
| `/` | Search |
| `1` `2` `3` | Transfers, Library, Settings |
| Paste anywhere | A copied magnet or link opens the add dialog prefilled |
| Drop a `.torrent` | Adds it |

## Checks

```sh
npm test                 # unit tests: downloader (incl. 5 GB resume past 4 GB), ZIP64, security, display
npx tsc --noEmit
npm run build
npm run verify:engine    # end-to-end against a running server + real aria2 (local web seed, no internet)
npm run verify:zip64     # writes and validates a 4.3 GB ZIP64 archive (needs ~4.5 GB free, Python 3)
npm run test:e2e         # Playwright UI suite against a running server
```

`verify:engine` and `test:e2e` read the access key from `HARBOR_DATA_DIR` (default `data/`), so point them at the same data directory as the running server. The older `scripts/verify-*.ts` checks need internet access to public test files.

## Honest limits

- Speed depends on your connection and on how many peers or how fast a server is serving the file. Harbor removes artificial limits but can't create bandwidth.
- The Mac must be awake and Harbor running. Downloads continue with the browser closed.
- Local access is plain HTTP for your trusted Wi-Fi only. Don't forward the port to the internet. Remote access needs a separately configured secure tunnel or HTTPS.
- Torrent peers and trackers see your Mac's public IP.
- Harbor stops seeding when a torrent finishes. It uploads while downloading, which keeps peers sending to you.
- Browsers can't play every codec. If a format won't play, use Download and open it in VLC or IINA.
- Built for one owner, not as a public multi-user service.

## Android app

`android/` contains a native Android client (Android 9+) with its own on-phone torrent engine and a "Mac workspace" mode that opens this server. When built, the installer is served at `http://<your-mac>:4310/android/Harbor.apk`. See [android/README.md](android/README.md).

## Project layout

- `scripts/server.ts` — HTTP server: API, auth, live events, file and ZIP streaming.
- `src/lib/engine.ts` — transfer coordinator. `aria2.ts` supervises the torrent engine, and `http-download.ts` is the multi-connection downloader.
- `src/app/ui/` — the web app. `src/app/globals.css` holds the design system.
- `replica/` — architecture notes and verification records.
