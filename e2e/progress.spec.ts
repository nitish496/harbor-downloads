import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
const key = readFileSync('data/access-key.txt', 'utf8').trim();
test('transfer rows show speed, percentage, and metadata/peer-waiting states', async ({ page }) => {
 await page.goto('/');
 await page.getByLabel('Access key', { exact: true }).fill(key);
 await page.getByRole('button', { name: 'Open my space' }).click();
 await expect(page.getByRole('heading', { name: 'Make room for what matters.' })).toBeVisible();
 // Response fixtures test rendering only; never modify the owner's live task or download media.
 await page.route('**/api/state', async route => {
  const response = await route.fetch();
  const state = await response.json();
  const base = { kind: 'torrent', status: 'active', folder_id: null, error: null, created_at: new Date().toISOString() };
  state.transfers = [
   { ...base, id: 'progress-fixture', name: 'Progress rendering fixture', completed: 25 * 1024 * 1024, total: 100 * 1024 * 1024, speed: 512 * 1024, connections: 3, seeders: 1, peers: 3, metadata_pending: 0 },
   { ...base, id: 'metadata-fixture', kind: 'magnet', name: 'Metadata rendering fixture', completed: 0, total: 0, speed: 0, connections: 0, seeders: 0, peers: 0, metadata_pending: 1 },
   { ...base, id: 'peer-fixture', name: 'Peer rendering fixture', completed: 0, total: 1000, speed: 0, connections: 0, seeders: 0, peers: 0, metadata_pending: 0 },
  ];
  await route.fulfill({ response, json: state });
 });
 await page.getByRole('button', { name: /^Transfers/ }).click();
 const payload = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Progress rendering fixture' }) });
 await expect(payload.getByText('25.0%', { exact: true })).toBeVisible();
 await expect(payload.getByText('512.0 KB/s', { exact: true })).toBeVisible();
 await expect(payload.getByText('3 connected peers · 1 seeder', { exact: true })).toBeVisible();
 const metadata = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Metadata rendering fixture' }) });
 await expect(metadata.getByText('Fetching metadata', { exact: true })).toBeVisible();
 await expect(metadata.getByText('Progress pending', { exact: true })).toBeVisible();
 await expect(metadata.getByText('0 B/s', { exact: true })).toBeVisible();
 await expect(metadata.getByRole('progressbar')).not.toHaveAttribute('value');
 const waiting = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Peer rendering fixture' }) });
 await expect(waiting.getByText('Waiting for peers', { exact: true })).toBeVisible();
 await expect(waiting.getByText('0.0%', { exact: true })).toBeVisible();
 await page.setViewportSize({ width: 390, height: 844 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
 await page.screenshot({ path: 'replica/clone-screens/transfer-progress-mobile.png', fullPage: true });
});
