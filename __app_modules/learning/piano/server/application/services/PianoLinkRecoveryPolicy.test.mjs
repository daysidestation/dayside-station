// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  LINK_LADDER, initialLinkEpisode, decideLink, linkPublicState,
} from './PianoLinkRecoveryPolicy.mjs';

const TICK = 30_000;
const DEAD = { outVerified: false, pianoPower: 'on', bridgeUp: true, busy: false };
const BUSY = { ...DEAD, busy: true };
const OK = { outVerified: true, pianoPower: 'on', bridgeUp: true, busy: false };
const ALL = { adapterResetAvailable: true, powerCycleAvailable: true };

function run(obsList, { start = 1_000_000, ep = initialLinkEpisode(), options = ALL } = {}) {
  let t = start;
  const actions = [];
  for (const obs of obsList) {
    const r = decideLink(ep, obs, t, options);
    ep = r.episode;
    actions.push(r.action);
    t += TICK;
  }
  return { ep, actions, t };
}
const attempts = (actions) => actions.filter((a) => a.type === 'attempt').map((a) => a.step.action);

test('one dead tick is a blip; the second opens the episode with a link cycle', () => {
  const { actions, ep } = run([DEAD, DEAD]);
  assert.equal(actions[0].type, 'none');
  assert.equal(actions[1].type, 'attempt');
  assert.equal(actions[1].opened, true);
  assert.equal(actions[1].step.action, 'linkCycle');
  assert.equal(linkPublicState(ep), 'recovering');
});

test('climbs link cycle, adapter reset, instrument power, then gives up once', () => {
  const { actions, ep } = run(Array(30).fill(DEAD));
  assert.deepEqual(attempts(actions), ['linkCycle', 'adapterReset', 'instrumentPower']);
  const gaveUp = actions.filter((a) => a.type === 'gave-up');
  assert.equal(gaveUp.length, 1);
  assert.equal(gaveUp[0].notify, true);
  assert.equal(linkPublicState(ep), 'needs-help');
});

test('each rung waits its check window before the next', () => {
  const { actions } = run(Array(12).fill(DEAD));
  const at = actions.map((a, i) => (a.type === 'attempt' ? i : -1)).filter((i) => i >= 0);
  // opens at tick 1; link check 45 s -> tick 3; adapter check 90 s -> tick 6
  assert.deepEqual(at, [1, 3, 6]);
  assert.ok(LINK_LADDER[0].checkAfterMs <= 2 * TICK);
});

test('an echo after a rung recovers and reports the rung that did it', () => {
  const { actions, ep } = run([DEAD, DEAD, DEAD, DEAD, OK]);
  const rec = actions.find((a) => a.type === 'recovered');
  assert.equal(rec.rung, 2);
  assert.equal(rec.alerted, false);
  assert.equal(ep.phase, 'ok');
});

test('an adapter that cannot reset is skipped, not failed', () => {
  const { actions } = run(Array(12).fill(DEAD), { options: { powerCycleAvailable: true } });
  assert.deepEqual(attempts(actions), ['linkCycle', 'instrumentPower']);
  const skipped = actions.flatMap((a) => a.skipped ?? []);
  assert.deepEqual(skipped.map((s) => s.reason), ['adapter-cannot-reset']);
});

test('with neither adapter reset nor plug, the ladder is the link cycle and then help', () => {
  const { actions } = run(Array(6).fill(DEAD), { options: {} });
  assert.deepEqual(attempts(actions), ['linkCycle']);
  assert.ok(actions.some((a) => a.type === 'gave-up'));
});

test('disruptive rungs wait while someone plays, and run once the piano is idle', () => {
  const obs = [DEAD, DEAD, BUSY, BUSY, BUSY, BUSY, DEAD, DEAD];
  const { actions } = run(obs);
  assert.deepEqual(actions.slice(2, 6).map((a) => a.type), ['none', 'deferred', 'deferred', 'deferred']);
  assert.equal(actions[6].type, 'attempt');
  assert.equal(actions[6].step.action, 'adapterReset');
});

test('by default a disruptive rung never runs under someone playing', () => {
  const { actions } = run(Array(200).fill(BUSY));
  assert.deepEqual(attempts(actions), ['linkCycle']);
  assert.equal(actions.filter((a) => a.type === 'gave-up').length, 0);
});

