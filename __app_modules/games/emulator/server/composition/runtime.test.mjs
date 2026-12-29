// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmulatorRuntime } from './runtime.mjs';

// EV2: the runtime hands the detection's own time to the access policy.
describe('emulator runtime identity feed', () => {
  let dir;
  let detect;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-runtime-'));
    fs.mkdirSync(path.join(dir, 'emulation'));
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
    createEmulatorRuntime({
      configService: { getMediaDir: () => dir }, rootLogger: logger, ticketSecret: 'synthetic',
      eventBus: { subscribe: (_topic, handler) => { detect = handler; }, broadcast() {} },
    });
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const saved = () => {
    const file = path.join(dir, 'emulation', '_state', 'players.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  };

  it('stores when the finger was read, not when the event arrived', () => {
    const at = Date.now() - 5 * 60_000;
    detect({ matched: true, userId: 'player_1', at });
    expect(JSON.stringify(saved())).toContain(String(at));
  });

  it('a first touch, an expired detection and one without a time open nothing', () => {
    detect({ matched: true, userId: 'player_1', confirmRequired: true, at: Date.now() });
    detect({ matched: true, userId: 'player_1', at: Date.now() - 11 * 60_000 });
    detect({ matched: true, userId: 'player_1' });
    expect(JSON.stringify(saved())).not.toContain('player_1');
  });
});
