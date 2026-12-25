import { randomUUID } from 'node:crypto';
import { mkdir, stat, statfs, readdir, unlink, rename, rm } from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { platform } from 'node:os';
import { torrentMetrics } from './transfer-display';
import { missingTorrentTask } from './torrent-recovery';
import { dataDir, downloadsDir, db, rows, transfer, update, updateIfChanged, ownerId, settings, type Transfer, type Settings } from './store';
import { AppError, safeURL, filename, safeFile } from './security';
import * as aria2 from './aria2';
import { download as httpDownload, stateFileName } from './http-download';
import { loadTrackers, builtInTrackers } from './trackers';
import { Bucket } from './throttle';

export const rpc = aria2.rpc;
const RESERVE = 128 * 1024 * 1024;
// 'bittorrent' carries the full announce list (100+ trackers); it is fetched only while a magnet awaits metadata.
const KEYS = ['gid', 'status', 'totalLength', 'completedLength', 'downloadSpeed', 'uploadSpeed', 'connections', 'numSeeders', 'followedBy', 'dir', 'errorCode', 'errorMessage'];

let engineReady = false;
let timer: NodeJS.Timeout | undefined;
let busy = false;
let stopping = false;
let trackers: string[] = builtInTrackers;
const missing = new Map<string, number>();
const workers = new Map<string, { abort: AbortController; done: Promise<void>; connections: number }>();
const queues = new Map<string, Promise<unknown>>();
const adding = new Set<string>(); // in the engine, but not in the database yet
const deleted = new Set<string>(); // removed by the owner since Harbor started
const httpBucket = new Bucket();
const listeners = new Set<() => void>();
export const onTick = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Serialize all mutations of one transfer (engine tick, user actions, workers). */
export async function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const previous = queues.get(id) || Promise.resolve();
  const p = previous.catch(() => {}).then(fn);
  queues.set(id, p);
  try { return await p; } finally { if (queues.get(id) === p) queues.delete(id); }
}

export const jobDir = (id: string) => path.join(downloadsDir, id);
export async function disk() {
  const s = await statfs(downloadsDir);
  return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) };
}
async function space() { if ((await disk()).free < RESERVE) throw new AppError('Your disk is nearly full. Free some space and try again.', 409); }

function ariaArgs(s: Settings) {
  const session = path.join(dataDir, 'aria2.session');
  // aria2 refuses to start without its input file; recreate it on every launch.
  if (!existsSync(session)) writeFileSync(session, '', { mode: 0o600 });
  return [
    `--dir=${downloadsDir}`, `--input-file=${session}`, `--save-session=${session}`, '--save-session-interval=10',
    '--continue=true', '--force-save=false', '--auto-file-renaming=false', '--allow-overwrite=false',
    `--file-allocation=${platform() === 'linux' ? 'falloc' : 'none'}`, '--disk-cache=64M',
    `--max-overall-download-limit=${s.downloadLimit}`, `--max-overall-upload-limit=${s.uploadLimit}`,
    `--max-concurrent-downloads=${s.maxActiveTorrents}`, '--max-download-result=1000', '--keep-unfinished-download-result=true',
    '--seed-time=0', '--bt-save-metadata=true', '--bt-load-saved-metadata=true', '--bt-remove-unselected-file=false',
    // Discovery: bootstrap DHT even with an empty cache, local peers, peer exchange, and a maintained tracker list.
    '--enable-dht=true', '--enable-dht6=false', `--dht-file-path=${path.join(dataDir, 'dht.dat')}`, '--dht-entry-point=dht.transmissionbt.com:6881',
    '--bt-enable-lpd=true', '--enable-peer-exchange=true',
    ...(s.publicTrackers ? [`--bt-tracker=${trackers.join(',')}`] : []),
    '--bt-tracker-connect-timeout=10', '--bt-tracker-timeout=20',
    // Throughput: more peers, and keep looking for peers until a torrent is really fast (default stops at 50 KB/s).
    '--bt-max-peers=128', '--bt-request-peer-speed-limit=50M', '--bt-max-open-files=256',
    '--enable-color=false', '--console-log-level=warn', '--summary-interval=0', '--no-netrc=true',
  ];
}

