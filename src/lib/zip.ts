import { createReadStream } from 'node:fs';
import { crc32 } from 'node:zlib';
import type { Writable } from 'node:stream';

/**
 * Streaming "store" ZIP with ZIP64 — no compression (media is already compressed), no temp files,
 * constant memory, and an exact Content-Length so the browser shows real progress for 50 GB folders.
 */
export type ZipEntry = { name: string; path: string; size: number; mtime: Date };

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

function dosTime(d: Date) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

type Layout = { entry: ZipEntry; name: Buffer; offset: number; zip64: boolean };

function layout(entries: ZipEntry[]) {
  let offset = 0;
  const items: Layout[] = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const zip64 = entry.size >= MAX32 || offset >= MAX32;
    items.push({ entry, name, offset, zip64 });
    offset += 30 + name.length + (zip64 ? 20 : 0) + entry.size + (zip64 ? 24 : 16);
  }
  const cdOffset = offset;
  let cdSize = 0;
  for (const item of items) cdSize += 46 + item.name.length + centralExtraLength(item);
  const zip64End = items.length >= MAX16 || cdOffset >= MAX32 || cdSize >= MAX32 || items.some(i => i.zip64);
  const total = cdOffset + cdSize + (zip64End ? 56 + 20 : 0) + 22;
  return { items, cdOffset, cdSize, zip64End, total };
}

function centralExtraLength(i: Layout) {
  const big = i.entry.size >= MAX32 ? 16 : 0;
  const off = i.offset >= MAX32 ? 8 : 0;
  return big || off ? 4 + big + off : 0;
}

export function zipSize(entries: ZipEntry[]) { return layout(entries).total; }

function localHeader(i: Layout) {
  const { time, date } = dosTime(i.entry.mtime);
  const b = Buffer.alloc(30 + i.name.length + (i.zip64 ? 20 : 0));
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(i.zip64 ? 45 : 20, 4);
  b.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8 names
  b.writeUInt16LE(0, 8);      // stored
  b.writeUInt16LE(time, 10);
  b.writeUInt16LE(date, 12);
  b.writeUInt32LE(0, 14);
  b.writeUInt32LE(i.zip64 ? MAX32 : 0, 18);
  b.writeUInt32LE(i.zip64 ? MAX32 : 0, 22);
  b.writeUInt16LE(i.name.length, 26);
  b.writeUInt16LE(i.zip64 ? 20 : 0, 28);
  i.name.copy(b, 30);
  if (i.zip64) { const e = 30 + i.name.length; b.writeUInt16LE(0x0001, e); b.writeUInt16LE(16, e + 2); /* sizes in descriptor */ }
  return b;
}

function descriptor(i: Layout, crc: number) {
  const b = Buffer.alloc(i.zip64 ? 24 : 16);
  b.writeUInt32LE(0x08074b50, 0);
  b.writeUInt32LE(crc >>> 0, 4);
  if (i.zip64) { b.writeBigUInt64LE(BigInt(i.entry.size), 8); b.writeBigUInt64LE(BigInt(i.entry.size), 16); }
  else { b.writeUInt32LE(i.entry.size, 8); b.writeUInt32LE(i.entry.size, 12); }
  return b;
}

