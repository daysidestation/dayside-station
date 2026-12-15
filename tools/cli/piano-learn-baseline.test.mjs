import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  localDay, periodOf, stepId, drillId, toTake, splitSittings, descentStats, drillReturns,
  newStepsPerSitting, endingOnMiss, replayStats, mashingStats, rhythmStats, measure, renderMarkdown, loadAttempts, resolveDataDir,
} from './piano-learn-baseline.cli.mjs';

const TZ = 'America/Los_Angeles';
const step = (over = {}) => ({ scoreId: 's1', passageId: 'm1-4', parts: ['rh'], range: { start: 0, end: 3 }, mode: 'free', tempoPercent: null, depth: 0, ...over });
const parent = step();
const drill = (over = {}) => step({ range: { start: 1, end: 2 }, depth: 1, reason: 'focus-bars', parent, ...over });
let seq = 0;
const attempt = (minute, task, passed, over = {}) => ({
  user_id: 'learner-a', status: 'completed', created_at: new Date(Date.UTC(2026, 11, 3, 18, minute)).toISOString(),
  context: { learnCoachTask: task }, verdict: { passed }, diagnostics: { expected_notes: 8, wrong_notes: 0 }, attempt_id: `a${seq += 1}`, ...over,
});
const takes = (list) => list.map((a) => toTake(a, TZ)).filter(Boolean);

