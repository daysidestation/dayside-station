// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { sittingsOf, checkpointsOf, heuristicMood, runCalibration, sample } from './piano-mood-calibrate.cli.mjs';
import { moodSummary } from '../../../../shared/music/learnMood.mjs';

const task = { key: 'k', parts: ['rh'], range: { start: 1, end: 2 }, mode: 'free', depth: 0 };
const at = (m) => new Date(Date.UTC(2026, 11, 18, 17, 0) + m * 60000).toISOString();
const take = (i, pass, m = i) => ({ id: `t${i}`, task, at: at(m), dayKey: '2026-12-18', passedCredits: pass ? ['k'] : [], result: { criteria: { cleanliness: pass ? 1 : 0.28 } } });

describe('piano-mood-calibrate', () => {
  it('cuts sittings at 15-minute gaps and checkpoints on the default throttle', () => {
    const ev = [0, 1, 2, 3, 4, 5, 6, 40].map((m, i) => take(i, false, m));
    const sittings = sittingsOf(ev);
    expect(sittings.map((s) => s.length)).toEqual([7, 1]);
    expect(checkpointsOf(sittings[0]).map((c) => c.takes.length)).toEqual([4, 7]);
  });
  it('labels blow-ups frustrated and passes flowing', () => {
    const label = (takes) => heuristicMood(moodSummary({ takes: takes.map((entry) => ({ entry })), now: takes.at(-1).at }));
    expect(label([0, 1, 2, 3].map((i) => take(i, false)))).toBe('frustrated');
    expect(label([0, 1, 2, 3].map((i) => take(i, true)))).toBe('flowing');
  });
  it('reports agreement with a fake gateway', async () => {
    const items = sample([{ label: 'trying', summary: { a: 1 } }, { label: 'frustrated', summary: { a: 2 } }], 5);
    const gw = { evaluate: async (state) => ({ answers: { mood: { choice: state.includes('2') ? 'frustrated' : 'flowing', confidence: 0.9 } } }) };
    const r = await runCalibration({ items, decisionGateway: gw });
    expect(r).toMatchObject({ n: 2, answered: 2, agreement: 0.5, falseActs: 0 });
  });
});
