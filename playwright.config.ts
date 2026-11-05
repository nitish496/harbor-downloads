import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// This project pins its own Playwright; reuse a preinstalled Chromium when one is present (CI/sandbox).
const preinstalled = '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
export default defineConfig({
  testDir: './e2e', timeout: 60000, workers: 1, reporter: 'list',
  use: { baseURL: process.env.HARBOR_URL || 'http://localhost:4310', headless: true, ...(existsSync(preinstalled) ? { launchOptions: { executablePath: preinstalled } } : {}) },
});
