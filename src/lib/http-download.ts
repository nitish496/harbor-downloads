import { open, readFile, writeFile, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Agent, request, type Dispatcher } from 'undici';
import { AppError, safeURL, pinnedLookup } from './security';
import type { Bucket } from './throttle';

/**
 * Multi-connection, resumable direct downloads.
 *
 * - Every hop and the final host are resolved once, checked to be public, and pinned (no DNS rebinding).
 * - Large files with byte-range support are split across parallel connections; idle connections
 *   split the largest remaining segment so the tail of the download stays fast.
 * - Segment progress is persisted, so a restart continues where it stopped — but only when a strong
 *   validator (ETag/Last-Modified) proves the remote file is unchanged.
 * - Sizes are plain JS numbers: exact to 9 PB, no 2 GB / 4 GB limits.
 */

export type Resolver = (input: string) => Promise<{ url: URL; addresses: { address: string; family: number }[] }>;
export type Progress = { completed: number; total: number; speed: number; connections: number; validator: string | null; name: string };
export type Options = {
  signal: AbortSignal;
  connections: number;
  bucket: Bucket;
  onProgress: (p: Progress) => void;
  freeSpace: () => Promise<number>;
  reserve?: number;
  resolve?: Resolver;
  userAgent?: string;
};
type Segment = { start: number; end: number; pos: number; owner?: number };
type SavedState = { name: string; validator: string; total: number; segments: Segment[] };

const STATE = '.harbor-download.json';
const MIN_PARALLEL_SIZE = 8 * 1024 * 1024;
const MIN_SPLIT = 2 * 1024 * 1024;
const RETRIES = 6;

export const stateFileName = STATE;

function validatorOf(headers: Record<string, unknown>) {
  const etag = String(headers.etag || '');
  if (etag && !etag.startsWith('W/')) return etag;
  return String(headers['last-modified'] || '') || null;
}

/** Filename from Content-Disposition (RFC 6266 / 5987), sanitized to a single safe component. */
export function dispositionName(header: unknown): string | null {
  const value = String(header || '');
  let name: string | null = null;
  const star = value.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (star) { try { name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { name = null; } }
  if (!name) name = value.match(/filename\s*=\s*"([^"]+)"/)?.[1] || value.match(/filename\s*=\s*([^;]+)/)?.[1]?.trim() || null;
  if (!name) return null;
  name = path.basename(name.replace(/\\/g, '/')).replace(/[\x00-\x1f]/g, '').trim();
  if (!name || name === '.' || name === '..' || name.length > 240 || name.endsWith('.aria2') || name.startsWith('.harbor-')) return null;
  return name;
}

/** Split [0,total) into n near-equal segments. */
export function plan(total: number, n: number): Segment[] {
  const count = Math.max(1, Math.min(n, Math.floor(total / MIN_SPLIT) || 1));
  const size = Math.ceil(total / count);
  const out: Segment[] = [];
  for (let start = 0; start < total; start += size) out.push({ start, end: Math.min(total, start + size) - 1, pos: start });
  return out;
}

/** Give an idle connection work: an unowned segment, or the back half of the largest one. */
export function steal(segments: Segment[], worker: number): Segment | null {
  const free = segments.find(s => s.owner === undefined && s.pos <= s.end);
  if (free) { free.owner = worker; return free; }
  let best: Segment | null = null;
  for (const s of segments) if (s.end >= 0 && s.pos <= s.end && (!best || s.end - s.pos > best.end - best.pos)) best = s;
  if (!best || best.end - best.pos + 1 < 2 * MIN_SPLIT) return null;
  const mid = best.pos + Math.floor((best.end - best.pos + 1) / 2);
  const piece: Segment = { start: mid, end: best.end, pos: mid, owner: worker };
  best.end = mid - 1;
  segments.push(piece);
  segments.sort((a, b) => a.start - b.start);
  return piece;
}

async function follow(source: string, headers: Record<string, string>, signal: AbortSignal, resolve: Resolver) {
  let current = source;
  for (let hop = 0; hop <= 8; hop++) {
    const { url, addresses } = await resolve(current);
    const address = addresses.find(a => a.family === 4) || addresses[0];
    const agent = new Agent({ connect: { lookup: pinnedLookup(address) as any }, connections: 1 });
    let res: Dispatcher.ResponseData;
    try {
      res = await request(url, { dispatcher: agent, signal, headers, headersTimeout: 30000, bodyTimeout: 60000 });
    } catch (e) { await agent.close().catch(() => {}); throw e; }
    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
      discard(res.body);
      await agent.close().catch(() => {});
      if (!res.headers.location) throw new AppError('The source returned an invalid redirect.');
      current = new URL(String(res.headers.location), url).href;
      continue;
    }
    return { res, agent, url, address };
  }
  throw new AppError('The link redirected too many times.');
}