export async function startEngine() {
  await mkdir(downloadsDir, { recursive: true });
  // Interrupted direct downloads continue automatically; paused ones stay paused.
  db.prepare("UPDATE transfers SET status='queued',speed=0 WHERE kind='http' AND status='active'").run();
  db.prepare("UPDATE transfers SET speed=0,upload_speed=0 WHERE status!='active'").run();
  applySettings(settings(), false);
  trackers = await loadTrackers(dataDir).catch(() => builtInTrackers);
  if (stopping) return;
  await aria2.start(dataDir, () => ariaArgs(settings()));
  if (stopping) return;
  timer = setInterval(() => void tick(), 1000);
  await tick();
  // Refresh the tracker list daily without restarting the engine.
  setInterval(() => void loadTrackers(dataDir).then(list => { trackers = list; return applySettings(settings()); }).catch(() => {}), 6 * 3600 * 1000).unref();
}

export function engineHealth() {
  return { ready: engineReady, message: engineReady ? 'Torrent engine connected' : aria2.issue, trackers: settings().publicTrackers ? trackers.length : 0 };
}

export async function applySettings(s: Settings, live = true) {
  httpBucket.setRate(s.downloadLimit);
  if (!live || !engineReady) return;
  await rpc('aria2.changeGlobalOption', [{
    'max-overall-download-limit': String(s.downloadLimit), 'max-overall-upload-limit': String(s.uploadLimit),
    'max-concurrent-downloads': String(s.maxActiveTorrents), 'bt-tracker': s.publicTrackers ? trackers.join(',') : '',
  }]).catch(() => {});
}

// ─── Direct (HTTP) downloads ────────────────────────────────────────────────

function httpLabel(source: string) {
  try { return filename(decodeURIComponent(new URL(source).pathname.split('/').pop() || '') || 'download'); } catch { return 'download'; }
}

function startHTTP(t: Transfer) {
  if (workers.has(t.id)) return;
  const abort = new AbortController();
  const entry = { abort, connections: 0, done: Promise.resolve() };
  workers.set(t.id, entry);
  update(t.id, { status: 'active', error: null, speed: 0 });
  entry.done = (async () => {
    try {
      await space();
      await mkdir(jobDir(t.id), { recursive: true });
      const s = settings();
      let lastName = t.name;
      // Adopt the server's file name only while the row still has its automatic name; the owner's renames stick.
      const automatic = t.name === httpLabel(t.source);
      const adopt = (name: string) => {
        const mine = automatic && transfer(t.id)?.name === lastName;
        if (mine) lastName = name;
        return mine ? name : undefined;
      };
      const result = await httpDownload({ source: t.source, name: filename(t.name), validator: t.validator }, jobDir(t.id), {
        signal: abort.signal, connections: s.httpConnections, bucket: httpBucket, reserve: RESERVE,
        freeSpace: async () => (await disk()).free,
        onProgress: p => {
          entry.connections = p.connections;
          update(t.id, { completed: p.completed, total: p.total, speed: p.speed, connections: p.connections, validator: p.validator, name: p.name !== lastName ? adopt(p.name) : undefined });
        },
      });
      update(t.id, { status: 'complete', total: result.total, completed: result.completed, speed: 0, connections: 0, error: null, name: adopt(result.name) });
    } catch (e) {
      if (abort.signal.aborted && !(e instanceof AppError)) return;
      const message = e instanceof AppError ? e.message : 'The source disconnected or could not be reached. Retry to resume.';
      update(t.id, { status: message.startsWith('Paused') ? 'paused' : 'error', speed: 0, connections: 0, error: message });
    } finally { workers.delete(t.id); }
  })();
}

function scheduleHTTP(all: Transfer[]) {
  const limit = settings().maxActiveHttp;
  const queued = all.filter(t => t.kind === 'http' && t.status === 'queued' && !workers.has(t.id))
    .sort((a, b) => b.priority - a.priority || a.created_at.localeCompare(b.created_at));
  for (const t of queued) { if (workers.size >= limit) break; startHTTP(t); }
}

