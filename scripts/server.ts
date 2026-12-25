import next from 'next';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces, hostname } from 'node:os';
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import parseTorrent from 'parse-torrent';
import QRCode from 'qrcode';
import { db, ownerId, rows, transfer, verifyKey, authenticated, login, logout, accessKeyPath, settings, saveSettings } from '../src/lib/store';
import { startEngine, stopEngine, add, action, bulk, files, torrentFiles, details, fileAction, jobDir, disk, engineHealth, diagnostics, onTick, updateSettings } from '../src/lib/engine';
import { AppError, safeFile, filename } from '../src/lib/security';
import { streamZip, zipSize, type ZipEntry } from '../src/lib/zip';
import { srtToVtt } from '../src/lib/subtitles';

// A personal server must not die on one bad request or engine hiccup. Log and keep serving.
process.on('unhandledRejection', e => console.error('Harbor: unhandled rejection —', e instanceof Error ? e.message : e));
process.on('uncaughtException', e => console.error('Harbor: uncaught exception —', e instanceof Error ? e.stack : e));

const port = Number(process.env.HARBOR_PORT || 4310);
const dev = process.argv.includes('--dev');
const app = next({ dev, hostname: '0.0.0.0', port });
await app.prepare();
const handle = app.getRequestHandler();

const ips = () => Object.values(networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal).map(i => i!.address);
const localName = () => { const h = hostname().toLowerCase().replace(/\.local$/, ''); return /^[a-z0-9-]{1,63}$/.test(h) ? `${h}.local` : null; };
const allowedHosts = () => new Set(['localhost', '127.0.0.1', ...ips(), ...(localName() ? [localName()!] : [])].map(h => `${h}:${port}`));
const phoneUrls = () => [...(localName() ? [`http://${localName()}:${port}`] : []), ...ips().map(ip => `http://${ip}:${port}`)];

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
async function body(req: IncomingMessage) {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const part of req) {
    size += part.length;
    if (size > 6 * 1024 * 1024) throw new AppError('Torrent file is too large (max 4 MB of metadata). Downloaded files themselves have no size limit.', 413);
    parts.push(part);
  }
  let value: any;
  try { value = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw new AppError('Invalid request.'); }
  if (!value || typeof value !== 'object') throw new AppError('Invalid request.');
  return value;
}

// ─── Live state ──────────────────────────────────────────────────────────────
const history: { down: number[]; up: number[] } = { down: [], up: [] };
let snapshot = '';
async function computeState() {
  const all = rows();
  const down = all.reduce((n, t) => n + (t.status === 'active' ? t.speed : 0), 0);
  const up = all.reduce((n, t) => n + (t.status === 'active' ? t.upload_speed : 0), 0);
  return {
    transfers: all.map(({ source, validator, ...t }) => t),
    folders: db.prepare('SELECT id,name FROM folders WHERE owner_id=? ORDER BY name COLLATE NOCASE').all(ownerId),
    disk: await disk(), engine: engineHealth(), phoneUrls: phoneUrls(), settings: settings(),
    speed: { down, up }, history, time: Date.now(),
  };
}
const streams = new Set<{ res: ServerResponse; cookie: string | undefined; checked: number }>();
async function publish() {
  const state = await computeState();
  history.down.push(state.speed.down); history.up.push(state.speed.up);
  if (history.down.length > 120) { history.down.shift(); history.up.shift(); }
  snapshot = JSON.stringify(state);
  for (const client of streams) {
    if (Date.now() - client.checked > 30000) {
      client.checked = Date.now();
      if (!authenticated(client.cookie)) { client.res.end(); streams.delete(client); continue; }
    }
    client.res.write(`event: state\ndata: ${snapshot}\n\n`);
  }
}
onTick(() => void publish().catch(() => {}));
const heartbeat = setInterval(() => { for (const c of streams) c.res.write(': ping\n\n'); }, 15000);

// ─── Files ───────────────────────────────────────────────────────────────────
const types: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.nfo': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
};

