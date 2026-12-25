import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { db, ownerId } from '../src/lib/store';
import { signIn, noHorizontalOverflow } from './helpers';

const createdFolders: string[] = [];
test.afterAll(() => { for (const name of createdFolders) db.prepare('DELETE FROM folders WHERE name=? AND owner_id=?').run(name, ownerId); });

test('wrong access key shows an error and stays on sign-in', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill('definitely-not-the-key');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'access key doesn’t match' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to Harbor' })).toBeVisible();
});

test('signing in opens one live event stream, and signing in again does not add another', async ({ page }) => {
  const open = new Set<string>();
  await page.exposeFunction('streamOpened', (id: string) => open.add(id));
  await page.exposeFunction('streamClosed', (id: string) => open.delete(id));
  await page.addInitScript(() => {
    const Native = window.EventSource, w = window as any;
    window.EventSource = class extends Native {
      id = Math.random().toString();
      constructor(url: string | URL) { super(url); w.streamOpened(this.id); }
      close() { super.close(); w.streamClosed(this.id); }
    };
  });
  await signIn(page);
  await page.waitForTimeout(1500);
  expect(open.size).toBe(1);
  // Same page load with a valid session: the app goes from "loading" to "signed in".
  open.clear();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(open.size).toBe(1);
});

test('desktop and phone layouts render without errors or horizontal overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 500) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  mkdirSync('replica/clone-screens', { recursive: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await expect(page.getByRole('button', { name: /^Add download/ }).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Transfers' })).toBeVisible();
  await page.screenshot({ path: 'replica/clone-screens/desktop-transfers.png', fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  await expect(page.locator('button.fab')).toBeVisible(); // floating add button
  await expect(page.getByRole('navigation', { name: 'Transfers' })).toBeHidden(); // sidebar collapses
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.screenshot({ path: 'replica/clone-screens/mobile-transfers.png', fullPage: true });

  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Torrent discovery' })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.screenshot({ path: 'replica/clone-screens/mobile-settings.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('settings reports the live engine and phone addresses', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.getByText(/Engine connected\. DHT/)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Engine connected' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your phone' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Download limit' }).getByRole('button', { name: 'Unlimited' })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'replica/clone-screens/desktop-settings.png', fullPage: true });
});

test('folders: invalid names are rejected, valid ones appear in the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'New folder' })).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill('bad/name');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('filename');
  const name = `Test folder ${Date.now()}`;
  createdFolders.push(name);
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: new RegExp(name) })).toBeVisible();
});

test('add dialog opens with N and from a pasted magnet anywhere on the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.locator('body').click({ position: { x: 700, y: 500 } });
  await page.keyboard.press('n');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add download' })).toBeVisible();
  await expect(dialog.getByLabel('Download links')).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();

  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Pasted';
  await page.evaluate(text => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })); // a real paste targets the focused element/body
  }, magnet);
  await expect(dialog.getByLabel('Download links')).toHaveValue(magnet);
  await expect(dialog.getByText('1 magnet', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Choose files before downloading' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
});
