import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, stat, mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { streamZip, zipSize, type ZipEntry } from './zip';

const hasUnzip = (() => { try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('streamed archive matches its declared size and unzips byte-exact', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'harbor-zip-'));
  try {
    await mkdir(path.join(dir, 'src', 'Season 1'), { recursive: true });
    const files: [string, Buffer][] = [
      ['Season 1/Épisode 01.mkv', Buffer.alloc(300_000, 7)],
      ['notes.txt', Buffer.from('hello harbor\n')],
      ['empty.bin', Buffer.alloc(0)],
    ];
    const entries: ZipEntry[] = [];
    for (const [name, data] of files) {
      const p = path.join(dir, 'src', name);
      await writeFile(p, data);
      entries.push({ name: `Show/${name}`, path: p, size: data.length, mtime: new Date('2026-03-04T05:06:08') });
    }
    const out = path.join(dir, 'out.zip');
    const ws = createWriteStream(out);
    await streamZip(ws, entries, new AbortController().signal);
    await new Promise<void>(r => ws.end(r));
    assert.equal((await stat(out)).size, zipSize(entries));
    const listing = execFileSync('unzip', ['-t', out], { encoding: 'utf8' });
    assert.match(listing, /No errors detected/);
    const extracted = path.join(dir, 'x');
    execFileSync('unzip', ['-q', out, '-d', extracted]);
    for (const [name, data] of files) assert.deepEqual(await import('node:fs/promises').then(f => f.readFile(path.join(extracted, 'Show', name))), data);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ZIP64 layout kicks in beyond 4 GB without reading data', () => {
  const big: ZipEntry = { name: 'movie.mkv', path: '/dev/null', size: 5 * 1024 ** 3, mtime: new Date() };
  const small: ZipEntry = { name: 'a.srt', path: '/dev/null', size: 10, mtime: new Date() };
  const size = zipSize([big, small]);
  // headers + zip64 extras + descriptors + central directory + zip64 end records
  assert.ok(size > big.size + small.size && size < big.size + small.size + 512);
});