async function serveFile(req: IncomingMessage, res: ServerResponse, id: string, url: URL) {
  const t = transfer(id);
  if (!t || t.status !== 'complete') throw new AppError('This file is not ready yet.', 404);
  const full = await safeFile(jobDir(id), url.searchParams.get('path') || '');
  const s = await stat(full);
  if (!s.isFile()) throw new AppError('Choose a file.');
  const ext = path.extname(full).toLowerCase();
  const security = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'Cross-Origin-Resource-Policy': 'same-origin' };
  if (url.searchParams.get('vtt') === '1' && ['.srt', '.vtt'].includes(ext)) {
    if (s.size > 8 * 1024 * 1024) throw new AppError('Subtitle file is too large.');
    const text = await readFile(full, 'utf8');
    const out = Buffer.from(ext === '.vtt' ? text : srtToVtt(text));
    res.writeHead(200, { ...security, 'Content-Type': 'text/vtt; charset=utf-8', 'Content-Length': out.length });
    res.end(out);
    return;
  }
  const inline = url.searchParams.get('inline') === '1' && !!types[ext];
  const headers: Record<string, string | number> = {
    ...security,
    'Content-Type': inline ? types[ext] : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`,
    'Accept-Ranges': 'bytes',
    // Lets a browser resume an interrupted copy of a big file.
    ETag: `"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`, 'Last-Modified': s.mtime.toUTCString(),
  };
  let start = 0, end = s.size - 1, status = 200;
  // Anything but one plain range (or a resume of a file that has changed since) gets the whole file.
  const m = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  const resume = req.headers['if-range'];
  if (m && (m[1] || m[2]) && (!resume || resume === headers.ETag || resume === headers['Last-Modified'])) {
    if (!m[1]) start = Math.max(0, s.size - Number(m[2])); else start = Number(m[1]);
    if (m[1] && m[2]) end = Math.min(Number(m[2]), end);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= s.size) { res.writeHead(416, { 'Content-Range': `bytes */${s.size}` }); res.end(); return; }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${s.size}`;
  }
  headers['Content-Length'] = s.size ? end - start + 1 : 0;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !s.size) { res.end(); return; }
  const stream = createReadStream(full, { start, end, highWaterMark: 1024 * 1024 });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function serveZip(req: IncomingMessage, res: ServerResponse, id: string) {
  const t = transfer(id);
  if (!t || t.status !== 'complete') throw new AppError('This download is not ready yet.', 404);
  const list = await files(id);
  if (!list.length) throw new AppError('This download has no files left.', 404);
  // Torrent names are free text: make a safe folder name instead of refusing the download.
  const root = t.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200).toWellFormed().replace(/^\.+$/, '') || 'Harbor download';
  const entries: ZipEntry[] = [];
  for (const f of list) {
    const full = await safeFile(jobDir(id), f.path);
    const s = await stat(full);
    entries.push({ name: `${root}/${f.path.split(path.sep).join('/')}`, path: full, size: s.size, mtime: s.mtime });
  }
  res.writeHead(200, {
    'Content-Type': 'application/zip', 'Content-Length': zipSize(entries), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(root + '.zip')}`,
  });
  if (req.method === 'HEAD') { res.end(); return; }
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try { await streamZip(res, entries, abort.signal); res.end(); } catch { res.destroy(); }
}

// ─── Routes ──────────────────────────────────────────────────────────────────
const attempts = new Map<string, { count: number; since: number }>();
const cookieAge = 30 * 86400;

