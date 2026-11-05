import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const dataDir = path.resolve(process.env.HARBOR_DATA_DIR || 'data');
export const key = () => readFileSync(path.join(dataDir, 'access-key.txt'), 'utf8').trim();

export async function signIn(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to Harbor' })).toBeVisible();
  await page.getByLabel('Access key', { exact: true }).fill(key());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to Harbor' })).not.toBeVisible();
}

export const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Replace live transfers with rendering fixtures (no real downloads are touched). */
export async function useFixtures(page: Page) {
  await page.route('**/api/events', route => route.abort()); // force the polling fallback so fixtures apply
  await page.route('**/api/state', async route => {
    const response = await route.fetch();
    const state = await response.json();
    const now = new Date().toISOString();
    const base = { kind: 'torrent', status: 'active', folder_id: null, error: null, created_at: now, completed_at: null, priority: 0, awaiting_selection: 0, upload_speed: 0, metadata_pending: 0 };
    state.transfers = [
      { ...base, id: '00000000-0000-4000-8000-000000000001', name: 'Progress rendering fixture', completed: 25 * 1024 * 1024, total: 100 * 1024 * 1024, speed: 512 * 1024, upload_speed: 64 * 1024, connections: 3, seeders: 1, peers: 3 },
      { ...base, id: '00000000-0000-4000-8000-000000000002', kind: 'magnet', name: 'Metadata rendering fixture', completed: 0, total: 0, speed: 0, connections: 0, seeders: 0, peers: 0, metadata_pending: 1 },
      { ...base, id: '00000000-0000-4000-8000-000000000003', name: 'Peer rendering fixture', completed: 0, total: 1000, speed: 0, connections: 0, seeders: 0, peers: 0 },
      { ...base, id: '00000000-0000-4000-8000-000000000004', name: 'Selection rendering fixture', status: 'paused', completed: 0, total: 5000, speed: 0, connections: 0, seeders: 0, peers: 0, awaiting_selection: 1 },
    ];
    await route.fulfill({ response, json: state });
  });
}

/** Compact, actionable axe report: one line per rule + element. */
export function axeSummary(violations: { id: string; nodes: { target: unknown[]; failureSummary?: string }[] }[]) {
  return violations.flatMap(v => v.nodes.map(n => `${v.id} → ${n.target.join(' ')} — ${(n.failureSummary || '').split('\n').slice(1, 2).join('').trim()}`));
}
