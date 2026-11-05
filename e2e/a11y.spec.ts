import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { db, ownerId, downloadsDir } from '../src/lib/store';
import { signIn, useFixtures, axeSummary } from './helpers';

// WCAG 2 AA scan of every screen, in both color schemes.
const id = randomUUID();
const dir = path.join(downloadsDir, id);
test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'Notes.txt'), 'Accessibility fixture\n');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO transfers(id,owner_id,name,source,kind,status,total,completed,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, ownerId, 'A11y library fixture', 'test-fixture', 'http', 'complete', 22, 22, now, now, now);
});
test.afterAll(() => { db.prepare('DELETE FROM transfers WHERE id=?').run(id); rmSync(dir, { recursive: true, force: true }); });

async function scan(page: Page, where: string) {
  // The text preview iframe is sandboxed on purpose (no scripts), so axe cannot enter it.
  // Let dialogs and sheets finish their entrance animation so colours are measured, not mid-fade blends.
  await page.waitForTimeout(450);
  const { violations } = await new AxeBuilder({ page }).exclude('.player iframe').analyze();
  expect(axeSummary(violations), `axe violations on ${where}`).toEqual([]);
}

for (const scheme of ['dark', 'light'] as const) {
  test(`${scheme}: sign-in screen`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Sign in to Harbor' })).toBeVisible();
    await scan(page, 'sign-in');
  });

  test(`${scheme}: transfers, details drawer and add dialog (desktop)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await useFixtures(page);
    await signIn(page);
    await expect(page.getByRole('article', { name: 'Progress rendering fixture' })).toBeVisible();
    await scan(page, 'transfers list');
    await page.getByRole('article', { name: 'Progress rendering fixture' }).click();
    await expect(page.getByRole('dialog', { name: 'Progress rendering fixture' })).toBeVisible();
    await scan(page, 'details drawer');
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Add download' })).toBeVisible();
    await scan(page, 'add dialog');
  });

  test(`${scheme}: settings and library player (desktop)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Torrent discovery' })).toBeVisible();
    await scan(page, 'settings');
    await page.goto(`/?view=library&id=${id}`);
    await page.getByRole('button', { name: 'Play Notes.txt', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Notes.txt' })).toBeVisible();
    await scan(page, 'library player');
  });

  test(`${scheme}: phone layout`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await useFixtures(page);
    await signIn(page);
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
    await scan(page, 'phone transfers');
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Library' }).click();
    await scan(page, 'phone library');
  });
}