function central(i: Layout, crc: number) {
  const { time, date } = dosTime(i.entry.mtime);
  const extra = centralExtraLength(i);
  const b = Buffer.alloc(46 + i.name.length + extra);
  const big = i.entry.size >= MAX32, off = i.offset >= MAX32;
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE((3 << 8) | 45, 4);
  b.writeUInt16LE(i.zip64 ? 45 : 20, 6);
  b.writeUInt16LE(0x0808, 8);
  b.writeUInt16LE(0, 10);
  b.writeUInt16LE(time, 12);
  b.writeUInt16LE(date, 14);
  b.writeUInt32LE(crc >>> 0, 16);
  b.writeUInt32LE(big ? MAX32 : i.entry.size, 20);
  b.writeUInt32LE(big ? MAX32 : i.entry.size, 24);
  b.writeUInt16LE(i.name.length, 28);
  b.writeUInt16LE(extra, 30);
  b.writeUInt16LE(0, 32); b.writeUInt16LE(0, 34); b.writeUInt16LE(0, 36);
  b.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  b.writeUInt32LE(off ? MAX32 : i.offset, 42);
  i.name.copy(b, 46);
  if (extra) {
    let p = 46 + i.name.length;
    b.writeUInt16LE(0x0001, p); b.writeUInt16LE(extra - 4, p + 2); p += 4;
    if (big) { b.writeBigUInt64LE(BigInt(i.entry.size), p); b.writeBigUInt64LE(BigInt(i.entry.size), p + 8); p += 16; }
    if (off) b.writeBigUInt64LE(BigInt(i.offset), p);
  }
  return b;
}

function end(l: ReturnType<typeof layout>) {
  const parts: Buffer[] = [];
  const zip64EndOffset = l.cdOffset + l.cdSize;
  if (l.zip64End) {
    const r = Buffer.alloc(56);
    r.writeUInt32LE(0x06064b50, 0); r.writeBigUInt64LE(44n, 4);
    r.writeUInt16LE((3 << 8) | 45, 12); r.writeUInt16LE(45, 14);
    r.writeUInt32LE(0, 16); r.writeUInt32LE(0, 20);
    r.writeBigUInt64LE(BigInt(l.items.length), 24); r.writeBigUInt64LE(BigInt(l.items.length), 32);
    r.writeBigUInt64LE(BigInt(l.cdSize), 40); r.writeBigUInt64LE(BigInt(l.cdOffset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0); loc.writeUInt32LE(0, 4); loc.writeBigUInt64LE(BigInt(zip64EndOffset), 8); loc.writeUInt32LE(1, 16);
    parts.push(r, loc);
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(0, 4); e.writeUInt16LE(0, 6);
  e.writeUInt16LE(l.zip64End ? MAX16 : l.items.length, 8);
  e.writeUInt16LE(l.zip64End ? MAX16 : l.items.length, 10);
  e.writeUInt32LE(l.zip64End ? MAX32 : l.cdSize, 12);
  e.writeUInt32LE(l.zip64End ? MAX32 : l.cdOffset, 16);
  e.writeUInt16LE(0, 20);
  parts.push(e);
  return Buffer.concat(parts);
}

async function write(out: Writable, chunk: Buffer, signal: AbortSignal) {
  if (signal.aborted) throw new Error('aborted');
  if (!out.write(chunk)) await new Promise<void>((resolve, reject) => {
    const done = () => { out.off('drain', done); out.off('close', fail); resolve(); };
    const fail = () => { out.off('drain', done); reject(new Error('closed')); };
    out.once('drain', done); out.once('close', fail);
  });
}

/** Streams the archive. Throws if a file changed size underneath (the declared length would be wrong). */
export async function streamZip(out: Writable, entries: ZipEntry[], signal: AbortSignal) {
  const l = layout(entries);
  const crcs: number[] = [];
  for (const item of l.items) {
    await write(out, localHeader(item), signal);
    let crc = 0, bytes = 0;
    const stream = createReadStream(item.entry.path, { highWaterMark: 1024 * 1024 });
    const stop = () => stream.destroy();
    signal.addEventListener('abort', stop, { once: true });
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        crc = crc32(chunk, crc);
        bytes += chunk.length;
        if (bytes > item.entry.size) throw new Error('File grew while zipping.');
        await write(out, chunk, signal);
      }
    } finally { signal.removeEventListener('abort', stop); }
    if (bytes !== item.entry.size) throw new Error('File changed while zipping.');
    crcs.push(crc);
    await write(out, descriptor(item, crc), signal);
  }
  for (let n = 0; n < l.items.length; n++) await write(out, central(l.items[n], crcs[n]), signal);
  await write(out, end(l), signal);
}