// ─── Torrent polling (one round-trip for every task) ────────────────────────

const statusMap: Record<string, Transfer['status']> = { waiting: 'queued', active: 'active', paused: 'paused', complete: 'complete', error: 'error', removed: 'cancelled' };
const ariaErrors: Record<string, string> = {
  '3': 'The torrent source could not be found.', '12': 'This torrent is already in your list.', '9': 'Not enough disk space for this torrent.', '13': 'A file with this name already exists in the download folder.',
  '16': 'Could not create the download file.', '18': 'Could not create the download folder.', '19': 'The tracker address could not be resolved. Check your internet connection.',
  '24': 'Authorization failed.', '26': 'The torrent file is invalid or corrupt.', '28': 'This torrent could not be added.',
};

async function tick() {
  if (busy || stopping) return;
  busy = true;
  try {
    const all = rows();
    scheduleHTTP(all);
    let lists: unknown[] = [];
    try {
      lists = await aria2.multicall([['aria2.tellActive', KEYS], ['aria2.tellWaiting', 0, 1000, KEYS], ['aria2.tellStopped', 0, 1000, KEYS]]);
      if (lists.some(l => l instanceof Error)) throw lists.find(l => l instanceof Error);
      if (!engineReady) { engineReady = true; await applySettings(settings()); }
    } catch { engineReady = false; }
    if (engineReady) {
      const tasks = (lists as any[][]).flat();
      const byGid = new Map(tasks.map(t => [t.gid, t]));
      const byDir = new Map<string, any>();
      for (const task of tasks) if (!task.followedBy?.length && task.status !== 'removed' && task.dir) byDir.set(path.resolve(task.dir), task);
      const torrents = all.filter(t => t.kind !== 'http' && (['queued', 'active', 'paused'].includes(t.status) || (t.status === 'error' && t.error?.includes('not restored'))));
      const activeGids = torrents.map(t => byGid.get(t.gid!)).filter(task => task?.status === 'active' && !task.followedBy?.length).map(task => task.gid);
      const peerLists = new Map<string, any[]>();
      const peers = await aria2.multicall(activeGids.map(gid => ['aria2.getPeers', gid] as [string, string])).catch(() => []);
      activeGids.forEach((gid, n) => { if (Array.isArray(peers[n])) peerLists.set(gid, peers[n] as any[]); });
      const pending = torrents.filter(t => t.metadata_pending).map(t => byGid.get(t.gid!) || byDir.get(path.resolve(jobDir(t.id))))
        .map(task => task?.followedBy?.length ? byGid.get(task.followedBy[0]) || { gid: task.followedBy[0] } : task).filter(Boolean);
      const info = await aria2.multicall(pending.map(task => ['aria2.tellStatus', task.gid, ['bittorrent']] as [string, ...unknown[]])).catch(() => []);
      pending.forEach((task, n) => { const r = info[n] as any; if (r && !(r instanceof Error) && byGid.has(task.gid)) byGid.get(task.gid).bittorrent = r.bittorrent; });
      const free = (await disk()).free;
      for (const t of torrents) await serial(t.id, () => syncTorrent(t.id, byGid, byDir, peerLists, free));
      for (const task of tasks) await dropOrphan(task);
    }
    for (const fn of listeners) { try { fn(); } catch { /* listener errors never stop the engine */ } }
  } catch { /* a tick must never crash the server */ } finally { busy = false; }
}

/** A restarted engine restores its saved session, including torrents deleted or cancelled while it was down. */
async function dropOrphan(task: any) {
  const dir = path.resolve(task.dir || '/'), id = path.basename(dir);
  if (path.dirname(dir) !== downloadsDir || !/^[a-f0-9-]{36}$/.test(id) || adding.has(id)) return;
  const wanted = () => { const t = transfer(id); return t && (t.status !== 'cancelled' || !['active', 'waiting', 'paused'].includes(task.status)); };
  if (wanted()) return;
  await serial(id, async () => {
    if (adding.has(id) || wanted()) return; // re-check: a retry may have been running
    await removeTask(task.gid);
    if (deleted.has(id)) await rm(jobDir(id), { recursive: true, force: true });
  });
}

