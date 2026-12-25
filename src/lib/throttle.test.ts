import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bucket } from './throttle';

test('a low speed limit holds even with many parallel connections', async () => {
  // 64 KB asked for at once at 16 KB/s: about 3-4 seconds, however many connections share it.
  const bucket = new Bucket(); bucket.setRate(16_384);
  const start = Date.now();
  await Promise.all(Array.from({ length: 16 }, () => bucket.take(4096)));
  assert.ok(Date.now() - start > 2800, `took only ${Date.now() - start} ms`);
});

test('waiting stops on abort and leaves no listeners behind', async () => {
  const bucket = new Bucket(); bucket.setRate(1_000_000);
  const abort = new AbortController(); let listeners = 0;
  const { signal } = abort, add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((...a: Parameters<typeof add>) => { listeners++; add(...a); }) as typeof add;
  signal.removeEventListener = ((...a: Parameters<typeof remove>) => { listeners--; remove(...a); }) as typeof remove;
  for (let i = 0; i < 20; i++) await bucket.take(100_000, signal);
  assert.equal(listeners, 0);
  bucket.setRate(1);
  const waiting = bucket.take(1_000_000, signal);
  setTimeout(() => abort.abort(), 20);
  await waiting;
});
