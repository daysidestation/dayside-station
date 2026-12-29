import { describe, expect, it } from 'vitest';
import { EXIT, renderMarkdown, summarise } from './report.mjs';

const row = (overrides = {}) => ({
  commit: 'abc1234', dirty: false, set: 'signed-out', page: 'devices', pageName: 'Devices', width: 1440, height: 900,
  signedIn: false, firstUseCard: false, firstUseCardSeen: false, playing: false, playingSeen: false, lostTouch: { seen: false, firstAt: null, shownMs: 0, showing: false },
  layoutShift: { score: 0.02, total: 0.02, shifts: 1, worst: [] },
  art: { collections: [], failures: [] }, shots: [], unanswered: [],
  ...overrides,
});
const sweep = (overrides = {}) => ({ commit: 'abc1234', set: 'signed-out', signedIn: false, from: 1500, to: 340, step: 10, widths: 117, failures: [], ...overrides });

describe('summarise', () => {
  it('passes a run whose every measurement is inside its limit', () => {
    const result = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.harness).toBe('ok');
    expect(result.exitCode).toBe(EXIT.pass);
    expect(result.layoutShift.ok && result.raggedArt.ok && result.topBar.ok).toBe(true);
  });

  it('reports a measured layout shift over the limit as a measurement, with the row it came from', () => {
    const result = summarise({ rows: [row({ layoutShift: { score: 0.31, total: 0.4, shifts: 3, worst: [] } }), row({ page: 'home', pageName: 'Home' })], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(result.harness).toBe('ok');
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.layoutShift.ok).toBe(false);
    expect(result.layoutShift.over).toEqual([{ set: 'signed-out', page: 'devices', width: 1440, score: 0.31 }]);
    expect(result.raggedArt.ok).toBe(true);
  });

  it('counts a shift of exactly the limit as over: the rule is under 0.1', () => {
    const result = summarise({ rows: [row({ layoutShift: { score: 0.1, total: 0.1, shifts: 1, worst: [] } })], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.layoutShift.ok).toBe(false);
  });

  it('reports ragged art and a top bar past its edge the same way', () => {
    const ragged = row({ page: 'home', art: { collections: [], failures: [{ container: 'home-line-carry-on', code: 'boxes-differ-undeclared' }] } });
    const result = summarise({ rows: [ragged], sweeps: [sweep({ failures: [{ width: 800, parent: 'media-dock', name: 'settings', by: 12 }] })], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.raggedArt).toMatchObject({ ok: false, failures: 1 });
    expect(result.topBar).toMatchObject({ ok: false, widths: [800] });
  });

  it('says the harness broke when rows are missing or the runner failed, whatever was measured', () => {
    const missing = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(missing.harness).toBe('broke');
    expect(missing.exitCode).toBe(EXIT.harnessBroke);
    expect(missing.problems.join(' ')).toMatch(/1 of 2/);
    const failed = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: true });
    expect(failed.exitCode).toBe(EXIT.harnessBroke);
  });

  it('judges the done rule on Devices, Home and Browse, signed in and signed out', () => {
    const history = row({ page: 'history', pageName: 'History', layoutShift: { score: 0.5, total: 0.5, shifts: 1, worst: [] } });
    const result = summarise({ rows: [row(), history], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(result.layoutShift.ok).toBe(false);
    expect(result.doneRule.layoutShift).toBe(true);
    const audit = row({ set: 'as-audited', layoutShift: { score: 0.5, total: 0.5, shifts: 1, worst: [] } });
    expect(summarise({ rows: [audit], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false }).doneRule.layoutShift).toBe(true);
  });
});

describe('renderMarkdown', () => {
  it('carries the conditions with every measurement', () => {
    const results = { commit: 'abc1234', dirty: false, takenAt: '2026-01-01T00:00:00.000Z', rows: [row({ firstUseCard: true, firstUseCardSeen: true, lostTouch: { seen: true, firstAt: 400, shownMs: 310, showing: false } })], sweeps: [sweep()], summary: summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false }) };
    const text = renderMarkdown(results);
    expect(text).toMatch(/\| Commit \| Page \| Width \| Signed in \| First-use card \| Something playing \| Lost-touch warning \| Layout shift \|/);
    expect(text).toMatch(/\| abc1234 \| Devices \| 1440 \| no \| showing \| no \| shown 310 ms \| 0\.020 \|/);
  });

  it('leads with whether the harness ran, apart from what it measured', () => {
    const summary = summarise({ rows: [], sweeps: [], expected: { rows: 1, sweeps: 1 }, runnerFailed: true });
    const text = renderMarkdown({ commit: 'abc1234', dirty: true, takenAt: '2026-01-01T00:00:00.000Z', rows: [], sweeps: [], summary });
    expect(text).toMatch(/Harness: broke/);
    // Nothing was measured, so nothing may read as a pass.
    expect(text).not.toMatch(/: pass/);
    expect(text.match(/not judged/g)).toHaveLength(4);
    expect(text).toMatch(/abc1234 \(with uncommitted changes\)/);
  });
});
