import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
// Static built frontend only. Never boots the household backend.
export default defineConfig({
  outputDir: join(tmpdir(), 'station-tests'),
  testDir: '../../live/flow/station',
  testMatch: '*.runtime.test.mjs',
  timeout: 45000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4182', headless: true, serviceWorkers: "block", screenshot: 'only-on-failure' },
  webServer: {
    cwd: repoRoot,
    command: 'npm run preview --prefix frontend -- --host 127.0.0.1 --port 4182 --strictPort',
    url: 'http://127.0.0.1:4182', reuseExistingServer: false,
  },
});
