import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { db, ownerId, downloadsDir } from '../src/lib/store';
import { signIn } from './helpers';

// A completed download created directly in the server's database (same HARBOR_DATA_DIR) with a generated WAV.
const id = randomUUID();
const dir = path.join(downloadsDir, id);
const name = 'Playback test fixture.wav';
const label = 'Generated media test fixture';

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const samples = 44100 * 2;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  writeFileSync(path.join(dir, name), wav);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO transfers(id,owner_id,name,source,kind,status,total,completed,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, ownerId, label, 'test-fixture', 'http', 'complete', wav.length, wav.length, now, now, now);
});
test.afterAll(() => { db.prepare('DELETE FROM transfers WHERE id=?').run(id); rmSync(dir, { recursive: true, force: true }); });

test('library opens a finished download and plays and seeks its audio', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: /^All files/ }).click();
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: `Download ${label} as ZIP` })).toHaveAttribute('href', `/api/zip/${id}`);
  await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
  await expect(page.getByRole('link', { name: 'Download all as ZIP' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`view=library&id=${id}`));

  await page.getByRole('button', { name: `Play ${name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  const audio = dialog.locator('audio');
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.readyState)).toBeGreaterThanOrEqual(2);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(2, 1);
  await audio.evaluate(async (a: HTMLAudioElement) => { a.muted = true; await a.play(); a.currentTime = 1; });
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(1);
  await expect(dialog.getByRole('link', { name: 'Download' })).toHaveAttribute('href', new RegExp(`/api/file/${id}\\?path=`));
  await page.screenshot({ path: 'replica/clone-screens/desktop-player.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();

  // ZIP of the whole download streams with an exact length.
  const zip = await page.request.get(`/api/zip/${id}`);
  expect(zip.status()).toBe(200);
  expect(Number(zip.headers()['content-length'])).toBe((await zip.body()).length);
});
