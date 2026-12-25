import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile, open, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { download, plan, steal, dispositionName, stateFileName, writeError } from './http-download';
import { Bucket } from './throttle';

// Deterministic virtual content so multi-GB files never need real disk on the server side.
const byteAt = (i: number) => (i * 31 + 7 + Math.floor(i / 65536)) & 255;
function chunk(start: number, end: number) { const b = Buffer.alloc(end - start + 1); for (let i = 0; i < b.length; i++) b[i] = byteAt(start + i); return b; }

type Opts = { size: number; ranges?: boolean; maxParallel?: number; etag?: string; disposition?: string; stallAfter?: number };
function server(o: Opts) {
  let open = 0; const stats = { requests: 0, bytes: 0, peak: 0, starts: [] as number[] };
  const s = createServer((req, res) => {
    stats.requests++; open++; stats.peak = Math.max(stats.peak, open);
    let closed = false;
    res.on('close', () => { open--; closed = true; });
    if (o.maxParallel && open > o.maxParallel) { res.writeHead(503); res.end(); return; }
    const headers: Record<string, string> = { etag: o.etag || '"v1"' };
    if (o.disposition) headers['content-disposition'] = o.disposition;
    const m = o.ranges !== false && req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    let start = 0, end = o.size - 1, status = 200;
    if (m && (!req.headers['if-range'] || req.headers['if-range'] === headers.etag)) {
      start = Number(m[1]); stats.starts.push(start); end = m[2] ? Math.min(Number(m[2]), o.size - 1) : o.size - 1; status = 206;
      if (start >= o.size) { res.writeHead(416, { 'content-range': `bytes */${o.size}` }); res.end(); return; }
      headers['content-range'] = `bytes ${start}-${end}/${o.size}`;
    }
    headers['content-length'] = String(end - start + 1);
    let pos = start;
    const pumpOut = () => {
      while (pos <= end) {
        if (closed) return;
        if (o.stallAfter !== undefined && stats.bytes >= o.stallAfter) return; // hang: simulates a dead link
        const stop = Math.min(end, pos + 65535);
        const b = chunk(pos, stop); pos = stop + 1; stats.bytes += b.length;
        // Pace output like a real network so concurrent connections actually overlap.
        if (!res.write(b)) { res.once('drain', pumpOut); return; }
        if (o.size > 4 * 1024 * 1024) { setTimeout(pumpOut, 4); return; }
      }
      res.end();
    };
    // ~20 ms time-to-first-byte, like a real remote host.
    setTimeout(() => { if (!res.destroyed) { res.writeHead(status, headers); pumpOut(); } }, 20);
  });
  return new Promise<{ s: Server; url: string; stats: typeof stats }>(r => s.listen(0, '127.0.0.1', () => r({ s, url: `http://127.0.0.1:${(s.address() as any).port}/files/sample.bin`, stats })));
}
const resolve = async (input: string) => ({ url: new URL(input), addresses: [{ address: '127.0.0.1', family: 4 }] });
const base = (signal: AbortSignal, connections = 8) => ({ signal, connections, bucket: new Bucket(), onProgress: () => {}, freeSpace: async () => 1e15, reserve: 0, resolve });
async function verify(file: string, size: number) {
  const data = await readFile(file);
  assert.equal(data.length, size);
  for (let i = 0; i < size; i += 4093) assert.equal(data[i], byteAt(i), `byte ${i}`);
  assert.equal(data[size - 1], byteAt(size - 1));
}

test('segment planning and work stealing cover the file exactly, including > 4 GB offsets', () => {
  const total = 5 * 1024 ** 3 + 12345;
  const segs = plan(total, 8);
  assert.equal(segs.length, 8);
  assert.equal(segs[0].start, 0);
  assert.equal(segs.at(-1)!.end, total - 1);
  for (let i = 1; i < segs.length; i++) assert.equal(segs[i].start, segs[i - 1].end + 1);
  for (const s of segs) s.owner = 1;
  const piece = steal(segs, 9)!;
  assert.ok(piece.start > 4 * 1024 ** 3 || piece.start > 0);
  const sorted = [...segs].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) assert.equal(sorted[i].start, sorted[i - 1].end + 1);
  assert.equal(sorted.at(-1)!.end, total - 1);
});

