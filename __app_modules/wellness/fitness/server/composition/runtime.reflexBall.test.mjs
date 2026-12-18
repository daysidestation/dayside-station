import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFitnessServices } from './runtime.mjs';
import { buildRunRecord, resolveReflexBallConfig } from '../../shared/reflexBall.mjs';

let root;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-wiring-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('Reflex Ball service wiring', () => {
  it('a saved run lands in the run log under the household config, and shows in the session history', async () => {
    const { reflexBallRunService, activityRegistry } = createFitnessServices({
      configService: { getHouseholdPath: (relative) => path.join(root, relative) },
      mediaRoot: path.join(root, 'media'), defaultHouseholdId: 'home', logger,
      loadFitnessConfig: () => ({ reflex_ball: { anti_cheat: { mode: 'mark' } } }),
    });
    const t0 = Date.parse('2026-12-17T18:00:00.000Z');
    const run = { startedAt: t0, lastAt: t0 + 450, endedAt: t0 + 1450, streak: 2, inferred: 0, endReason: 'fumble', punches: [
      { at: t0, gapMs: null, force: 524, counter: 7, missed: 0, seq: 1 }, { at: t0 + 450, gapMs: 450, force: 352, counter: 8, missed: 0, seq: 2 }] };
    const record = buildRunRecord({ id: 'rb-1', run, riderId: 'player-a', config: resolveReflexBallConfig({}) });
    expect((await reflexBallRunService.save(record, 'home')).created).toBe(true);
    expect(fs.existsSync(path.join(root, 'fitness/log/reflex-ball/2026-12-17/rb-1.yml'))).toBe(true);
    expect(reflexBallRunService.config('home').anti_cheat.mode).toBe('mark');
    expect(activityRegistry.providers.map((p) => p.type)).toContain('reflex-ball');
  });
});
