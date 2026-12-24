/**
 * The same in a real browser, with the app's own request, queue, recording and
 * WebSocket code in the page. Runs only where Playwright's Chromium is installed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { finishRetake, giveId } from '../../../tools/config/demo/retakeFolder.mjs';
import { put, smallDemo } from '../../_lib/demoRetake.mjs';
import { startStation } from '../../_lib/demoStation.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const APP = `
  import { DaysideAPI } from './frontend/src/lib/api.mjs';
  import { setToken, getToken } from './frontend/src/lib/auth.js';
  import { createBrowserMutationQueue } from './frontend/src/lib/browserMutationQueue.js';
  import { wsService } from './frontend/src/services/WebSocketService.js';
  import { putChunk, getChunksForSession } from './__app_modules/personal/weekly-review/browser/hooks/chunkDb.js';
  const queue = createBrowserMutationQueue({ prefix: 'feed:pending:', getOwner: () => 'olive', idOf: (row) => row.id });
  const save = (text) => DaysideAPI('api/v1/notes', { text }, 'POST');
  window.app = {
    save, getToken, setToken, wsService,
    beacon: (text) => navigator.sendBeacon('/api/v1/notes', text),
    keep: (text) => queue.enqueue('olive', { id: text, text }),
    kept: () => queue.snapshot('olive').length,
    flush: () => queue.flush('olive', (row) => save(row.text)),
    record: () => putChunk({ sessionId: 'review', seq: 1, week: 'w', blob: new Blob(['talk']) }),
    recorded: async () => (await getChunksForSession('review')).length,
  };
  wsService.subscribe('note', () => {});
  document.getElementById('root').textContent = 'ready';
`;

describe.runIf(fs.existsSync(chromium.executablePath()))('in a browser', () => {
  let browser; let work; let frontendPath; let home; let station;
  const restart = async () => { const { port } = station; await station.stop(); station = await startStation({ dataDir: home.dataDir, frontendPath, port }); };
  const open = async (context) => { const page = await context.newPage(); await page.goto(`${station.url}/feed`); await ready(page); return page; };
  const ready = (page) => page.waitForFunction(() => window.app?.wsService.connected && document.getElementById('root').textContent === 'ready');

  beforeAll(async () => {
    browser = await chromium.launch();
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-fence-browser-'));
    frontendPath = path.join(work, 'dist');
    put(frontendPath, { 'index.html': '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>' });
    await build({
      stdin: { contents: APP, resolveDir: REPO }, bundle: true, format: 'esm', outfile: path.join(frontendPath, 'app.js'), logLevel: 'error',
      alias: { '@shared-contracts': path.join(REPO, 'shared/contracts'), '@': path.join(REPO, 'frontend/src') }, define: { 'import.meta.env': '{}' },
    });
  }, 60_000);
  afterAll(async () => { await browser?.close(); await station?.stop(); home?.dispose(); fs.rmSync(work, { recursive: true, force: true }); });

  it('keeps everything an old page held out of the new household, and works after the reload', async () => {
    home = smallDemo(); giveId(home.dataDir);
    station = await startStation({ dataDir: home.dataDir, frontendPath });
    const context = await browser.newContext();
    const page = await open(context);
    const other = await open(context);
    let loads = 0;
    page.on('load', () => { loads += 1; });

    await page.evaluate(async () => {
      window.app.setToken('olive-token');
      await window.app.save('before');
      window.app.beacon('before by beacon');
      window.app.keep('queued before the retake');
      await window.app.record();
    });
    await vi.waitFor(() => expect(station.written()).toHaveLength(2));
    expect(await other.evaluate(() => window.app.kept())).toBe(1);

    const { household } = home.prepare(); giveId(household);
    const { port } = station;
    await station.stop();
    // While the station is away, the page goes on collecting.
    await page.waitForFunction(() => !window.app.wsService.connected);
    await page.evaluate(() => { window.app.keep('queued while it was away'); window.app.wsService.send({ topic: 'note', text: 'buffered' }); });
    await finishRetake(home.dataDir, { runDir: home.runDir });
    station = await startStation({ dataDir: home.dataDir, frontendPath, port });

    // Nobody touches either page: the WebSocket finds out, and each page reloads itself.
    for (const each of [page, other]) {
      await each.waitForFunction((id) => document.documentElement.innerHTML.includes(id), station.demo.id, { timeout: 40_000 });
      await ready(each);
    }
    expect(loads).toBe(1);
    expect(await page.evaluate(async () => [window.app.kept(), await window.app.flush(), await window.app.recorded(), window.app.getToken()])).toEqual([0, 0, 0, 'olive-token']);
    expect(station.written()).toEqual([]);
    expect(station.reached).toEqual([]);

    await page.evaluate(async () => {
      window.app.keep('queued after');
      await window.app.flush();
      window.app.beacon('after by beacon');
      window.app.wsService.send({ topic: 'note', text: 'after by socket' });
      await window.app.record();
    });
    await vi.waitFor(() => expect(station.written().map(({ body, socket }) => body?.text ?? body ?? socket).sort()).toEqual(['after by beacon', 'after by socket', 'queued after']));
    expect(await page.evaluate(() => window.app.recorded())).toBe(1);
    expect(loads).toBe(1);
    await context.close();
  }, 90_000);

  it('refuses what an old page sends as it goes, and does not reload when the same household comes back', async () => {
    const context = await browser.newContext();
    const page = await open(context);
    const before = station.written().length;
    await page.evaluate(() => { window.stillHere = true; window.app.keep('kept over a restart'); });
    await restart();
    await ready(page);
    expect(await page.evaluate(async () => [window.stillHere, await window.app.flush()])).toEqual([true, 1]);
    expect(station.written()).toHaveLength(before + 1);

    const { household } = home.prepare('20270216T221300-00000002'); giveId(household);
    await station.stop();
    await finishRetake(home.dataDir, { runDir: home.runDir });
    await page.evaluate(() => window.addEventListener('pagehide', () => { window.app.beacon('leaving'); window.app.save('leaving').catch(() => {}); }));
    station = await startStation({ dataDir: home.dataDir, frontendPath, port: station.port });
    await page.waitForFunction(() => !window.stillHere, undefined, { timeout: 40_000 });
    await ready(page);
    expect(station.written()).toEqual([]);
    await context.close();
  }, 90_000);
});
