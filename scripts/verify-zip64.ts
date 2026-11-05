/**
 * Heavy check (writes ~4.3 GB): a sparse >4 GB file zipped as ZIP64, then verified by Python's
 * zipfile (independent implementation, checks every CRC). Run: node --import tsx scripts/verify-zip64.ts
 */
import { mkdtemp, open, writeFile, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { streamZip, zipSize } from '../src/lib/zip';

const dir = await mkdtemp(path.join(process.env.HARBOR_VERIFY_DIR || tmpdir(), 'harbor-zip64-'));
try {
  const big = path.join(dir, 'big.bin');
  const size = 4 * 1024 ** 3 + 123_457;
  const fh = await open(big, 'w');
  await fh.truncate(size);
  await fh.write(Buffer.from('tail-marker'), 0, 11, size - 11); // non-zero bytes past 4 GB
  await fh.close();
  const subtitle = path.join(dir, 'sub.srt');
  await writeFile(subtitle, '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
  const entries = [
    { name: 'Movie/big.bin', path: big, size, mtime: new Date() },
    { name: 'Movie/sub.srt', path: subtitle, size: (await stat(subtitle)).size, mtime: new Date() },
  ];
  const out = path.join(dir, 'out.zip');
  const ws = createWriteStream(out);
  const started = Date.now();
  await streamZip(ws, entries, new AbortController().signal);
  await new Promise<void>(r => ws.end(r));
  const written = (await stat(out)).size;
  console.log(`zip written: ${written} bytes in ${((Date.now() - started) / 1000).toFixed(1)}s, declared ${zipSize(entries)}`);
  if (written !== zipSize(entries)) throw new Error('declared size mismatch');
  await rm(big); // free space before verification
  const py = `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
bad = z.testzip()
assert bad is None, bad
infos = {i.filename: i for i in z.infolist()}
assert infos['Movie/big.bin'].file_size == ${size}, infos['Movie/big.bin'].file_size
with z.open('Movie/big.bin') as f:
    f.seek(${size} - 11)
    assert f.read() == b'tail-marker'
print('python zipfile: CRCs OK, ZIP64 sizes OK, data past 4 GB OK')
`;
  console.log(execFileSync('python3', ['-I', '-c', py, out], { encoding: 'utf8' }).trim());
} finally { await rm(dir, { recursive: true, force: true }); }