test('a configured busy cap lets a disruptive rung run anyway', () => {
  const { actions } = run(Array(70).fill(BUSY), { options: { ...ALL, maxBusyWaitMs: 10 * 60_000 } });
  assert.deepEqual(attempts(actions), ['linkCycle', 'adapterReset', 'instrumentPower']);
});

test('the instrument switched off ends the episode quietly', () => {
  const { actions, ep } = run([DEAD, DEAD, { ...DEAD, pianoPower: 'off' }]);
  assert.equal(actions[2].type, 'ended');
  assert.equal(ep.phase, 'ok');
  assert.equal(ep.rung, 0);
});

test('our own power cycle reading as off does not end the episode', () => {
  let ep = { ...initialLinkEpisode(), phase: 'recovering', rung: 4, lastAction: 'instrumentPower', checkAt: 2_000_000 };
  const r = decideLink(ep, { ...DEAD, pianoPower: 'off' }, 1_950_000, ALL);
  assert.equal(r.action.type, 'none');
  ep = r.episode;
  const after = decideLink(ep, { ...DEAD, pianoPower: 'off' }, 2_000_001, ALL);
  assert.equal(after.action.type, 'gave-up');
  assert.equal(after.action.reason, 'instrument-stayed-off');
});

test('an unknown verdict or a down bridge is no reading', () => {
  const { actions } = run([{ ...DEAD, outVerified: null }, { ...DEAD, bridgeUp: false }, DEAD]);
  assert.deepEqual(actions.map((a) => a.type), ['none', 'none', 'none']);
});

test('resets and power cycles are capped per hour across episodes', () => {
  // two full episodes back to back: the second may not reset the adapter again past the cap
  const opts = { ...ALL, maxAdapterResetsPerHour: 1, maxPowerCyclesPerHour: 1, giveUpBackoffMs: 0 };
  const { actions } = run(Array(30).fill(DEAD), { options: opts });
  const resets = attempts(actions).filter((a) => a === 'adapterReset').length;
  const cycles = attempts(actions).filter((a) => a === 'instrumentPower').length;
  assert.equal(resets, 1);
  assert.equal(cycles, 1);
  const reasons = actions.flatMap((a) => a.skipped ?? []).map((s) => s.reason);
  assert.ok(reasons.includes('adapter-reset-cap'));
  assert.ok(reasons.includes('power-cycle-cap'));
});

test('after giving up it tries again once the backoff passes', () => {
  const { actions } = run(Array(140).fill(DEAD), { options: { ...ALL, maxAdapterResetsPerHour: 9, maxPowerCyclesPerHour: 9 } });
  assert.ok(attempts(actions).filter((a) => a === 'linkCycle').length >= 2);
  assert.equal(actions.filter((a) => a.type === 'gave-up' && a.notify).length, 1);
});

const SILENT = { ...DEAD, silent: true };

test('a silent piano skips the link cycle and the adapter reset and powers the instrument at once', () => {
  const { actions } = run([SILENT, SILENT]);
  assert.equal(actions[1].type, 'attempt');
  assert.equal(actions[1].step.action, 'instrumentPower');
  assert.equal(actions[1].reason, 'piano-silent');
  assert.deepEqual(actions[1].skipped.map((s) => [s.action, s.reason]), [['linkCycle', 'piano-silent'], ['adapterReset', 'piano-silent']]);
});

test('a silent piano never gets an adapter reset, even after the power cycle fails', () => {
  const { actions } = run(Array(30).fill(SILENT));
  assert.deepEqual(attempts(actions), ['instrumentPower']);
  assert.ok(actions.some((a) => a.type === 'gave-up'));
});

test('a silent piano without a plug gives up rather than cycling Bluetooth', () => {
  const { actions } = run([SILENT, SILENT], { options: { adapterResetAvailable: true, powerCycleAvailable: false } });
  assert.deepEqual(attempts(actions), []);
  assert.equal(actions[1].type, 'gave-up');
});

test('a silent piano still waits for an idle instrument before the power cycle', () => {
  const { actions } = run([{ ...SILENT, busy: true }, { ...SILENT, busy: true }]);
  assert.equal(actions[1].type, 'deferred');
  assert.equal(actions[1].step.action, 'instrumentPower');
});

