import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
// Static built frontend only. Never boots the household backend.
export default defineConfig({
  outputDir: join(tmpdir(), 'finance-dashboard-tests'),
  testDir: '../../live/flow/finance',
  testMatch: 'dashboard.runtime.test.mjs',
  timeout: 45000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4180', headless: true, screenshot: 'only-on-failure' },
  webServer: {
    cwd: repoRoot,
    command: 'npm run preview --prefix frontend -- --host 127.0.0.1 --port 4180 --strictPort',
    url: 'http://127.0.0.1:4180', reuseExistingServer: false,
  },
});
