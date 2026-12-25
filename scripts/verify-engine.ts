/**
 * End-to-end engine check against a running Harbor (npm start / npm run dev) and real aria2.
 * Torrents are served by a local web seed, so no public peers or internet are needed.
 *   HARBOR_DATA_DIR=<same dir as server> node --import tsx scripts/verify-engine.ts
 */
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const base = process.env.HARBOR_URL || 'http://localhost:4310';
const dataDir = path.resolve(process.env.HARBOR_DATA_DIR || 'data');
let cookie = '';
const created: string[] = [];
const results: string[] = [];
const ok = (m: string) => { results.push(m); console.log('✓', m); };

async function req(p: string, b?: unknown, headers: Record<string, string> = {}) {
  return fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { Origin: base, ...(b === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: b === undefined ? undefined : JSON.stringify(b) });
}
async function post(p: string, b: unknown) { const r = await req(p, b); const j = await r.json() as any; assert.ok(r.ok, JSON.stringify(j)); return j; }
async function state() { return await (await req('/api/state')).json() as any; }
async function until(id: string, test: (t: any) => boolean, label: string, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = (await state()).transfers.find((x: any) => x.id === id);
    if (t && test(t)) return t;
    if (t?.status === 'error') throw new Error(`${label}: ${t.error}`);
    await new Promise(r => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
function encode(v: any): Buffer {
  if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from(v.length + ':'), v]);
  if (typeof v === 'string') return encode(Buffer.from(v));
  if (typeof v === 'number') return Buffer.from('i' + v + 'e');
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(encode), Buffer.from('e')]);
  return Buffer.concat([Buffer.from('d'), ...Object.keys(v).sort().flatMap(k => [encode(k), encode(v[k])]), Buffer.from('e')]);
}
function torrent(name: string, files: { path: string[]; data: Buffer }[], webseed: string, extra: Record<string, unknown> = {}) {
  const pieceLength = 256 * 1024;
  const all = Buffer.concat(files.map(f => f.data));
  const pieces = [];
  for (let i = 0; i < all.length; i += pieceLength) pieces.push(createHash('sha1').update(all.subarray(i, i + pieceLength)).digest());
  const info: any = { name, 'piece length': pieceLength, pieces: Buffer.concat(pieces), ...extra };
  if (files.length === 1 && files[0].path.length === 1) info.length = files[0].data.length;
  else info.files = files.map(f => ({ length: f.data.length, path: f.path }));
  return encode({ info, 'url-list': [webseed] });
}

// Local web seed: serves /seed/<name>/... with byte ranges.
const seedRoot = mkdtempSync(path.join(tmpdir(), 'harbor-seed-'));
const seed = createServer((q, r) => {
  const file = path.join(seedRoot, decodeURIComponent(new URL(q.url!, 'http://x').pathname));
  let data: Buffer;
  try { data = readFileSync(file); } catch { r.writeHead(404); r.end(); return; }
  const m = q.headers.range?.match(/bytes=(\d+)-(\d*)/);
  if (m) { const s = +m[1], e = m[2] ? +m[2] : data.length - 1; r.writeHead(206, { 'content-range': `bytes ${s}-${e}/${data.length}`, 'content-length': e - s + 1 }); r.end(data.subarray(s, e + 1)); }
  else { r.writeHead(200, { 'content-length': data.length }); r.end(data); }
});
await new Promise<void>(r => seed.listen(0, '127.0.0.1', r));
const seedUrl = `http://127.0.0.1:${(seed.address() as any).port}/`;