const server = createServer(async (req, res) => {
  const host = (req.headers.host || '').toLowerCase();
  if (!allowedHosts().has(host)) { json(res, 403, { error: 'Unrecognized host. Use an address shown in Harbor settings.' }); return; }
  let url: URL;
  try { url = new URL(req.url || '/', `http://${host}`); } catch { json(res, 400, { error: 'Invalid address.' }); return; }
  // Public route: only the personally built APK, no key or user files.
  if (url.pathname === '/android/Harbor.apk' && ['GET', 'HEAD'].includes(req.method || '')) {
    const apk = path.resolve('android/dist/Harbor.apk');
    try {
      const info = await stat(apk);
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': 'attachment; filename="Harbor.apk"', 'Content-Length': info.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') res.end();
      else { const stream = createReadStream(apk); stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res); }
    } catch { json(res, 404, { error: 'The Android app has not been built yet.' }); }
    return;
  }
  if (!url.pathname.startsWith('/api/')) { await handle(req, res); return; }
  try {
    const method = req.method || 'GET';
    if (!['GET', 'HEAD'].includes(method) && req.headers.origin !== `http://${host}`) throw new AppError('Request origin did not match this app.', 403);
    if (url.pathname === '/api/login' && method === 'POST') {
      const ip = req.socket.remoteAddress || 'unknown';
      let a = attempts.get(ip);
      if (!a || Date.now() - a.since > 15 * 60000) { a = { count: 0, since: Date.now() }; attempts.set(ip, a); }
      if (a.count >= 10) throw new AppError('Too many attempts. Try again in 15 minutes.', 429);
      a.count++;
      const b = await body(req);
      if (!verifyKey(String(b.key || '').trim())) throw new AppError('That access key doesn’t match. Check data/access-key.txt on your Mac.', 401);
      attempts.delete(ip);
      res.setHeader('Set-Cookie', `harbor_session=${login()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${cookieAge}`);
      json(res, 200, { ok: true });
      return;
    }
    if (!authenticated(req.headers.cookie)) throw new AppError('Sign in to access your downloads.', 401);
    if (url.pathname === '/api/logout' && method === 'POST') {
      logout(req.headers.cookie);
      res.setHeader('Set-Cookie', 'harbor_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      json(res, 200, { ok: true });
      return;
    }
    if (url.pathname === '/api/events' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`retry: 2000\nevent: state\ndata: ${snapshot || JSON.stringify(await computeState())}\n\n`);
      const client = { res, cookie: req.headers.cookie, checked: Date.now() };
      streams.add(client);
      req.on('close', () => streams.delete(client));
      return;
    }
    if (url.pathname === '/api/state' && method === 'GET') { json(res, 200, await computeState()); return; }
    if (url.pathname === '/api/diagnostics' && method === 'GET') { json(res, 200, await diagnostics()); return; }
    if (url.pathname === '/api/qr' && method === 'GET') {
      const text = url.searchParams.get('text') || '';
      if (!phoneUrls().includes(text)) throw new AppError('Unknown address.', 404);
      const svg = await QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0b0c0e', light: '#ffffff' } });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      res.end(svg);
      return;
    }
    if (url.pathname === '/api/settings' && method === 'POST') {
      const next = saveSettings(await body(req));
      await updateSettings(next);
      json(res, 200, next);
      return;
    }
    if (url.pathname === '/api/transfers' && method === 'POST') {
      const b = await body(req);
      if (typeof b.source !== 'string' || b.source.length > 64000) throw new AppError('Paste a download link or magnet.');
      // Several links at once: one per line.
      const sources = [...new Set(b.source.split(/\s*\n\s*/).map((s: string) => s.trim()).filter(Boolean))].slice(0, 50) as string[];
      if (!sources.length) throw new AppError('Paste a download link or magnet.');
      const ids: string[] = [], errors: string[] = [];
      for (const source of sources) {
        try { ids.push(await add(source, source.toLowerCase().startsWith('magnet:') ? 'magnet' : 'http', { folderId: b.folderId || null, chooseFiles: !!b.chooseFiles })); }
        catch (e) { if (sources.length === 1) throw e; errors.push(e instanceof AppError ? e.message : 'Could not add a link.'); }
      }
      if (!ids.length) throw new AppError(`None of these links could be added. ${[...new Set(errors)].join(' ')}`);
      json(res, 201, { id: ids[0], ids, errors });
      return;
    }
    if (url.pathname === '/api/torrent' && method === 'POST') {
      const b = await body(req);
      if (typeof b.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64)) throw new AppError('Choose a valid .torrent file.');
      const buffer = Buffer.from(b.base64, 'base64');
      if (!buffer.length || buffer.length > 4 * 1024 * 1024) throw new AppError('Torrent files can be up to 4 MB. (This limits the small .torrent file only — the download itself has no size limit.)');
      let parsed: any;
      try {
        parsed = await parseTorrent(buffer);
        if (!parsed.files?.length || parsed.files.some((f: any) => path.isAbsolute(f.path) || f.path.split(/[\\/]/).some((part: string) => part === '..' || part === '.') || f.path.includes('\0'))) throw new Error('Unsafe torrent paths');
      } catch { throw new AppError('This isn’t a valid .torrent file.'); }
      const label = String(parsed.name || b.name || 'Torrent download').replace(/\.torrent$/i, '').replace(/[\x00-\x1f/\\]/g, ' ').trim().slice(0, 240) || 'Torrent download';
      json(res, 201, { id: await add(b.base64, 'torrent', { name: label, folderId: b.folderId || null, chooseFiles: !!b.chooseFiles, infoHash: parsed.infoHash }) });
      return;
    }
    if (url.pathname === '/api/transfers/bulk' && method === 'POST') {
      const b = await body(req);
      if (!['pause', 'resume', 'delete'].includes(b.action)) throw new AppError('Unknown bulk action.');
      if (b.ids !== undefined && (!Array.isArray(b.ids) || b.ids.some((x: unknown) => typeof x !== 'string'))) throw new AppError('Invalid selection.');
      json(res, 200, await bulk(b.action, b.ids));
      return;
    }
    if (url.pathname === '/api/folders' && method === 'POST') {
      const b = await body(req);
      const name = filename(String(b.name || '').trim());
      const id = randomUUID(), now = new Date().toISOString();
      try { db.prepare('INSERT INTO folders VALUES(?,?,?,?,?)').run(id, ownerId, name, now, now); } catch { throw new AppError('A folder with that name already exists.', 409); }
      json(res, 201, { id });
      return;
    }
    const folder = url.pathname.match(/^\/api\/folders\/([a-f0-9-]{36})$/);
    if (folder && method === 'POST') {
      const b = await body(req);
      if (b.action === 'delete') db.prepare('DELETE FROM folders WHERE id=? AND owner_id=?').run(folder[1], ownerId);
      else if (b.action === 'rename') {
        try { db.prepare('UPDATE folders SET name=?,updated_at=? WHERE id=? AND owner_id=?').run(filename(String(b.name || '').trim()), new Date().toISOString(), folder[1], ownerId); }
        catch (e) { throw e instanceof AppError ? e : new AppError('A folder with that name already exists.', 409); }
      } else throw new AppError('Unknown folder action.');
      json(res, 200, { ok: true });
      return;
    }
    const t = url.pathname.match(/^\/api\/transfers\/([a-f0-9-]{36})$/);
    if (t && method === 'POST') { const b = await body(req); json(res, 200, await action(t[1], b.action, b)); return; }
    if (t && method === 'GET') { json(res, 200, await details(t[1])); return; }
    const f = url.pathname.match(/^\/api\/files\/([a-f0-9-]{36})$/);
    if (f && method === 'GET') { json(res, 200, { files: await files(f[1]), torrentFiles: await torrentFiles(f[1]) }); return; }
    const zip = url.pathname.match(/^\/api\/zip\/([a-f0-9-]{36})$/);
    if (zip && ['GET', 'HEAD'].includes(method)) { await serveZip(req, res, zip[1]); return; }
    const file = url.pathname.match(/^\/api\/file\/([a-f0-9-]{36})$/);
    if (file && ['GET', 'HEAD'].includes(method)) { await serveFile(req, res, file[1], url); return; }
    if (file && method === 'POST') { json(res, 200, await fileAction(file[1], await body(req))); return; }
    throw new AppError('Route not found.', 404);
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (!(e instanceof AppError)) console.error('Harbor: request failed —', e instanceof Error ? e.message : e);
    json(res, e instanceof AppError ? e.status : 500, { error: e instanceof AppError ? e.message : 'Something went wrong. Try again.' });
  }
});
server.requestTimeout = 60000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 65000;

server.on('error', async (e: any) => {
  console.error(e?.code === 'EADDRINUSE' ? `Harbor: port ${port} is already in use — Harbor may already be running. Open http://localhost:${port} or stop the other copy.` : `Harbor: server failed — ${e?.message}`);
  await stopEngine().catch(() => {});
  process.exit(1);
});
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(heartbeat);
  for (const c of streams) c.res.end();
  await stopEngine().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Claim the port before touching the engine: a second copy must not stop the first one's downloads.
await new Promise<void>(resolve => server.listen(port, '0.0.0.0', resolve));
await startEngine();
if (!closing) {
  console.log(`Harbor: http://localhost:${port}${localName() ? `  ·  on your WiFi: http://${localName()}:${port}` : ''}\nAccess key: ${accessKeyPath}\nKeep this Mac awake while downloading. Use trusted WiFi only.`);
}