test('large ranged file downloads over parallel connections, byte-exact', async () => {
  const size = 24 * 1024 * 1024 + 777;
  const { s, url, stats } = await server({ size });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    const r = await download({ source: url, name: 'sample.bin', validator: null }, dir, base(new AbortController().signal));
    assert.equal(r.total, size);
    assert.ok(stats.peak >= 4, `expected parallel connections, saw ${stats.peak}`);
    await verify(path.join(dir, 'sample.bin'), size);
    await assert.rejects(stat(path.join(dir, stateFileName)));
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('interrupted download resumes without re-fetching finished bytes', async () => {
  const size = 32 * 1024 * 1024;
  const first = await server({ size, stallAfter: 12 * 1024 * 1024 });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    const abort = new AbortController();
    let validator: string | null = null;
    const opts = { ...base(abort.signal), onProgress: (p: any) => { validator = p.validator; if (p.completed >= 6 * 1024 * 1024) abort.abort(); } };
    await assert.rejects(download({ source: first.url, name: 'sample.bin', validator: null }, dir, opts));
    first.s.close();
    const state = JSON.parse(await readFile(path.join(dir, stateFileName), 'utf8'));
    assert.equal(state.total, size);
    const doneBefore = state.segments.reduce((n: number, x: any) => n + x.pos - x.start, 0);
    assert.ok(doneBefore > 4 * 1024 * 1024, `progress persisted (${doneBefore})`);
    const second = await server({ size });
    try {
      await download({ source: second.url, name: 'sample.bin', validator }, dir, base(new AbortController().signal));
      // No request may start inside a region that was already downloaded before the interruption.
      const doneRegions = state.segments.filter((x: any) => x.pos > x.start).map((x: any) => [x.start, x.pos] as const);
      for (const start of second.stats.starts) for (const [a, b] of doneRegions) assert.ok(!(start >= a && start < b), `re-fetched finished bytes at ${start}`);
      assert.ok(!second.stats.starts.includes(0) || doneRegions.every(([a]: readonly [number, number]) => a !== 0), 'did not restart from zero');
      await verify(path.join(dir, 'sample.bin'), size);
    } finally { second.s.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('servers without range support still download on one connection', async () => {
  const size = 9 * 1024 * 1024 + 3;
  const { s, url, stats } = await server({ size, ranges: false });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    await download({ source: url, name: 'sample.bin', validator: null }, dir, base(new AbortController().signal));
    assert.equal(stats.requests, 1);
    await verify(path.join(dir, 'sample.bin'), size);
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('servers that refuse extra connections still complete', async () => {
  const size = 20 * 1024 * 1024;
  const { s, url } = await server({ size, maxParallel: 2 });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    await download({ source: url, name: 'sample.bin', validator: null }, dir, base(new AbortController().signal));
    await verify(path.join(dir, 'sample.bin'), size);
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Content-Disposition names the file safely', async () => {
  assert.equal(dispositionName(`attachment; filename*=UTF-8''Mov%C3%ADe%20(2024).mkv`), 'Movíe (2024).mkv');
  assert.equal(dispositionName('attachment; filename="../../etc/passwd"'), 'passwd');
  assert.equal(dispositionName('attachment; filename=".."'), null);
  const { s, url } = await server({ size: 1000, disposition: 'attachment; filename="Report final.pdf"' });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    const r = await download({ source: url, name: 'download', validator: null }, dir, base(new AbortController().signal));
    assert.equal(r.name, 'Report final.pdf');
    await verify(path.join(dir, 'Report final.pdf'), 1000);
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('5 GB file: resume writes correctly past the 4 GB boundary (sparse)', async () => {
  const size = 5 * 1024 ** 3 + 4321;
  const tail = 3 * 1024 * 1024;
  const { s, url, stats } = await server({ size });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    // Pretend everything but the last 3 MB already downloaded: sparse file + saved segment state.
    const fh = await open(path.join(dir, 'big.bin'), 'w'); await fh.truncate(size); await fh.close();
    const start = size - tail;
    await writeFile(path.join(dir, stateFileName), JSON.stringify({ name: 'big.bin', validator: '"v1"', total: size, segments: [{ start: 0, end: start - 1, pos: start }, { start, end: size - 1, pos: start }] }));
    const r = await download({ source: url, name: 'big.bin', validator: '"v1"' }, dir, base(new AbortController().signal));
    assert.equal(r.total, size);
    assert.ok(stats.bytes <= tail + 1024 * 1024);
    const check = await open(path.join(dir, 'big.bin'), 'r');
    const b = Buffer.alloc(tail);
    await check.read(b, 0, tail, start);
    await check.close();
    for (let i = 0; i < tail; i += 997) assert.equal(b[i], byteAt(start + i));
    assert.equal(b[tail - 1], byteAt(size - 1));
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

// A half-finished download: the first `pos` bytes are done, the rest is still pending.
async function partial(total: number, pos: number, validator = '"v1"') {
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  await writeFile(path.join(dir, 'sample.bin'), Buffer.concat([chunk(0, pos - 1), Buffer.alloc(total - pos)]));
  await writeFile(path.join(dir, stateFileName), JSON.stringify({ name: 'sample.bin', validator, total, segments: [{ start: 0, end: total - 1, pos }] }));
  return dir;
}

test('a download cancelled before it starts stops at once', async () => {
  const { s, url, stats } = await server({ size: 1000, stallAfter: 0 });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  const abort = new AbortController(); abort.abort();
  try {
    await assert.rejects(download({ source: url, name: 'sample.bin', validator: null }, dir, base(abort.signal)));
    assert.equal(stats.bytes, 0);
  } finally { s.closeAllConnections(); s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a file that changed on the server is never mixed with old bytes, and a retry starts clean', async () => {
  // Same size, larger and smaller: this server ignores If-Range and answers with the new file's bytes.
  for (const size of [100_000, 200_000, 30_000]) {
    const s = createServer((req, res) => {
      const m = req.headers.range!.match(/bytes=(\d+)-(\d*)/)!, start = Number(m[1]), end = Math.min(m[2] ? Number(m[2]) : size, size - 1);
      if (start >= size) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return; }
      res.writeHead(206, { etag: '"v2"', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 }); res.end(chunk(start, end));
    });
    await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
    const job = { source: `http://127.0.0.1:${(s.address() as any).port}/sample.bin`, name: 'sample.bin', validator: '"v1"' };
    const dir = await partial(100_000, 60_000);
    try {
      await assert.rejects(download(job, dir, base(new AbortController().signal)), /changed on the server/, `size ${size}`);
      const r = await download(job, dir, base(new AbortController().signal));
      assert.equal(r.total, size);
      await verify(path.join(dir, 'sample.bin'), size);
    } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
  }
});

test('starting over under a new file name leaves no partial file behind', async () => {
  const { s, url } = await server({ size: 5000 });
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-http-'));
  try {
    await writeFile(path.join(dir, 'old name.bin'), 'partial');
    await download({ source: url, name: 'new name.bin', validator: null }, dir, base(new AbortController().signal));
    assert.deepEqual(await readdir(dir), ['new name.bin']);
  } finally { s.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a full disk pauses the download instead of blaming the source', () => {
  assert.match(writeError({ code: 'ENOSPC' }).message, /^Paused because your disk is full/);
  assert.match(writeError({ code: 'EIO' }).message, /could not write/);
});