/** Remove a task and wait until the engine has closed its files. */
async function removeTask(gid: string) {
  await rpc('aria2.forceRemove', [gid]).catch(() => {});
  for (let n = 0; n < 30; n++) {
    const task = await rpc('aria2.tellStatus', [gid, ['status']]).catch(() => null);
    if (!task || !['active', 'waiting', 'paused'].includes(task.status)) break;
    await new Promise(r => setTimeout(r, 100));
  }
  await rpc('aria2.removeDownloadResult', [gid]).catch(() => {});
}

async function syncTorrent(id: string, byGid: Map<string, any>, byDir: Map<string, any>, peerLists: Map<string, any[]>, free: number) {
  const t = transfer(id);
  if (!t || t.status === 'complete' || t.status === 'cancelled') return;
  let task = t.gid ? byGid.get(t.gid) : undefined;
  if (!task || task.status === 'removed') task = byDir.get(path.resolve(jobDir(id)));
  if (!task) {
    // The engine restarts with new task IDs; give it a few ticks to restore its session before giving up.
    const n = (missing.get(id) || 0) + 1;
    missing.set(id, n);
    if (n >= 5 && t.status !== 'error') update(id, { status: 'error', speed: 0, error: 'Torrent was not restored by the engine. Retry to add it again.' });
    return;
  }
  missing.delete(id);
  if (task.followedBy?.length) {
    // Magnet metadata arrived: the payload continues as a new engine task.
    updateIfChanged(t, { gid: task.followedBy[0], awaiting_selection: t.awaiting_selection === 2 ? 1 : t.awaiting_selection, error: null });
    return;
  }
  // Metadata is known for everything except magnets still waiting for it.
  if (!t.metadata_pending && !task.bittorrent) task = { ...task, bittorrent: { info: { name: t.name } } };
  const status = statusMap[task.status] || 'queued';
  const peerList = peerLists.get(task.gid);
  const metrics = torrentMetrics(t.kind, task);
  const fields: Partial<Record<keyof Transfer, unknown>> = {
    gid: task.gid, status, ...metrics,
    upload_speed: Number(task.uploadSpeed || 0),
    peers: peerList ? peerList.length : status === 'active' ? metrics.connections : 0,
    seeders: peerList ? peerList.filter(p => p.seeder === 'true').length : metrics.seeders,
    // Adopt the torrent's own name once, when its metadata first arrives; later renames by the owner stick.
    name: t.metadata_pending && !metrics.metadata_pending && task.bittorrent?.info?.name ? String(task.bittorrent.info.name).slice(0, 240) : undefined,
    error: status === 'error' ? (ariaErrors[task.errorCode] || `Torrent engine error ${task.errorCode}: ${task.errorMessage || 'Retry or check that the source is still available.'}`) : status === t.status ? t.error : null,
  };
  if (status !== 'active') { fields.speed = 0; fields.upload_speed = 0; }
  if (t.error?.startsWith('Paused because') && status === 'paused') fields.error = t.error;
  updateIfChanged(t, fields);
  if (status === 'active' && free < RESERVE) {
    await rpc('aria2.forcePause', [task.gid]).catch(() => {});
    update(id, { status: 'paused', speed: 0, error: 'Paused because your disk is nearly full.' });
  }
}

// ─── Commands ────────────────────────────────────────────────────────────────

export type AddOptions = { name?: string; folderId?: string | null; chooseFiles?: boolean; infoHash?: string };

// Never announce private torrents to public trackers. Read from the file itself, so a retry knows it too.
const privateTorrent = (base64: string) => Buffer.from(base64, 'base64').includes('7:privatei1e');

