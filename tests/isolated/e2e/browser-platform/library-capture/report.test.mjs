import { describe, expect, it } from 'vitest';
import { EXIT, renderMarkdown, summarise } from './report.mjs';

const row = (overrides = {}) => ({
  commit: 'abc1234', dirty: false, set: 'signed-out', page: 'devices', pageName: 'Devices', width: 1440, height: 900,
  planned: { signedIn: false, firstUseCard: false, playing: false },
  signedIn: false, firstUseCard: false, playing: false, connectionLost: false,
  lostTouch: { seen: false, firstAt: null, shownMs: 0, showing: false },
  layoutShift: { score: 0.02, total: 0.02, shifts: 1, worst: [] },
  art: { collections: [], failures: [] }, shots: [], unanswered: [],
  ...overrides,
});
const sweep = (overrides = {}) => ({ commit: 'abc1234', set: 'signed-out', planned: { signedIn: false }, signedIn: false, from: 1500, to: 340, step: 10, widths: 117, failures: [], ...overrides });
const one = (overrides) => summarise({ rows: [row(overrides)], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
const control = (id, tripped = true) => ({ id, tripped, detail: 'x' });

describe('summarise', () => {
  it('passes a run whose every measurement is inside its limit', () => {
    const result = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.harness).toBe('ok');
    expect(result.exitCode).toBe(EXIT.pass);
    expect(result.layoutShift.ok && result.raggedArt.ok && result.topBar.ok).toBe(true);
  });

  it('reports a measured layout shift over the limit as a measurement, with the row it came from', () => {
    const result = summarise({ rows: [row({ layoutShift: { score: 0.31, total: 0.4, shifts: 3, worst: [] } }), row({ page: 'today', pageName: 'Today' })], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(result.harness).toBe('ok');
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.layoutShift.ok).toBe(false);
    expect(result.layoutShift.over).toEqual([{ set: 'signed-out', page: 'devices', width: 1440, score: 0.4 }]);
    expect(result.raggedArt.ok).toBe(true);
  });

  it('counts a shift of exactly the limit as over: the rule is under 0.1', () => {
    const result = summarise({ rows: [row({ layoutShift: { score: 0.1, total: 0.1, shifts: 1, worst: [] } })], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.layoutShift.ok).toBe(false);
  });

  it('reports ragged art and a top bar past its edge the same way', () => {
    const ragged = row({ page: 'today', art: { collections: [], failures: [{ container: 'home-line-carry-on', code: 'boxes-differ-undeclared' }] } });
    const result = summarise({ rows: [ragged], sweeps: [sweep({ failures: [{ width: 800, parent: 'media-dock', name: 'settings', by: 12 }] })], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.raggedArt).toMatchObject({ ok: false, failures: 1 });
    expect(result.topBar).toMatchObject({ ok: false, widths: [800] });
  });

  it('reports a phone header of two rows as over its limit, and says nothing of wider pages', () => {
    const header = { ok: false, height: 113, failures: [{ code: 'too-tall' }, { code: 'second-row', name: 'gear' }] };
    const run = { rows: [row(), row({ width: 360, header })], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false };
    const result = summarise(run);
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.phoneHeader).toEqual({ ok: false, measured: 1, over: [{ set: 'signed-out', page: 'devices', width: 360, height: 113, codes: ['too-tall', 'second-row gear'] }] });
    const table = renderMarkdown({ commit: 'abc1234', build: 'fresh', takenAt: 'now', rows: run.rows, sweeps: run.sweeps, summary: result });
    expect(table).toMatch(/Phone header, one row of 57 px or less: FAIL \(1 of 1 phone loads over\)/);
    expect(table).toMatch(/FAIL \(header\)/);
    expect(one({ width: 360, header: { ok: true, height: 57, failures: [] } }).phoneHeader.ok).toBe(true);
  });

  it('reports a button past its right edge as over the limit, with the page and what it was', () => {
    const edges = { ok: false, measured: 40, failures: [{ name: 'play', within: 'tile', by: 126.5 }] };
    const run = { rows: [row(), row({ page: 'today', pageName: 'Today', set: 'long-names', width: 360, edges })], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false };
    const result = summarise(run);
    expect(result.exitCode).toBe(EXIT.overLimit);
    expect(result.rightEdges).toEqual({ ok: false, measured: 1, over: [{ set: 'long-names', page: 'today', width: 360, failures: edges.failures }] });
    const table = renderMarkdown({ commit: 'abc1234', build: 'fresh', takenAt: 'now', rows: run.rows, sweeps: run.sweeps, summary: result });
    expect(table).toMatch(/Buttons and labels inside their right edge, long names: FAIL \(1 of 1 loads over\)/);
    expect(table).toMatch(/today at 360 px: play passes tile by 126.5 px/);
    expect(table).toMatch(/FAIL \(right edge\)/);
  });

  it('says the harness broke when rows are missing or the runner failed, whatever was measured', () => {
    const missing = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(missing.harness).toBe('broke');
    expect(missing.exitCode).toBe(EXIT.harnessBroke);
    expect(missing.problems.join(' ')).toMatch(/1 of 2/);
    const failed = summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: true });
    expect(failed.exitCode).toBe(EXIT.harnessBroke);
  });

  it('judges the done rule on Devices, Today, Catalog and History, signed in and signed out', () => {
    const search = row({ page: 'search', pageName: 'Search', layoutShift: { score: 0.5, total: 0.5, shifts: 1, worst: [] } });
    const result = summarise({ rows: [row(), search], sweeps: [sweep()], expected: { rows: 2, sweeps: 1 }, runnerFailed: false });
    expect(result.layoutShift.ok).toBe(false);
    expect(result.doneRule.layoutShift).toBe(true);
    const audit = row({ set: 'as-audited', layoutShift: { score: 0.5, total: 0.5, shifts: 1, worst: [] } });
    expect(summarise({ rows: [audit], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false }).doneRule.layoutShift).toBe(true);
  });
});

describe('conditions and the lost-touch warning', () => {
  it('says the harness broke when a page did not meet the conditions the row was planned under', () => {
    for (const observed of [{ signedIn: true }, { firstUseCard: true }, { playing: true }]) {
      const result = one(observed);
      expect(result.harness).toBe('broke');
      expect(result.exitCode).toBe(EXIT.harnessBroke);
      expect(result.problems.join(' ')).toMatch(/Devices at 1440 px, signed-out/);
    }
    const sweepOff = summarise({ rows: [row()], sweeps: [sweep({ signedIn: true })], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(sweepOff.exitCode).toBe(EXIT.harnessBroke);
  });

  it('fails a lost-touch warning drawn while the connection was never lost, whatever the score', () => {
    const result = one({ lostTouch: { seen: true, firstAt: 400, shownMs: 310, showing: false } });
    expect(result.harness).toBe('ok');
    expect(result.layoutShift.ok).toBe(true);
    expect(result.lostTouch).toEqual({ ok: false, rows: [{ set: 'signed-out', page: 'devices', width: 1440, shownMs: 310 }] });
    expect(result.doneRule.lostTouch).toBe(false);
    expect(result.exitCode).toBe(EXIT.overLimit);
  });

  it('accepts the warning when the connection really was lost', () => {
    const result = one({ connectionLost: true, lostTouch: { seen: true, firstAt: 400, shownMs: 310, showing: true } });
    expect(result.lostTouch.ok).toBe(true);
    expect(result.exitCode).toBe(EXIT.pass);
  });
});

describe('the other arrival order', () => {
  it('counts in the done rule, and its rows say which order they met', () => {
    const reversed = row({ set: 'signed-out-reversed', answerOrder: 'reversed', page: 'today', pageName: 'Today', layoutShift: { score: 0.2, total: 0.2, shifts: 1, worst: [] } });
    const result = summarise({ rows: [reversed], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    expect(result.doneRule.layoutShift).toBe(false);
    const text = renderMarkdown({ commit: 'abc1234', dirty: false, build: 'fresh', takenAt: 'now', summary: result, rows: [reversed], sweeps: [sweep()] });
    expect(text).toMatch(/\| Today \| 1440 \| no \| not showing \| no \| reversed \|/);
  });
});

describe('which layout shift figure is judged', () => {
  it('judges every shift added up, so the same shifts spread out by a slow machine still fail', () => {
    const fast = one({ layoutShift: { score: 0.12, total: 0.12, shifts: 2, worst: [] } });
    const slow = one({ layoutShift: { score: 0.06, total: 0.12, shifts: 2, worst: [] } });
    expect(fast.layoutShift.ok).toBe(false);
    expect(slow.layoutShift.ok).toBe(false);
    expect(slow.doneRule.layoutShift).toBe(false);
  });
});

describe('what makes a run untrustworthy', () => {
  it('breaks on a request the sample household had no answer for', () => {
    const result = one({ unanswered: ['GET /api/v1/media/renamed'] });
    expect(result.exitCode).toBe(EXIT.harnessBroke);
    expect(result.problems.join(' ')).toMatch(/no answer for GET \/api\/v1\/media\/renamed/);
  });

  it('breaks when a control that must fail did not, or did not run', () => {
    const base = { rows: [row()], sweeps: [sweep()], runnerFailed: false };
    const expected = { rows: 1, sweeps: 1, controls: ['socket-closed', 'bar-overflow'] };
    expect(summarise({ ...base, expected, controls: [control('socket-closed'), control('bar-overflow')] }).exitCode).toBe(EXIT.pass);
    const quiet = summarise({ ...base, expected, controls: [control('socket-closed', false), control('bar-overflow')] });
    expect(quiet.exitCode).toBe(EXIT.harnessBroke);
    expect(quiet.problems.join(' ')).toMatch(/socket-closed/);
    const missing = summarise({ ...base, expected, controls: [control('socket-closed')] });
    expect(missing.exitCode).toBe(EXIT.harnessBroke);
    expect(missing.problems.join(' ')).toMatch(/bar-overflow/);
  });

  it('says how late the latest screenshot was', () => {
    const result = one({ shots: [{ at: 150, takenAt: 160, file: 'a.png' }, { at: 500, takenAt: 910, file: 'b.png' }] });
    expect(result.latestShotMs).toBe(410);
  });
});

describe('renderMarkdown', () => {
  it('names the false lost-touch warning in the row verdict and the summary', () => {
    const rows = [row({ lostTouch: { seen: true, firstAt: 400, shownMs: 310, showing: false } })];
    const summary = summarise({ rows, sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    const text = renderMarkdown({ commit: 'abc1234', dirty: false, build: 'fresh', takenAt: '2026-01-01T00:00:00.000Z', rows, sweeps: [sweep()], summary });
    expect(text).toMatch(/False "lost touch" warning: FAIL \(1 of 1 loads\)/);
    expect(text).toMatch(/FAIL \(lost touch\) \|/);
  });

  it('prints how many backdrops each load left out', () => {
    const rows = [row({ art: { collections: [{ backdrops: 2 }, { backdrops: 1 }], failures: [] } })];
    const summary = summarise({ rows, sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false });
    const text = renderMarkdown({ commit: 'abc1234', dirty: false, build: 'fresh', takenAt: '2026-01-01T00:00:00.000Z', rows, sweeps: [sweep()], summary });
    expect(text).toMatch(/\| Collections \| Backdrops \| Art failures \|/);
    expect(text).toMatch(/\| 0\.020 \| 1 \| 2 \| 3 \| 0 \|  \| pass \|/);
  });

  it('says in the results when the build was not made for this commit', () => {
    const summary = one();
    const reused = renderMarkdown({ commit: 'abc1234', dirty: false, build: 'reused', takenAt: '2026-01-01T00:00:00.000Z', rows: [row()], sweeps: [sweep()], summary });
    expect(reused).toMatch(/frontend build was not made by this run and may not match the commit/);
    const fresh = renderMarkdown({ commit: 'abc1234', dirty: false, build: 'fresh', takenAt: '2026-01-01T00:00:00.000Z', rows: [row()], sweeps: [sweep()], summary });
    expect(fresh).not.toMatch(/may not match/);
  });

  it('carries the conditions with every measurement', () => {
    const results = { commit: 'abc1234', dirty: false, build: 'fresh', takenAt: '2026-01-01T00:00:00.000Z', rows: [row({ planned: { signedIn: false, firstUseCard: true, playing: false }, firstUseCard: true, lostTouch: { seen: true, firstAt: 400, shownMs: 310, showing: false } })], sweeps: [sweep()], summary: summarise({ rows: [row()], sweeps: [sweep()], expected: { rows: 1, sweeps: 1 }, runnerFailed: false }) };
    const text = renderMarkdown(results);
    expect(text).toMatch(/\| Commit \| Page \| Width \| Signed in \| First-use card \| Something playing \| Answer order \| Lost-touch warning \| Layout shift \|/);
    expect(text).toMatch(/\| abc1234 \| Devices \| 1440 \| no \| showing \| no \| planned \| shown 310 ms, connection never lost \| 0\.020 \|/);
  });

  it('leads with whether the harness ran, apart from what it measured', () => {
    const summary = summarise({ rows: [], sweeps: [], expected: { rows: 1, sweeps: 1 }, runnerFailed: true });
    const text = renderMarkdown({ commit: 'abc1234', dirty: true, build: 'fresh', takenAt: '2026-01-01T00:00:00.000Z', rows: [], sweeps: [], summary });
    expect(text).toMatch(/Harness: broke/);
    // Nothing was measured, so nothing may read as a pass.
    expect(text).not.toMatch(/: pass/);
    expect(text.match(/not judged/g)).toHaveLength(7);
    expect(text).toMatch(/abc1234 \(with uncommitted changes\)/);
  });
});