/** Destroying an unfinished undici body emits 'error'; without a listener that is an uncaught exception. */
export function discard(body: { on: (e: string, f: () => void) => unknown; destroy: () => unknown } | undefined) {
  if (!body) return;
  body.on('error', () => {});
  body.destroy();
}

/** Local write failures are not network errors: retrying the connection cannot fix them. */
export function writeError(e: any) {
  return ['ENOSPC', 'EDQUOT'].includes(e?.code) ? new AppError('Paused because your disk is full. Free some space, then resume.', 409) : new AppError('Harbor could not write this file to your disk. Check the disk, then retry.', 409);
}

const transient = (e: unknown) => !(e instanceof AppError) || e.status >= 500;

export async function download(job: { source: string; name: string; validator: string | null }, dir: string, o: Options) {
  const resolve = o.resolve || safeURL;
  const reserve = o.reserve ?? 128 * 1024 * 1024;
  const baseHeaders = { 'user-agent': o.userAgent || 'Harbor/1.0', 'accept-encoding': 'identity', accept: '*/*' };
  const local = new AbortController();
  const abort = () => local.abort();
  o.signal.addEventListener('abort', abort, { once: true });
  if (o.signal.aborted) abort(); // cancelled before we got here: the event will never fire again
  const signal = local.signal;

  let saved: SavedState | null = null;
  try { saved = JSON.parse(await readFile(path.join(dir, STATE), 'utf8')); } catch { saved = null; }
  if (saved && (!job.validator || saved.validator !== job.validator || !Array.isArray(saved.segments))) saved = null;
  // Saved progress is only meaningful if the partially written file is still there at full (sparse) size.
  if (saved && (await stat(path.join(dir, saved.name)).then(s => s.size).catch(() => -1)) !== saved.total) saved = null;

  let name = saved?.name || job.name;
  let total = 0;
  let validator: string | null = null;
  let segments: Segment[] = [];
  let ranged = false;
  let first: { res: Dispatcher.ResponseData; segment: Segment } | null = null;
  const agents: Agent[] = [];
  let fh: FileHandle | undefined;
  let ticker: NodeJS.Timeout | undefined;

  try {
    // 1) Probe: one request that also serves as the first connection's data.
    const firstPending = saved?.segments.find(s => s.pos <= s.end);
    const probeHeaders: Record<string, string> = { ...baseHeaders, range: `bytes=${firstPending ? firstPending.pos : 0}-` };
    if (saved && firstPending) probeHeaders['if-range'] = saved.validator;
    const probe = await follow(job.source, probeHeaders, signal, resolve);
    agents.push(probe.agent);
    const { res } = probe;
    const range = String(res.headers['content-range'] || '').match(/^bytes (\d+)-(\d+)\/(\d+)$/);

    if (res.statusCode === 416 && saved && !firstPending) {
      discard(res.body);
      total = saved.total; validator = saved.validator; segments = saved.segments;
    } else if (res.statusCode === 206 && range) {
      ranged = true;
      total = Number(range[3]);
      // A 206 may omit Last-Modified; what matters is that it doesn't contradict the saved validator.
      validator = validatorOf(res.headers) || saved?.validator || null;
      if (saved && saved.total === total && saved.validator === validator && firstPending && Number(range[1]) === firstPending.pos) {
        segments = saved.segments.map(s => ({ start: s.start, end: s.end, pos: s.pos }));
        first = { res, segment: segments.find(s => s.pos === firstPending.pos && s.start === firstPending.start)! };
      } else if (Number(range[1]) === 0) {
        saved = null;
        segments = total >= MIN_PARALLEL_SIZE ? plan(total, o.connections) : [{ start: 0, end: total - 1, pos: 0 }];
        first = { res, segment: segments[0] };
      } else {
        // The file changed and the server ignored If-Range: forget the old progress so a retry starts clean.
        discard(res.body);
        await rm(path.join(dir, STATE), { force: true });
        throw new AppError('The file changed on the server. Retry to start again.', 409);
      }
    } else if (res.statusCode === 200) {
      // No range support (or the file changed): single connection from byte 0.
      saved = null;
      const length = Number(res.headers['content-length'] || 0);
      total = Number.isSafeInteger(length) && length > 0 ? length : 0;
      validator = validatorOf(res.headers);
      segments = [{ start: 0, end: total ? total - 1 : -1, pos: 0 }];
      first = { res, segment: segments[0] };
    } else if (res.statusCode === 416) {
      discard(res.body);
      // Only "bytes */0" means an empty file. Otherwise the remote file shrank below what we already had.
      if (saved || !/^bytes \*\/0$/.test(String(res.headers['content-range'] || 'bytes */0'))) {
        await rm(path.join(dir, STATE), { force: true });
        throw new AppError('The file changed on the server. Retry to start again.', 409);
      }
      total = 0; segments = [];
    } else {
      discard(res.body);
      throw new AppError(res.statusCode === 404 ? 'The file was not found at this link (HTTP 404).' : res.statusCode === 403 ? 'The server refused access to this file (HTTP 403). The link may have expired.' : `The source returned HTTP ${res.statusCode}. Check the link or retry.`, 409);
    }
    if (!saved) {
      const better = dispositionName(res.headers['content-disposition']);
      if (better) name = better;
    }
    const target = path.join(dir, name);

    // 2) Space check and file setup (sparse preallocation on APFS/ext4).
    const remaining = total ? segments.reduce((n, s) => n + Math.max(0, s.end - s.pos + 1), 0) : 0;
    if (remaining > (await o.freeSpace()) - reserve) throw new AppError(`This file needs ${(remaining / 1024 ** 3).toFixed(1)} GB but your disk doesn't have that much free space.`, 409);
    // Starting over: this folder belongs to this one download, so drop partial data saved under an older name.
    if (!saved) for (const old of await readdir(dir)) if (old !== name) await rm(path.join(dir, old), { recursive: true, force: true });
    fh = await open(target, saved ? 'r+' : 'w');
    if (total && ranged) await fh.truncate(total);

    // One write at a time, then an atomic rename: a crash never leaves half-written progress behind.
    let saving = Promise.resolve();
    const persist = () => saving = saving.then(async () => {
      if (!ranged || !validator || !total) return;
      const body: SavedState = { name, validator, total, segments: segments.map(({ start, end, pos }) => ({ start, end, pos })) };
      const file = path.join(dir, STATE);
      await writeFile(file + '.tmp', JSON.stringify(body));
      await rename(file + '.tmp', file);
    }).catch(() => {});
    await persist();

    // 3) Progress, persistence and disk watch.
    const done = () => segments.reduce((n, s) => n + (s.pos - s.start), 0);
    let lastBytes = done(), lastTime = Date.now(), speed = 0, active = 0, ticks = 0;
    let fatal: unknown = null;
    const report = () => o.onProgress({ completed: done(), total, speed, connections: active, validator, name });
    report();
    ticker = setInterval(() => {
      const now = Date.now(), bytes = done();
      const instant = (bytes - lastBytes) * 1000 / Math.max(1, now - lastTime);
      speed = Math.round(speed ? speed * 0.6 + instant * 0.4 : instant);
      lastBytes = bytes; lastTime = now;
      report();
      if (++ticks % 4 === 0) {
        void persist();
        void o.freeSpace().then(free => { if (free < reserve) { fatal = new AppError('Paused because your disk is nearly full.', 409); local.abort(); } }).catch(() => {});
      }
    }, 500);

    // 4) Parallel workers on one pinned connection pool for the final URL.
    let pool: Promise<Agent> | undefined;
    const poolFor = () => pool ??= resolve(probe.url.href).then(({ addresses }) => {
      const address = addresses.find(a => a.family === 4) || addresses[0];
      const agent = new Agent({ connect: { lookup: pinnedLookup(address) as any }, connections: Math.max(1, o.connections) });
      agents.push(agent);
      return agent;
    });

    async function pump(body: Dispatcher.ResponseData['body'], seg: Segment) {
      for await (const chunk of body as AsyncIterable<Buffer>) {
        if (signal.aborted) break;
        let data = chunk;
        if (seg.end >= 0) {
          const room = seg.end - seg.pos + 1;
          if (room <= 0) break;
          if (data.length > room) data = data.subarray(0, room);
        }
        await o.bucket.take(data.length, signal);
        let written = 0;
        while (written < data.length) {
          const r = await fh!.write(data, written, data.length - written, seg.pos + written).catch(e => { throw writeError(e); });
          written += r.bytesWritten;
        }
        seg.pos += data.length;
        if (seg.end >= 0 && seg.pos > seg.end) break;
      }
      discard(body);
    }

    async function worker(id: number, initial?: { res: Dispatcher.ResponseData; segment: Segment }) {
      let seg: Segment | null = initial?.segment ?? steal(segments, id);
      if (initial) initial.segment.owner = id;
      let response = initial?.res;
      active++;
      try {
        while (seg && !signal.aborted) {
          let attempt = 0;
          while (seg.end < 0 || seg.pos <= seg.end) {
            if (signal.aborted) return;
            try {
              if (!response) {
                const agent = await poolFor();
                const headers: Record<string, string> = { ...baseHeaders, range: `bytes=${seg.pos}-${seg.end}` };
                if (validator) headers['if-range'] = validator;
                response = await request(probe.url, { dispatcher: agent, signal, headers, headersTimeout: 30000, bodyTimeout: 60000 });
                const r = String(response.headers['content-range'] || '').match(/^bytes (\d+)-(\d+)\/(\d+)$/);
                const now = validatorOf(response.headers);
                if (response.statusCode !== 206 || !r || Number(r[1]) !== seg.pos || Number(r[3]) !== total || (now && validator && now !== validator)) {
                  const status = response.statusCode;
                  discard(response.body); response = undefined;
                  if (!ranged) throw new AppError('The connection dropped and the source does not support resuming. Retry to start again.', 409);
                  if (status === 200 || status === 206) throw new AppError('The file changed on the server while downloading. Retry to start again.', 409);
                  // Many hosts cap connections per client: extra connections are best-effort and hand their work back.
                  if (id !== 0 && [403, 429, 503].includes(status)) { seg.owner = undefined; return; }
                  throw new AppError(`The source returned HTTP ${status} for part of the file.`, 503);
                }
              }
              const before = seg.pos;
              await pump(response.body, seg);
              response = undefined;
              if (seg.end < 0) return; // unknown length: stream ended
              if (!ranged) {
                if (seg.pos <= seg.end) throw new AppError('The source ended before the file was complete, and it does not support resuming. Retry to start again.', 409);
                return;
              }
              if (seg.pos <= seg.end && seg.pos === before) throw new AppError('The connection closed without data.', 503);
              attempt = 0;
            } catch (e) {
              discard(response?.body); response = undefined;
              if (signal.aborted) return;
              if (!transient(e) || seg.end < 0) throw e;
              // A flaky secondary connection gives its segment back instead of failing the download.
              if (++attempt > (id === 0 ? RETRIES : 2)) { if (id !== 0) { seg.owner = undefined; return; } throw e; }
              await new Promise(r => setTimeout(r, Math.min(8000, 500 * 2 ** attempt)));
            }
          }
          seg.owner = undefined;
          seg = ranged ? steal(segments, id) : null;
        }
      } finally { active--; }
    }

    const workers: Promise<void>[] = [];
    const settle = (p: Promise<void>) => p.catch(e => { if (!fatal) fatal = e; local.abort(); });
    if (first) workers.push(settle(worker(0, first)));
    if (ranged) for (let i = 1; i < Math.max(1, o.connections); i++) workers.push(settle(worker(i)));
    else if (!first && segments.length) workers.push(settle(worker(0)));
    await Promise.all(workers);
    // A dropped secondary connection can leave work unowned; finish it on one connection.
    while (!signal.aborted && !fatal && ranged && segments.some(s => s.pos <= s.end)) {
      for (const s of segments) s.owner = undefined;
      await settle(worker(0));
    }
    clearInterval(ticker);
    if (fatal) { await persist(); throw fatal; }
    if (signal.aborted) { await persist(); throw new Error('aborted'); }
    const completed = done();
    if (total && completed !== total) throw new AppError('The source ended before the file was complete. Retry to resume.', 409);
    await fh.sync().catch(() => {});
    await saving;
    await rm(path.join(dir, STATE), { force: true });
    o.onProgress({ completed, total: total || completed, speed: 0, connections: 0, validator, name });
    return { completed, total: total || completed, name, validator };
  } finally {
    clearInterval(ticker);
    o.signal.removeEventListener('abort', abort);
    await fh?.close().catch(() => {});
    discard(first?.res.body);
    await Promise.all(agents.map(a => a.close().catch(() => {})));
  }
}