export async function add(source: string, kind: Transfer['kind'], o: AddOptions = {}) {
  await space();
  if (kind === 'http') await safeURL(source);
  if (kind === 'magnet') {
    let valid = false;
    try { valid = new URL(source).searchParams.getAll('xt').some(xt => /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.test(xt)); } catch { /* invalid */ }
    if (!valid) throw new AppError('That isn’t a valid magnet link. It should start with magnet:?xt=urn:btih:');
    const hash = new URL(source).searchParams.getAll('xt').map(x => x.split(':').pop()!.toLowerCase()).find(Boolean);
    const duplicate = rows().find(t => t.kind === 'magnet' && t.status !== 'cancelled' && t.source.toLowerCase().includes(hash!));
    if (duplicate) throw new AppError(`This torrent is already in your list as “${duplicate.name}”.`, 409);
  }
  if (kind !== 'http' && !engineReady) throw new AppError(aria2.issue, 503);
  if (o.infoHash) {
    // The engine refuses to run one torrent twice.
    const lists = await aria2.multicall([['aria2.tellActive', ['dir', 'infoHash']], ['aria2.tellWaiting', 0, 1000, ['dir', 'infoHash']]]);
    const running = (lists.filter(Array.isArray) as any[][]).flat().find(task => task.infoHash === o.infoHash);
    const duplicate = running && transfer(path.basename(running.dir));
    if (duplicate) throw new AppError(`This torrent is already in your list as “${duplicate.name}”.`, 409);
  }
  if (o.folderId && !db.prepare('SELECT id FROM folders WHERE id=? AND owner_id=?').get(o.folderId, ownerId)) throw new AppError('Folder not found.');
  const id = randomUUID();
  let label = o.name;
  if (!label) {
    if (kind === 'http') label = httpLabel(source);
    else { try { label = new URL(source).searchParams.get('dn') || ''; } catch { label = ''; } label = label.slice(0, 200) || 'Fetching torrent details…'; }
  }
  let gid: string | null = null;
  const options: Record<string, string> = { dir: jobDir(id) };
  if (kind === 'torrent' && privateTorrent(source)) options['bt-tracker'] = '';
  if (o.chooseFiles && kind === 'magnet') options['pause-metadata'] = 'true';
  if (o.chooseFiles && kind === 'torrent') options.pause = 'true';
  adding.add(id);
  try {
    await mkdir(jobDir(id), { recursive: true });
    if (kind === 'torrent') gid = await rpc('aria2.addTorrent', [source, [], options], 20000);
    if (kind === 'magnet') gid = await rpc('aria2.addUri', [[source], options]);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO transfers(id,owner_id,name,source,kind,status,gid,folder_id,created_at,updated_at,metadata_pending,awaiting_selection) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, ownerId, label, source, kind, o.chooseFiles && kind === 'torrent' ? 'paused' : 'queued', gid, o.folderId || null, now, now, kind === 'magnet' ? 1 : 0, o.chooseFiles ? (kind === 'magnet' ? 2 : 1) : 0);
  } catch (e) {
    await rm(jobDir(id), { recursive: true, force: true });
    throw e;
  } finally { adding.delete(id); }
  void tick();
  return id;
}

async function stopWorker(id: string) {
  const worker = workers.get(id);
  if (!worker) return;
  worker.abort.abort();
  await worker.done;
}

async function readdTorrent(t: Transfer) {
  const existing = (await findTask(jobDir(t.id)));
  if (existing && ['active', 'waiting', 'paused'].includes(existing.status)) {
    update(t.id, { gid: existing.gid });
    if (existing.status === 'paused') await rpc('aria2.unpause', [existing.gid]);
    return;
  }
  const options: Record<string, string> = { dir: jobDir(t.id) };
  if (t.kind === 'torrent' && privateTorrent(t.source)) options['bt-tracker'] = '';
  if (t.selection) options['select-file'] = t.selection;
  if (t.awaiting_selection === 2) options['pause-metadata'] = 'true';
  const gid = t.kind === 'torrent' ? await rpc('aria2.addTorrent', [t.source, [], options], 20000) : await rpc('aria2.addUri', [[t.source], options]);
  update(t.id, { gid, metadata_pending: t.kind === 'magnet' && !t.total ? 1 : 0 });
}

