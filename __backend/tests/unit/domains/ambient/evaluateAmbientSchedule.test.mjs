// __backend/tests/unit/domains/ambient/evaluateAmbientSchedule.test.mjs
import { evaluateAmbientSchedule } from "../../../../../__app_modules/household/screens/server/domain/ambient/evaluateAmbientSchedule.mjs";

const WIN = {
  key: 'am', name: 'am', days: [1], startMin: 420, endMin: 540,
  preset: 'impressionism', device: 'livingroom-tv',
};
const now = (minutes) => ({ dateStr: '2026-06-22', dow: 1, minutes, iso: '2026-06-22T00:00:00Z' });
const freshState = () => ({ owned: null, handled: {} });

describe('evaluateAmbientSchedule', () => {
  it('loads the preset at start when the device is idle', () => {
    const { actions, state } = evaluateAmbientSchedule({
      windows: [WIN], now: now(420), state: freshState(),
      idleByDevice: { 'livingroom-tv': true }, firstTick: false,
    });
    expect(actions).toEqual([{ type: 'load', key: 'am', device: 'livingroom-tv', display: 'art:impressionism', preset: 'impressionism' }]);
    expect(state.owned['livingroom-tv']).toMatchObject({ key: 'am', preset: 'impressionism', display: 'art:impressionism' });
    expect(state.handled['2026-06-22'].am.startHandled).toBe(true);
  });

  it('skips the window for the day when active at start (no ownership)', () => {
    const { actions, state } = evaluateAmbientSchedule({
      windows: [WIN], now: now(420), state: freshState(),
      idleByDevice: { 'livingroom-tv': false }, firstTick: false,
    });
    expect(actions).toEqual([{ type: 'skip', reason: 'active-content', key: 'am', device: 'livingroom-tv' }]);
    expect(state.owned).toEqual({});
    expect(state.handled['2026-06-22'].am.startHandled).toBe(true);
  });

  it('does not re-fire start once handled', () => {
    const state = { owned: { key: 'am', device: 'livingroom-tv', preset: 'impressionism' },
      handled: { '2026-06-22': { am: { startHandled: true, endHandled: false } } } };
    const { actions } = evaluateAmbientSchedule({
      windows: [WIN], now: now(480), state, idleByDevice: { 'livingroom-tv': true }, firstTick: false,
    });
    expect(actions).toEqual([]);
  });

  it('powers off at end when ambient owns the session and the device is idle', () => {
    const state = { owned: { key: 'am', device: 'livingroom-tv', preset: 'impressionism' },
      handled: { '2026-06-22': { am: { startHandled: true, endHandled: false } } } };
    const { actions, state: next } = evaluateAmbientSchedule({
      windows: [WIN], now: now(540), state, idleByDevice: { 'livingroom-tv': true }, firstTick: false,
      sceneByDevice: { 'livingroom-tv': { kind: 'art', ref: 'art:impressionism' } },
    });
    expect(actions).toEqual([{ type: 'powerOff', key: 'am', device: 'livingroom-tv' }]);
    expect(next.owned).toEqual({});
    expect(next.handled['2026-06-22'].am.endHandled).toBe(true);
  });

  it('releases (no power off) at end when the user took over', () => {
    const state = { owned: { key: 'am', device: 'livingroom-tv', preset: 'impressionism' },
      handled: { '2026-06-22': { am: { startHandled: true, endHandled: false } } } };
    const { actions, state: next } = evaluateAmbientSchedule({
      windows: [WIN], now: now(540), state, idleByDevice: { 'livingroom-tv': false }, firstTick: false,
      sceneByDevice: { 'livingroom-tv': { kind: 'art', ref: 'art:impressionism' } },
    });
    expect(actions).toEqual([{ type: 'release', key: 'am', device: 'livingroom-tv', reason: 'active-at-end' }]);
    expect(next.owned).toEqual({});
  });

  it('does nothing at end when ambient does not own the session', () => {
    const state = { owned: null, handled: { '2026-06-22': { am: { startHandled: true, endHandled: false } } } };
    const { actions } = evaluateAmbientSchedule({
      windows: [WIN], now: now(540), state, idleByDevice: { 'livingroom-tv': true }, firstTick: false,
    });
    expect(actions).toEqual([{ type: 'none', key: 'am', device: 'livingroom-tv' }]);
  });

  it('on first tick after boot, marks a passed start handled WITHOUT acting', () => {
    const { actions, state } = evaluateAmbientSchedule({
      windows: [WIN], now: now(450), state: freshState(),
      idleByDevice: { 'livingroom-tv': true }, firstTick: true,
    });
    expect(actions).toEqual([{ type: 'skip', reason: 'boot-catchup', key: 'am', device: 'livingroom-tv' }]);
    expect(state.owned).toEqual({});
    expect(state.handled['2026-06-22'].am.startHandled).toBe(true);
  });

  it('ignores windows not scheduled for today', () => {
    const { actions } = evaluateAmbientSchedule({
      windows: [WIN], now: { dateStr: '2026-06-23', dow: 2, minutes: 420, iso: '' },
      state: freshState(), idleByDevice: { 'livingroom-tv': true }, firstTick: false,
    });
    expect(actions).toEqual([]);
  });

  it('prunes handled state from previous days', () => {
    const state = { owned: null, handled: { '2026-06-21': { am: { startHandled: true, endHandled: true } } } };
    const { state: next } = evaluateAmbientSchedule({
      windows: [WIN], now: now(300), state, idleByDevice: { 'livingroom-tv': true }, firstTick: false,
    });
    expect(next.handled['2026-06-21']).toBeUndefined();
    expect(next.handled['2026-06-22']).toBeDefined();
  });
});

