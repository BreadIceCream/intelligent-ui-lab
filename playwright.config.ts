import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173';
const channel = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
  ? 'chrome'
  : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/browser/current',
  use: {
    baseURL,
    channel,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  globalSetup: './apps/client/playwright-server.ts',
});