async function findTask(dir: string) {
  const lists = await aria2.multicall([['aria2.tellActive', KEYS], ['aria2.tellWaiting', 0, 1000, KEYS], ['aria2.tellStopped', 0, 1000, KEYS]]);
  return (lists.filter(Array.isArray) as any[][]).flat().find(task => !task.followedBy?.length && task.status !== 'removed' && task.dir && path.resolve(task.dir) === path.resolve(dir)) || null;
}

export async function action(id: string, name: string, payload: any = {}) {
  return serial(id, async () => {
    if (['pause', 'cancel', 'delete'].includes(name)) await stopWorker(id);
    const t = transfer(id); // after stopWorker: the download may have finished at that very moment
    if (!t) throw new AppError('Transfer not found.', 404);
    const torrent = t.kind !== 'http';
    switch (name) {
      case 'pause': {
        if (!['active', 'queued'].includes(t.status)) throw new AppError('This transfer is not running.');
        if (torrent && t.gid) await rpc('aria2.forcePause', [t.gid]).catch(e => { if (!missingTorrentTask(e)) throw e; });
        update(id, { status: 'paused', speed: 0, upload_speed: 0, error: null });
        break;
      }
      case 'resume': case 'retry': {
        if (!['paused', 'error', 'cancelled'].includes(t.status)) throw new AppError('This transfer is already running.');
        await space();
        if (torrent) {
          if (!engineReady) throw new AppError(aria2.issue, 503);
          let resumed = false;
          if (t.status === 'paused' && t.gid) resumed = await rpc('aria2.unpause', [t.gid]).then(() => true).catch(() => false);
          if (!resumed) await readdTorrent(t);
        }
        // A magnet still fetching its file list keeps waiting for the owner's choice.
        update(id, { status: 'queued', error: null, awaiting_selection: t.awaiting_selection === 2 ? 2 : 0 });
        break;
      }
      case 'cancel': case 'delete': {
        if (name === 'cancel' && t.status === 'complete') throw new AppError('This transfer is already complete.');
        if (torrent && t.gid && !['complete', 'cancelled'].includes(t.status)) await removeTask(t.gid);
        update(id, { status: 'cancelled', speed: 0, upload_speed: 0 });
        if (name === 'delete') {
          deleted.add(id);
          await rm(jobDir(id), { recursive: true, force: true });
          db.prepare('DELETE FROM transfers WHERE id=? AND owner_id=?').run(id, ownerId);
        }
        break;
      }
      case 'move': {
        if (payload.folderId && !db.prepare('SELECT id FROM folders WHERE id=? AND owner_id=?').get(payload.folderId, ownerId)) throw new AppError('Folder not found.');
        update(id, { folder_id: payload.folderId || null });
        break;
      }
      case 'rename': update(id, { name: filename(String(payload.name || '').trim()) }); break;
      case 'prioritize': {
        const top = (db.prepare('SELECT MAX(priority) AS p FROM transfers WHERE owner_id=?').get(ownerId) as any)?.p || 0;
        update(id, { priority: top + 1 });
        if (torrent && t.gid && t.status === 'queued') await rpc('aria2.changePosition', [t.gid, 0, 'POS_SET']).catch(() => {});
        break;
      }
      case 'select': {
        const indices = payload.indices;
        if (!torrent || !t.gid || !Array.isArray(indices) || !indices.length || indices.some((i: any) => !Number.isInteger(i) || i < 1)) throw new AppError('Select at least one file.');
        const list = await rpc('aria2.getFiles', [t.gid]);
        if (indices.some((i: number) => !list.some((f: any) => Number(f.index) === i))) throw new AppError('Unknown torrent file.');
        await rpc('aria2.changeOption', [t.gid, { 'select-file': indices.join(',') }]);
        update(id, { selection: indices.join(',') });
        if (payload.start) {
          await rpc('aria2.unpause', [t.gid]).catch(() => {});
          update(id, { awaiting_selection: 0, status: 'queued', error: null });
        }
        break;
      }
      default: throw new AppError('Unknown transfer action.');
    }
    void tick();
    return { ok: true };
  });
}