/**
 * AUD03 / L18.4: a window may power a screen off only when that screen still
 * shows the session this schedule started there. Two synthetic screens.
 */
describe('AUD03: window ownership is per screen and checked against the current session', () => {
  const A = { key: 'a', name: 'a', days: [1], startMin: 420, endMin: 540, preset: 'meadow', device: 'screen-one' };
  const B = { key: 'b', name: 'b', days: [1], startMin: 450, endMin: 600, preset: 'harbor', device: 'screen-two' };
  const art = (preset) => ({ kind: 'art', ref: `art:${preset}` });
  const idleBoth = { 'screen-one': true, 'screen-two': true };
  const run = (input) => evaluateAmbientSchedule({ firstTick: false, idleByDevice: idleBoth, sceneByDevice: {}, ...input });

  it('an idle non-boot tick that first sees a window after its end neither loads nor powers off', () => {
    const { actions, state } = run({ windows: [A], now: now(545), state: freshState() });
    expect(actions.map(a => a.type)).toEqual(['skip', 'none']);
    expect(actions[0]).toMatchObject({ reason: 'window-ended', key: 'a', device: 'screen-one' });
    expect(state.owned).toEqual({});
    expect(state.handled['2026-06-22'].a).toEqual({ startHandled: true, endHandled: true });
  });

  it('a start seen late but inside the window still loads', () => {
    const { actions, state } = run({ windows: [A], now: now(500), state: freshState() });
    expect(actions.map(a => a.type)).toEqual(['load']);
    expect(state.owned['screen-one']).toMatchObject({ key: 'a', display: 'art:meadow' });
  });

  it('overlapping windows on two screens are owned separately and end separately', () => {
    let state = freshState();
    ({ state } = run({ windows: [A, B], now: now(420), state }));
    ({ state } = run({ windows: [A, B], now: now(450), state, sceneByDevice: { 'screen-one': art('meadow') } }));
    expect(Object.keys(state.owned).sort()).toEqual(['screen-one', 'screen-two']);

    const scenes = { 'screen-one': art('meadow'), 'screen-two': art('harbor') };
    const endA = run({ windows: [A, B], now: now(540), state, sceneByDevice: scenes });
    expect(endA.actions).toEqual([{ type: 'powerOff', key: 'a', device: 'screen-one' }]);
    expect(Object.keys(endA.state.owned)).toEqual(['screen-two']);

    const endB = run({ windows: [A, B], now: now(600), state: endA.state, sceneByDevice: scenes });
    expect(endB.actions).toEqual([{ type: 'powerOff', key: 'b', device: 'screen-two' }]);
    expect(endB.state.owned).toEqual({});
  });

  it('stale presence at the end releases without a power-off', () => {
    const state = { owned: { 'screen-one': { key: 'a', preset: 'meadow', display: 'art:meadow' } },
      handled: { '2026-06-22': { a: { startHandled: true, endHandled: false } } } };
    const { actions, state: next } = run({ windows: [A], now: now(540), state, sceneByDevice: { 'screen-one': null } });
    expect(actions).toEqual([{ type: 'release', key: 'a', device: 'screen-one', reason: 'session-unverified' }]);
    expect(next.owned).toEqual({});
  });

  it('a replacement scene seen during the window ends ownership at once', () => {
    const state = { owned: { 'screen-one': { key: 'a', preset: 'meadow', display: 'art:meadow' } },
      handled: { '2026-06-22': { a: { startHandled: true, endHandled: false } } } };
    const mid = run({ windows: [A], now: now(480), state, sceneByDevice: { 'screen-one': art('harbor') } });
    expect(mid.actions).toEqual([{ type: 'release', key: 'a', device: 'screen-one', reason: 'session-replaced' }]);
    expect(mid.state.owned).toEqual({});

    // Even if the schedule's own scene is put back by hand, the end leaves the screen on.
    const end = run({ windows: [A], now: now(540), state: mid.state, sceneByDevice: { 'screen-one': art('meadow') } });
    expect(end.actions).toEqual([{ type: 'none', key: 'a', device: 'screen-one' }]);
  });

  it('a replacement scene first seen at the end releases without a power-off', () => {
    const state = { owned: { 'screen-one': { key: 'a', preset: 'meadow', display: 'art:meadow' } },
      handled: { '2026-06-22': { a: { startHandled: true, endHandled: false } } } };
    for (const scene of [art('harbor'), { kind: 'home' }, { kind: 'media', ref: 'art:meadow' }]) {
      const { actions } = run({ windows: [A], now: now(540), state, sceneByDevice: { 'screen-one': scene } });
      expect(actions.filter(a => a.type === 'release')).toHaveLength(1);
      expect(actions.some(a => a.type === 'powerOff')).toBe(false);
    }
  });

  it('missed ticks: start and end both pass unseen while owned by nothing, then nothing happens', () => {
    let state = freshState();
    ({ state } = run({ windows: [A], now: now(400), state }));
    const late = run({ windows: [A], now: now(700), state });
    expect(late.actions.some(a => a.type === 'load' || a.type === 'powerOff')).toBe(false);
  });

  it('reads the older single-record state as ownership of that one screen', () => {
    const state = { owned: { key: 'a', device: 'screen-one', preset: 'meadow' },
      handled: { '2026-06-22': { a: { startHandled: true, endHandled: false } } } };
    const { actions } = run({ windows: [A], now: now(540), state, sceneByDevice: { 'screen-one': art('meadow') } });
    expect(actions).toEqual([{ type: 'powerOff', key: 'a', device: 'screen-one' }]);
  });
});