describe('days and periods', () => {
  it('groups by local day, not the UTC day', () => {
    expect(localDay('2026-12-02T03:00:00Z', TZ)).toBe('2026-12-01');
    expect(localDay('2026-12-02T03:00:00Z', 'UTC')).toBe('2026-12-02');
  });
  it('splits at the rule changes', () => {
    expect(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-09'].map(periodOf)).toEqual(['before', 'dec01', 'since', 'since']);
  });
});

describe('identity', () => {
  it('ignores criteria and fingerprint, keeps tags', () => {
    expect(stepId(step({ criteria: { cleanliness: 0.8 }, fingerprint: 'x' }))).toBe(stepId(step({ criteria: { cleanliness: 0.95 }, fingerprint: 'y' })));
    expect(stepId(step({ rhythm: true }))).not.toBe(stepId(step()));
    expect(stepId(step({ reason: 'no-beat' }))).not.toBe(stepId(step()));
    expect(stepId(step({ mode: 'cued', tempoPercent: 70 }))).not.toBe(stepId(step({ mode: 'cued', tempoPercent: 50 })));
    expect(stepId(step({ assist: 'none', mode: 'cued', tempoPercent: 70 }))).toBe(stepId(step({ assist: 'none' })));
    expect(drillId(drill())).not.toBe(drillId(drill({ passageId: 'm5-8' })));
  });
  it('drops non-coach, unfinished, invalid and voided attempts', () => {
    expect(takes([attempt(0, undefined, true), attempt(1, step(), true, { status: 'aborted' }), attempt(2, step(), true, { validity: 'invalid' }), attempt(3, step(), true, { voided: { reason: 'x' } })])).toEqual([]);
  });
});

describe('sittings', () => {
  it('ends after a gap over 20 minutes, per learner', () => {
    const s = splitSittings(takes([attempt(0, step(), true), attempt(20, step(), true), attempt(41, step(), false), attempt(41, step(), true, { user_id: 'learner-b' })]));
    expect(s.map((x) => [x.user, x.takes.length])).toEqual([['learner-a', 2], ['learner-a', 1], ['learner-b', 1]]);
  });
});

describe('descents and returns', () => {
  const list = takes([
    attempt(0, parent, false), attempt(1, parent, false),
    attempt(2, drill(), false), attempt(3, drill(), true), // descent 1
    attempt(4, parent, false), attempt(5, drill(), true), // descent 2
    attempt(6, parent, true),
    attempt(7, drill({ depth: 2, range: { start: 2, end: 2 }, parent: drill() }), false), // below parent: a descent into another drill
    attempt(8, drill(), false), // climbing back up is not a descent
  ]);
  it('counts descents per drill per day, not climbs or repeats', () => {
    const d = descentStats(list);
    expect(d.rows.map((r) => r.descents).sort()).toEqual([1, 2]);
    expect(d.distribution).toEqual({ 1: 1, 2: 1 });
    expect(d.threeOrMore).toBe(0);
    expect(d.byOrdinal[1]).toEqual({ n: 2, parentPassed: 0 });
    expect(d.byOrdinal[2]).toEqual({ n: 1, parentPassed: 1 });
  });
  it('a drill resumed as the first take of the day is no descent', () => {
    const d = descentStats(takes([attempt(0, drill(), false)]));
    expect(d.distribution).toEqual({ 0: 1 });
  });
  it('reports whether the parent passed later the same day, by reason', () => {
    expect(drillReturns(list)['focus-bars']).toEqual({ n: 2, returned: 1 });
    // a parent pass BEFORE the drill does not count
    expect(drillReturns(takes([attempt(0, parent, true), attempt(1, drill(), true)]))['focus-bars']).toEqual({ n: 1, returned: 0 });
  });
});

describe('sitting measures', () => {
  const all = takes([
    attempt(0, step(), true), attempt(1, step(), true), attempt(2, drill(), true), attempt(3, step({ passageId: 'm5-8', range: { start: 4, end: 7 } }), false),
    attempt(40, step(), true), attempt(41, step({ reason: 'warm-up', passageId: 'm9', range: { start: 8, end: 9 } }), true),
  ]);
  const sittings = splitSittings(all);
  it('counts first passes of non-drill steps once, over all history', () => {
    expect(newStepsPerSitting(sittings, all).map((s) => s.newSteps)).toEqual([1, 0]);
  });
  it('knows which sittings ended on a miss', () => {
    expect(endingOnMiss(sittings)).toEqual({ n: 2, missed: 1 });
  });
  it('counts replays after one and after two earlier passes', () => {
    expect(replayStats(all, all)).toEqual({ n: 6, afterOne: 2, afterTwo: 1 });
  });
  it('flags key mashing and rhythm pass rate', () => {
    const t = takes([
      attempt(0, step(), false, { diagnostics: { expected_notes: 8, wrong_notes: 16 } }),
      attempt(1, step(), false, { diagnostics: { expected_notes: 8, wrong_notes: 15 } }),
      attempt(2, step({ rhythm: true }), true), attempt(3, step({ rhythm: true }), false),
    ]);
    expect(mashingStats(t)).toEqual({ n: 4, mashed: 1 });
    expect(rhythmStats(t)).toEqual({ n: 2, passed: 1 });
  });
});

describe('report and loading', () => {
  it('uses history before the period for first passes', () => {
    const older = attempt(0, step(), true, { created_at: '2026-11-20T18:00:00Z' });
    const result = measure(takes([older, attempt(0, step(), true)]));
    expect(result['learner-a'].since.newSteps).toEqual([0]);
    expect(result['learner-a'].before.newSteps).toEqual([1]);
    const md = renderMarkdown(result, { tz: TZ });
    expect(md).toContain('learner-a');
    expect(md).toContain('Ending on a miss');
  });
  it('reads yml attempts from a data dir and counts unreadable files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-'));
    const folder = path.join(dir, 'users', 'learner-a', 'apps', 'piano', 'attempts', '2026-12-03');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'a.yml'), 'status: completed\ncreated_at: 2026-12-03T18:00:00.000Z\n');
    fs.writeFileSync(path.join(folder, 'b.yml'), 'a: [unclosed\n');
    const { attempts, unreadable } = loadAttempts(dir);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].user_id).toBe('learner-a');
    expect(unreadable).toBe(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it('resolves the data dir from the flag, env, then .env', () => {
    expect(resolveDataDir({ data: '/x/data', env: {} })).toBe('/x/data');
    expect(resolveDataDir({ env: { DAYSIDE_BASE_PATH: '/y' } })).toBe('/y/data');
    expect(resolveDataDir({ env: {}, dotenv: 'A=1\nDAYSIDE_BASE_PATH="/z"\n' })).toBe('/z/data');
    expect(() => resolveDataDir({ env: {}, dotenv: '' })).toThrow(/--data/);
  });
});
