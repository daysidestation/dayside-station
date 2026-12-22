import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startDemoMode } from './demoMode.mjs';

let dataDir;
let logger;
let runner;
let demo;
const start = (env, options = {}) => startDemoMode({ env, dataDir, mediaDir: '/media', repoRoot: '/app', logger, runner, ...options });
const markAsDemo = () => fs.writeFileSync(path.join(dataDir, 'demo-seed.marker'), 'dayside-demo-seed-v1\n');

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-mode-'));
  logger = { info: vi.fn(), error: vi.fn() };
  runner = { run: vi.fn(async () => ({ stdout: '', stderr: '' })) };
});
afterEach(() => {
  demo?.stop();
  demo = null;
  vi.useRealTimers();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('demo mode', () => {
  it('does nothing unless the setting is exactly "true", even on a demo household', async () => {
    markAsDemo();
    for (const value of [undefined, '', '1', 'false', 'TRUE']) expect(await start({ DAYSIDE_DEMO_MODE: value })).toBeNull();
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('refuses a household that is not marked as a demo', async () => {
    expect(await start({ DAYSIDE_DEMO_MODE: 'true' })).toBeNull();
    expect(runner.run).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('demo.refused', expect.anything());
  });

  it('generates before the household loads, then again through the day', async () => {
    vi.useFakeTimers();
    markAsDemo();
    demo = await start({ DAYSIDE_DEMO_MODE: 'true' }, { refreshMs: 1000 });
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(runner.run.mock.calls[0][1]).toEqual(expect.arrayContaining(['--data-dir', dataDir, '--media-dir', '/media']));
    const reread = vi.fn();
    demo.onGenerated(reread);
    await vi.advanceTimersByTimeAsync(3000);
    expect(reread).toHaveBeenCalledTimes(3);
    expect(runner.run).toHaveBeenCalledTimes(4);
  });

  it('never runs two generators at once, and keeps going after a failure', async () => {
    vi.useFakeTimers();
    markAsDemo();
    demo = await start({ DAYSIDE_DEMO_MODE: 'true' }, { refreshMs: 1000 });
    let fail;
    runner.run.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(runner.run).toHaveBeenCalledTimes(2);
    fail(new Error('disk full'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(logger.error).toHaveBeenCalledWith('demo.generate_failed', expect.objectContaining({ error: 'disk full' }));
    expect(runner.run).toHaveBeenCalledTimes(3);
  });
});