try {
  assert.equal((await req('/api/state')).status, 401); ok('unauthenticated API reads are rejected');
  const login = await req('/api/login', { key: readFileSync(path.join(dataDir, 'access-key.txt'), 'utf8').trim() });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  const s0 = await state();
  assert.equal(s0.engine.ready, true); ok(`engine connected with ${s0.engine.trackers} trackers`);

  // SSRF and origin guards
  for (const source of ['http://127.0.0.1:4311/jsonrpc', 'http://169.254.169.254/latest/meta-data/', 'http://192.168.1.1/']) assert.equal((await req('/api/transfers', { source })).status, 400);
  assert.equal((await req('/api/transfers', { source: 'https://example.com/x' }, { Origin: 'https://evil.example' })).status, 403);
  ok('private-network links and cross-origin requests are blocked');

  // Live events stream
  const events = await fetch(base + '/api/events', { headers: { Cookie: cookie } });
  const reader = events.body!.getReader();
  let text = '';
  while ((text.match(/event: state/g) || []).length < 2) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  ok('live event stream pushes state every second');

  // 1) Single-file web-seeded torrent → complete, exact bytes, range read near the end
  const single = randomBytes(3 * 1024 * 1024 + 4567);
  writeFileSync(path.join(seedRoot, 'single.bin'), single);
  const t1 = torrent('single.bin', [{ path: ['single.bin'], data: single }], seedUrl);
  const a1 = await post('/api/torrent', { base64: t1.toString('base64'), name: 'single.torrent' });
  created.push(a1.id);
  await until(a1.id, t => t.status === 'complete', 'single torrent');
  const list1 = await (await req(`/api/files/${a1.id}`)).json() as any;
  assert.equal(list1.files.length, 1, 'only payload is listed (no .torrent/.aria2 sidecars)');
  const full = Buffer.from(await (await req(`/api/file/${a1.id}?path=single.bin`)).arrayBuffer());
  assert.ok(full.equals(single));
  const tail = await req(`/api/file/${a1.id}?path=single.bin`, undefined, { Range: 'bytes=-1000' });
  assert.equal(tail.status, 206);
  assert.ok(Buffer.from(await tail.arrayBuffer()).equals(single.subarray(single.length - 1000)));
  ok('torrent downloads byte-exact via the engine; range reads work');

  // Browsers resume an interrupted copy only with a validator, and must never mix two versions of a file
  const fileUrl = `/api/file/${a1.id}?path=single.bin`, etag = tail.headers.get('etag')!;
  assert.equal((await req(fileUrl, undefined, { Range: 'bytes=100-199', 'If-Range': etag })).status, 206);
  assert.equal((await req(fileUrl, undefined, { Range: 'bytes=100-199', 'If-Range': '"other"' })).status, 200);
  assert.equal((await req(fileUrl, undefined, { Range: 'bytes=0-1,5-6' })).status, 200);
  assert.equal((await req(fileUrl, undefined, { Range: `bytes=${single.length}-` })).status, 416);
  ok('interrupted copies resume with If-Range; changed files restart');

  // A malformed address or body gets an answer instead of hanging or a server error
  const status = await new Promise<number>((resolve, reject) => {
    const u = new URL(base);
    request({ host: u.hostname, port: u.port, path: '//', headers: { Host: u.host }, timeout: 5000 }, r => { r.resume(); resolve(r.statusCode!); }).on('timeout', () => reject(new Error('GET // was never answered'))).on('error', reject).end();
  });
  assert.equal(status, 400);
  assert.equal((await req('/api/settings', null)).status, 400);
  assert.equal((await req('/api/transfers', { source: 'http://10.0.0.1/a\nhttp://10.0.0.2/b' })).status, 400, 'nothing added is not a success');
  ok('malformed requests are answered cleanly');

  // 2) Multi-file torrent with "choose files first": waits paused, then downloads only the chosen file
  mkdirSync(path.join(seedRoot, 'Pack'), { recursive: true });
  const fa = randomBytes(1024 * 1024 + 11), fb = randomBytes(2 * 1024 * 1024 + 7);
  writeFileSync(path.join(seedRoot, 'Pack', 'a.mkv'), fa);
  writeFileSync(path.join(seedRoot, 'Pack', 'b.srt'), fb);
  const t2 = torrent('Pack', [{ path: ['a.mkv'], data: fa }, { path: ['b.srt'], data: fb }], seedUrl);
  const a2 = await post('/api/torrent', { base64: t2.toString('base64'), name: 'pack.torrent', chooseFiles: true });
  created.push(a2.id);
  await until(a2.id, t => t.status === 'paused' && t.awaiting_selection === 1, 'awaiting file choice');
  const d2 = await (await req(`/api/transfers/${a2.id}`)).json() as any;
  assert.deepEqual(d2.files.map((f: any) => f.name).sort(), ['Pack/a.mkv', 'Pack/b.srt']);
  assert.ok(d2.link.startsWith('magnet:?xt=urn:btih:'), 'copyable magnet link is derived');
  const aIndex = d2.files.find((f: any) => f.name === 'Pack/a.mkv').index;
  await post(`/api/transfers/${a2.id}`, { action: 'select', indices: [aIndex], start: true });
  await until(a2.id, t => t.status === 'complete', 'selected file download');
  const got = Buffer.from(await (await req(`/api/file/${a2.id}?path=${encodeURIComponent('Pack/a.mkv')}`)).arrayBuffer());
  assert.ok(got.equals(fa));
  ok('choose-files-before-start works: paused for selection, then only the chosen file');

  // Retry keeps the chosen files (the paused torrent has no seed, so it never finishes in between)
  const t2b = torrent('Again', [{ path: ['a.bin'], data: fa }, { path: ['b.bin'], data: fb }], seedUrl + 'missing/');
  const a2b = await post('/api/torrent', { base64: t2b.toString('base64'), chooseFiles: true });
  created.push(a2b.id);
  await until(a2b.id, t => t.status === 'paused' && t.awaiting_selection === 1, 'awaiting file choice');
  assert.equal((await req('/api/torrent', { base64: t2b.toString('base64') })).status, 409, 'same .torrent twice');
  await post(`/api/transfers/${a2b.id}`, { action: 'select', indices: [1], start: true });
  await post(`/api/transfers/${a2b.id}`, { action: 'cancel' });
  await post(`/api/transfers/${a2b.id}`, { action: 'retry' });
  await until(a2b.id, t => ['queued', 'active'].includes(t.status), 'retry after cancel');
  const d2b = await (await req(`/api/transfers/${a2b.id}`)).json() as any;
  assert.deepEqual(d2b.files.map((f: any) => f.selected), [true, false]);
  ok('cancel and retry keep the chosen files; adding the same .torrent twice is rejected');

  // A payload may contain .torrent files, and torrent names may contain characters no file name can
  writeFileSync(path.join(seedRoot, 'inner.torrent'), fa);
  const t2c = torrent('inner.torrent', [{ path: ['inner.torrent'], data: fa }], seedUrl);
  const a2c = await post('/api/torrent', { base64: t2c.toString('base64') });
  created.push(a2c.id);
  await until(a2c.id, t => t.status === 'complete', '.torrent payload');
  assert.deepEqual(((await (await req(`/api/files/${a2c.id}`)).json()) as any).files.map((f: any) => f.name), ['inner.torrent']);
  await post(`/api/file/${a2c.id}`, { action: 'rename', path: 'inner.torrent', name: 'Inner.torrent' });
  ok('downloaded .torrent files are listed; case-only renames work');

  // 3) ZIP of a finished torrent folder
  const zipRes = await req(`/api/zip/${a1.id}`);
  assert.equal(zipRes.status, 200);
  const zip = Buffer.from(await zipRes.arrayBuffer());
  assert.equal(Number(zipRes.headers.get('content-length')), zip.length);
  const zipFile = path.join(seedRoot, 'out.zip');
  writeFileSync(zipFile, zip);
  assert.match(execFileSync('unzip', ['-t', zipFile], { encoding: 'utf8' }), /No errors detected/);
  ok('“Download as ZIP” streams a valid archive with exact Content-Length');

  // 4) Magnet: metadata pending, pause/resume, duplicate guard, bulk pause/resume
  const hash = randomBytes(20).toString('hex');
  const magnet = `magnet:?xt=urn:btih:${hash}&dn=Harbor%20verification`;
  const m = await post('/api/transfers', { source: magnet });
  created.push(m.id);
  const mt = await until(m.id, t => ['queued', 'active'].includes(t.status), 'magnet queued');
  assert.equal(mt.metadata_pending, 1);
  assert.equal(mt.name, 'Harbor verification', 'magnet display name is shown immediately');
  assert.equal((await req('/api/transfers', { source: magnet })).status, 409);
  await post('/api/transfers/bulk', { action: 'pause' });
  await until(m.id, t => t.status === 'paused', 'bulk pause');
  await post('/api/transfers/bulk', { action: 'resume' });
  await until(m.id, t => ['queued', 'active'].includes(t.status), 'bulk resume');
  const choose = await post('/api/transfers', { source: `magnet:?xt=urn:btih:${randomBytes(20).toString('hex')}&dn=choose`, chooseFiles: true });
  created.push(choose.id);
  await until(choose.id, t => ['queued', 'active'].includes(t.status), 'choose-files magnet');
  await post('/api/transfers/bulk', { action: 'pause' });
  await until(choose.id, t => t.status === 'paused', 'bulk pause');
  await post('/api/transfers/bulk', { action: 'resume' });
  assert.equal((await until(choose.id, t => ['queued', 'active'].includes(t.status), 'bulk resume')).awaiting_selection, 2, 'still asks which files to download');
  ok('magnets show their name instantly; duplicates rejected; pause all / resume all work');

  // 5) Settings reach the live engine
  await post('/api/settings', { downloadLimit: 5 * 1024 * 1024, maxActiveTorrents: 7 });
  let diag = await (await req('/api/diagnostics')).json() as any;
  assert.equal(diag.globalDownloadLimit, String(5 * 1024 * 1024));
  assert.equal(diag.maxConcurrent, '7');
  await post('/api/settings', { downloadLimit: 0, maxActiveTorrents: 5 });
  diag = await (await req('/api/diagnostics')).json() as any;
  assert.equal(diag.globalDownloadLimit, '0');
  assert.equal(diag.maxPeers, '128');
  ok('speed limit and queue settings apply to the running engine instantly');

  // 6) Folders: create, move, rename, delete (transfer falls back to Unsorted)
  const folder = await post('/api/folders', { name: `Verify ${Date.now()}` });
  await post(`/api/transfers/${a1.id}`, { action: 'move', folderId: folder.id });
  await post(`/api/folders/${folder.id}`, { action: 'rename', name: `Renamed ${Date.now()}` });
  await post(`/api/folders/${folder.id}`, { action: 'delete' });
  assert.equal((await state()).transfers.find((t: any) => t.id === a1.id).folder_id, null);
  ok('folders create / rename / delete; contents return to Unsorted');
} finally {
  for (const id of created) await req(`/api/transfers/${id}`, { action: 'delete' }).catch(() => {});
  seed.close();
  rmSync(seedRoot, { recursive: true, force: true });
}
console.log(`\n${results.length} engine checks passed.`);
