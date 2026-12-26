import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173';
const channel = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
  ? 'chrome'
  : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/e2e',
  use: {
    baseURL,
    channel,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
    timeout: 60_000,
  },
});
