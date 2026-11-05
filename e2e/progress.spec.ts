import { test, expect } from '@playwright/test';
import { signIn, useFixtures } from './helpers';

// Response fixtures test rendering only; they never touch the owner's real transfers.
test('rows show honest progress, speed, ETA and waiting states', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await useFixtures(page);
  await signIn(page);

  const row = (name: string) => page.getByRole('article', { name });
  const payload = row('Progress rendering fixture');
  await expect(payload.getByText('Downloading', { exact: true })).toBeVisible();
  await expect(payload.getByText('25.0%', { exact: true })).toBeVisible();
  await expect(payload.getByText('512.0 KB/s', { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(payload.getByText('3m', { exact: true }).filter({ visible: true })).toHaveCount(1); // 75 MB at 512 KB/s
  await expect(payload.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  await expect(payload.getByRole('button', { name: 'Pause Progress rendering fixture' })).toBeVisible();

  const metadata = row('Metadata rendering fixture');
  await expect(metadata.getByText('Fetching metadata', { exact: true })).toBeVisible();
  await expect(metadata.getByText('File size pending', { exact: true })).toBeVisible();
  await expect(metadata.getByText('25.0%')).toHaveCount(0);
  await expect(metadata.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow', /.+/);

  await expect(row('Peer rendering fixture').getByText('Waiting for peers', { exact: true })).toBeVisible();
  const choose = row('Selection rendering fixture');
  await expect(choose.getByText('Choose files', { exact: true })).toBeVisible();
  await expect(choose.getByRole('button', { name: 'Choose files for Selection rendering fixture' })).toBeVisible();

  // Details drawer shows the same live numbers.
  await payload.click();
  const drawer = page.getByRole('dialog', { name: 'Progress rendering fixture' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('25.0%', { exact: true })).toBeVisible();
  await expect(drawer.getByText('3 / 1', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();

  // Phone layout keeps speed + ETA visible on the card and a big pause target.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(payload.getByText('512.0 KB/s', { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(payload.getByText('3m left', { exact: true })).toBeVisible();
  await expect(payload.getByRole('button', { name: 'Pause Progress rendering fixture' })).toBeVisible();
  await page.screenshot({ path: 'replica/clone-screens/mobile-progress.png', fullPage: true });
});