export async function bulk(name: 'pause' | 'resume' | 'delete', ids?: string[]) {
  const eligible: Record<string, string[]> = { pause: ['active', 'queued'], resume: ['paused', 'error'], delete: ['queued', 'active', 'paused', 'complete', 'error', 'cancelled'] };
  const targets = rows().filter(t => (ids ? ids.includes(t.id) : true) && eligible[name].includes(t.status) && !(name === 'resume' && t.awaiting_selection === 1));
  let done = 0;
  for (const t of targets) { try { await action(t.id, name); done++; } catch { /* report count; individual errors show on rows */ } }
  return { ok: true, count: done };
}

export async function updateSettings(next: Settings) {
  await applySettings(next);
  scheduleHTTP(rows());
}

// ─── Files ───────────────────────────────────────────────────────────────────

// The engine keeps a magnet's metadata as <info hash>.torrent; any other .torrent is a file the owner downloaded.
const hidden = (name: string) => name.endsWith('.aria2') || /^[a-f0-9]{40}\.torrent$/.test(name) || name.startsWith('.harbor-') || name === stateFileName;

export async function files(id: string) {
  const t = transfer(id);
  if (!t) throw new AppError('Transfer not found.', 404);
  if (t.status !== 'complete') return [];
  const list: { path: string; name: string; size: number; modified: string }[] = [];
  async function walk(dir: string) {
    for (const f of await readdir(dir, { withFileTypes: true })) {
      if (f.isSymbolicLink() || hidden(f.name)) continue;
      const p = path.join(dir, f.name);
      if (f.isDirectory()) await walk(p);
      else if (f.isFile()) { const s = await stat(p); list.push({ path: path.relative(jobDir(id), p), name: f.name, size: s.size, modified: s.mtime.toISOString() }); }
    }
  }
  await walk(jobDir(id)).catch(() => {});
  return list.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

export async function torrentFiles(id: string) {
  const t = transfer(id);
  if (!t) throw new AppError('Transfer not found.', 404);
  if (t.kind === 'http' || t.status === 'complete' || !t.gid || !engineReady) return [];
  const list = await rpc('aria2.getFiles', [t.gid]).catch(() => []);
  return list.filter((f: any) => f.path && !f.path.startsWith('[METADATA]')).map((f: any) => ({
    index: Number(f.index), name: path.relative(jobDir(id), f.path), size: Number(f.length), completed: Number(f.completedLength), selected: f.selected === 'true',
  }));
}

const clients: Record<string, string> = { qB: 'qBittorrent', TR: 'Transmission', UT: 'µTorrent', UM: 'µTorrent Mac', LT: 'libtorrent', lt: 'rTorrent', DE: 'Deluge', AZ: 'Vuze', BI: 'BiglyBT', A2: 'aria2', BC: 'BitComet', FD: 'Free Download Manager', XL: 'Xunlei', SD: 'Thunder', TL: 'Tribler', KT: 'KTorrent', BT: 'BitTorrent', FW: 'FrostWire', WW: 'WebTorrent', PI: 'PicoTorrent', HL: 'Halite', LW: 'LimeWire', TX: 'Tixati' };
export function peerClient(peerId: string) {
  let raw = '';
  try { raw = decodeURIComponent(peerId || ''); } catch { raw = peerId || ''; }
  const m = raw.match(/^-([A-Za-z0-9]{2})([A-Za-z0-9]{4})-/);
  if (m) {
    const name = clients[m[1]] || m[1];
    const v = m[2].replace(/[A-Za-z]/g, c => String(c.toUpperCase().charCodeAt(0) - 55));
    return `${name} ${v.slice(0, 1)}.${v.slice(1, 2)}.${v.slice(2, 3)}`;
  }
  if (raw.startsWith('M')) return 'Mainline';
  if (raw.startsWith('T')) return 'BitTornado';
  return 'Unknown client';
}
function bitfieldProgress(hex: string, pieces: number) {
  if (!hex || !pieces) return 0;
  let set = 0;
  for (const c of hex) { let v = parseInt(c, 16); while (v) { set += v & 1; v >>= 1; } }
  return Math.min(1, set / pieces);
}

export async function details(id: string) {
  const t = transfer(id);
  if (!t) throw new AppError('Transfer not found.', 404);
  const base = { id: t.id, kind: t.kind, link: '', files: [] as any[], peers: [] as any[], connections: workers.get(id)?.connections ?? t.connections ?? 0, infoHash: null as string | null, pieces: 0 };
  if (t.kind === 'http') return { ...base, link: t.source };
  if (t.kind === 'magnet') base.link = t.source;
  if (!engineReady || !t.gid || t.status === 'complete') {
    if (t.kind === 'torrent') base.link = '';
    return { ...base, files: t.status === 'complete' ? (await files(id)).map((f, n) => ({ index: n + 1, name: f.path, size: f.size, completed: f.size, selected: true })) : [] };
  }
  const [status, list, peers] = await aria2.multicall([['aria2.tellStatus', t.gid, ['infoHash', 'numPieces', 'bittorrent']], ['aria2.getFiles', t.gid], ['aria2.getPeers', t.gid]]);
  const s = status instanceof Error ? {} as any : status as any;
  if (s.infoHash && !base.link) base.link = `magnet:?xt=urn:btih:${s.infoHash}&dn=${encodeURIComponent(t.name)}`;
  return {
    ...base,
    infoHash: s.infoHash || null,
    pieces: Number(s.numPieces || 0),
    files: Array.isArray(list) ? list.filter((f: any) => f.path && !f.path.startsWith('[METADATA]')).map((f: any) => ({ index: Number(f.index), name: path.relative(jobDir(id), f.path), size: Number(f.length), completed: Number(f.completedLength), selected: f.selected === 'true' })) : [],
    peers: Array.isArray(peers) ? (peers as any[]).map(p => ({
      address: p.ip.includes(':') ? `[${p.ip}]:${p.port}` : `${p.ip}:${p.port}`, client: peerClient(p.peerId),
      down: Number(p.downloadSpeed || 0), up: Number(p.uploadSpeed || 0), seeder: p.seeder === 'true',
      progress: p.seeder === 'true' ? 1 : bitfieldProgress(p.bitfield, Number(s.numPieces || 0)),
    })).sort((a, b) => b.down - a.down).slice(0, 200) : [],
  };
}

export async function fileAction(id: string, payload: any) {
  return serial(id, async () => {
    const t = transfer(id);
    if (!t || t.status !== 'complete') throw new AppError('Only completed files can be changed.');
    const p = await safeFile(jobDir(id), payload.path);
    if (!(await stat(p)).isFile()) throw new AppError('Choose a file.');
    if (payload.action === 'delete') await unlink(p);
    else if (payload.action === 'rename') {
      const dest = path.join(path.dirname(p), filename(String(payload.name || '').trim()));
      // On a case-insensitive disk "a.txt" and "A.txt" are the same file, which is a valid rename.
      const [from, to] = [await stat(p), await stat(dest).catch(() => null)];
      if (to && !(to.ino === from.ino && dest.toLowerCase() === p.toLowerCase())) throw new AppError('A file with that name already exists.', 409);
      await rename(p, dest);
    } else throw new AppError('Unknown file action.');
    return { ok: true };
  });
}

export async function stopEngine() {
  stopping = true;
  clearInterval(timer);
  for (const w of workers.values()) w.abort.abort();
  await Promise.all([...workers.values()].map(w => w.done));
  await aria2.stop();
}

export async function diagnostics() {
  const global = await rpc('aria2.getGlobalOption');
  const stat = await rpc('aria2.getGlobalStat');
  return {
    globalDownloadLimit: global['max-overall-download-limit'], globalUploadLimit: global['max-overall-upload-limit'],
    maxConcurrent: global['max-concurrent-downloads'], maxPeers: global['bt-max-peers'], dht: global['enable-dht'],
    trackers: (global['bt-tracker'] || '').split(',').filter(Boolean).length, active: Number(stat.numActive), waiting: Number(stat.numWaiting),
  };
}