test('without the silent verdict the ladder starts at the link cycle with no reason', () => {
  const { actions } = run([DEAD, DEAD]);
  assert.equal(actions[1].step.action, 'linkCycle');
  assert.equal(actions[1].reason, undefined);
});

// A hung adapter (2026-12-31): it answers ping, not its API and not Bluetooth.
const HUNG = { ...DEAD, adapterDown: true };

test('a hung adapter gets one link cycle, then a person, and the piano is never switched off', () => {
  const { actions, ep } = run(Array(200).fill(HUNG));
  assert.deepEqual(attempts(actions), ['linkCycle'], 'one link cycle in 100 minutes: cycling the radio drops the speaker');
  const gaveUp = actions.filter((a) => a.type === 'gave-up');
  assert.equal(gaveUp[0].reason, 'adapter-unreachable');
  assert.equal(gaveUp.filter((a) => a.notify).length, 1);
  assert.equal(linkPublicState(ep), 'needs-help');
});

test('an adapter that is only restarting is given its grace before anyone is told', () => {
  const { actions } = run([HUNG, HUNG, HUNG, HUNG, HUNG, OK]);
  assert.ok(actions.some((a) => a.type === 'waiting'));
  assert.equal(actions.filter((a) => a.type === 'gave-up').length, 0);
  assert.equal(actions.at(-1).type, 'recovered');
});

test('a hung adapter with its own plug is power-cycled after the grace, capped per hour', () => {
  const opts = { ...ALL, adapterPowerAvailable: true };
  const { actions } = run(Array(12).fill(HUNG), { options: opts });
  assert.deepEqual(attempts(actions), ['linkCycle', 'adapterPower']);
  const at = actions.findIndex((a) => a.step?.action === 'adapterPower');
  assert.ok((at - 1) * TICK >= 3 * 60_000, 'not before the grace is over');
  const long = run(Array(118).fill(HUNG), { options: { ...opts, giveUpBackoffMs: 0 } });
  assert.equal(attempts(long.actions).filter((a) => a === 'adapterPower').length, 2);
});

test('a piano left silent by the adapter power cycle goes on to its own power', () => {
  const ep = { ...initialLinkEpisode(), phase: 'recovering', rung: 3, droppedAt: 1, checkAt: 0, lastAction: 'adapterPower' };
  const r = decideLink(ep, { ...SILENT, adapterDown: false }, 1_000_000, ALL);
  assert.equal(r.action.step.action, 'instrumentPower');
});

test('an adapter that answers again restarts the ladder at once; an unread one does not', () => {
  const { ep, t } = run(Array(12).fill(HUNG));
  assert.equal(ep.phase, 'needs-help');
  assert.equal(decideLink(ep, { ...DEAD, adapterDown: null }, t, ALL).action.type, 'none');
  assert.equal(decideLink(ep, { ...DEAD, adapterDown: false }, t, ALL).action.step.action, 'linkCycle');
});

test('an adapter that answers never has its power cut', () => {
  const { actions } = run(Array(30).fill({ ...DEAD, adapterDown: false }), { options: { ...ALL, adapterPowerAvailable: true } });
  assert.deepEqual(attempts(actions), ['linkCycle', 'adapterReset', 'instrumentPower']);
});

// Android's MIDI service hung (2027-01-01): the tablet accepts reconnects and never runs them.
const FROZEN = { ...DEAD, adapterDown: false, tabletStuck: true };

test('a frozen tablet: no rung runs, it is given time to restart itself, then a person is told once', () => {
  const { actions } = run(Array(100).fill(FROZEN));
  assert.deepEqual(attempts(actions), []);
  const at = actions.findIndex((a) => a.type === 'gave-up');
  assert.equal(actions[at].reason, 'tablet-stuck');
  assert.ok((at - 1) * TICK >= 10 * 60_000);
  assert.equal(actions.filter((a) => a.notify).length, 1);
});

test('a tablet found frozen after the box came back is a second thing to tell a person', () => {
  const { actions } = run([...Array(40).fill(HUNG), ...Array(60).fill(FROZEN)]);
  assert.deepEqual(actions.filter((a) => a.notify).map((a) => a.reason), ['adapter-unreachable', 'tablet-stuck']);
});
