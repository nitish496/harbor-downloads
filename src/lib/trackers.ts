import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Long-running public trackers. Magnets often carry one or two trackers (or none), so
 * without extra announce targets aria2 depends on a cold DHT and metadata can take minutes.
 * Private torrents never receive these (see engine.ts).
 */
export const builtInTrackers = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://opentracker.io:6969/announce',
  'udp://tracker-udp.gbitt.info:80/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://p4p.arenabg.com:1337/announce',
  'udp://tracker1.bt.moack.co.kr:80/announce',
  'udp://isk.richardsw.club:6969/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://retracker01-msk-virt.corbina.net:80/announce',
  'udp://bt.ktrackers.com:6666/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'https://tracker.tamersunion.org:443/announce',
  'http://tracker.openbittorrent.com:80/announce',
];

const LIST_URL = 'https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_best.txt';
const MAX_AGE = 24 * 3600 * 1000;

export function parseTrackerList(text: string) {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.length > 300 || /[\s,]/.test(value)) continue;
    try {
      const url = new URL(value);
      if (!['udp:', 'http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.username || url.password) continue;
      out.push(url.href);
    } catch { /* skip malformed */ }
  }
  return out;
}

export function mergeTrackers(...lists: string[][]) {
  return [...new Set(lists.flat())].slice(0, 120);
}

/** Cached list first; refresh in the background at most daily. Never throws. */
export async function loadTrackers(dataDir: string, fetcher: typeof fetch = fetch) {
  const cache = path.join(dataDir, 'trackers.txt');
  let cached: string[] = [];
  let fresh = false;
  try {
    const info = await stat(cache);
    cached = parseTrackerList(await readFile(cache, 'utf8'));
    fresh = Date.now() - info.mtimeMs < MAX_AGE;
  } catch { /* first run */ }
  if (!fresh) {
    try {
      const response = await fetcher(LIST_URL, { signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        const list = parseTrackerList((await response.text()).slice(0, 200_000));
        if (list.length >= 5) { cached = list; await writeFile(cache, list.join('\n') + '\n', { mode: 0o600 }); }
      }
    } catch { /* offline is fine: built-ins still apply */ }
  }
  return mergeTrackers(cached, builtInTrackers);
}
