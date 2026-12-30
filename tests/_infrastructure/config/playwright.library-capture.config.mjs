// The Library capture: a measuring run, not a gate. It loads the built
// frontend from the same static server the browser-platform specs use, with
// every answer supplied by the sample household. Start it with
// `npm run capture:library`, which judges the numbers afterwards.
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
// Its own port, so a capture and the browser-platform specs can run together.
const port = 4189;
const out = process.env.LIBRARY_CAPTURE_OUT || `${repoRoot}tests/_artifacts/library-capture/unnamed`;

export default defineConfig({
  testDir: '../../isolated/e2e/browser-platform/library-capture',
  outputDir: `${out}/playwright`,
  timeout: 60_000,
  // Each load waits sixteen seconds by design; loads do not share a page.
  workers: Number(process.env.LIBRARY_CAPTURE_WORKERS) || 4,
  retries: 0,
  reporter: [['line']],
  // The probes are checked in a page first: if one is broken, nothing is measured with it.
  // Layout shift is reported by Chromium only.
  projects: [
    { name: 'probes', testMatch: 'probes.capture.mjs', use: { browserName: 'chromium' } },
    { name: 'chromium', testMatch: 'library.capture.mjs', dependencies: ['probes'], use: { browserName: 'chromium' } },
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    serviceWorkers: 'block',
    screenshot: 'off',
  },
  webServer: {
    cwd: repoRoot,
    command: `node tests/_infrastructure/harnesses/browser-platform-server.mjs ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
