// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEVICE_SCREENS_TOPIC } from '@shared-contracts/media/topics.mjs';
import { ScreenPairService } from '../../../../__backend/src/3_applications/devices/services/ScreenPairService.mjs';
import { ScreenGrantService } from '../../../../__backend/src/3_applications/devices/services/ScreenGrantService.mjs';
import { PairedPractice } from '../../../../__app_modules/learning/piano/server/application/PairedPractice.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import { createCoachPlan } from '../../../../shared/music/learnCoach.mjs';
import musicXml from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Exercises/__fixtures__/fourBars.musicxml?raw';
import { wsService } from '../../services/WebSocketService.js';
import { getWidgetRegistry } from '../../../../__capabilities/screen-host/browser/public.mjs';
import { ScreenRenderer } from './ScreenRenderer.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), configs: {}, log: vi.fn(), audio: new Set() }));
vi.mock('./useScreenConfig.js', () => ({ useScreenConfig: id => ({ data: h.configs[id], status: 'ready' }) }));
vi.mock('../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: h.api }));
vi.mock('../../lib/logging/Logger.js', async original => {
  const actual = await original();
  const logger = { ...actual.default(), info: h.log, child: () => logger, debug: vi.fn(), warn: h.log, error: h.log, sampled: vi.fn() };
  return { ...actual, default: () => logger, getLogger: () => logger };
});
vi.mock('../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/clickScheduler.js', () => ({
  createClickScheduler: () => {
    const scheduler = { start: () => h.audio.add(scheduler), stop: () => h.audio.delete(scheduler), setBpm() {} };
    return scheduler;
  },
}));

// Feed the saved task to the real coach. ScorePlayer separately tests score
// revision and passage matching. happy-dom cannot engrave the SVG.
vi.mock('../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/SheetMusic.jsx', async () => {
  const { default: LearnCoach } = await import('../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnCoach.jsx');
  const { useKeyboardOnly } = await import('../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/office/KeyboardOnlyContext.js');
  return { NotationScore({ contentId }) {
    const { resume, onExit } = useKeyboardOnly();
    const plan = plans[contentId];
    return <LearnCoach score={{ id: contentId, musicXml }} plan={plan} segment={plan.segments[0]} resumedDrill={resume} onBack={onExit} />;
  } };
});
vi.mock('../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx', () => ({
  MusicXmlRenderer({ onLayout, onReady, children }) {
    React.useEffect(() => {
      const steps = [60, 62, 64, 65, 67, 69, 71, 72].map((midi, i) => ({
        onsetQuarter: i * 2, measure: Math.floor(i / 2),
        notes: [{ midi, staff: 0, durationQuarters: 2, el: document.createElement('span') }],
      }));
      onLayout?.({ width: 800, height: 300, flow: 'wrapped', scale: 1, transpose: 0,
        tempoEntries: [], measures: [0, 1, 2, 3], events: [], notes: [], steps });
      onReady?.();
    }, [onLayout, onReady]);
    return <div className="musicxml-renderer"><div className="musicxml-renderer__svg" />{children}</div>;
  },
}));

const plans = Object.fromEntries(['one', 'two'].map(scoreId => [scoreId, createCoachPlan({
  scoreId, fingerprint: 'fp', tempoMap: [{ bpm: 80 }], segments: [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh'] }],
})]));
const studyDay = '2026-12-27';
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const run = () => document.querySelector('.piano-exercise-run');
let pendingResult, notice, power, connected, pair, grants, practice, state, router, delay, pages;
const log = { info: h.log, warn: h.log };
const devices = new Map();
function boot() {
  grants = new ScreenGrantService({ householdId: 'home', answer: id => pair.answer(id), logger: log,
    clock: { elapsed: () => Date.now(), epoch: () => Date.now() } });
  pair = new ScreenPairService({ grants, logger: log, pairs: () => [{ tv: 'tv', monitor: 'desk', display: 'tv' }],
    readPower: async () => ({ tv: power }), readReport: () => ({ online: true, report: { displays: [{ id: 'tv', connected }] } }),
    activitiesOf: id => state?.checkpoint && pages[id]?.container.querySelector('.piano-visualizer')
      ? [{ id: 'app', schema: 'app.running', payload: { appId: 'piano', mode: 'office-learn' } }] : [],
    sessions: { getSnapshot: () => null }, scheduler: {}, clock: Date,
    onLead: (id, data) => wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC(id), data }) });
  practice = new PairedPractice({ current: a => grants.current(a), contactFor: id => grants.contactFor(id),
    studyDay: () => studyDay, isLearner: id => id === 'kid',
    // Hold the coach write after acceptance. Recovery replays it without
    // an accept callback. pairedResult tests the actual award store.
    coach: { record: async (_, __, body, { accept }) => {
      accept?.({ recommended: body.event.task, baseBpm: 80 }, Date.now(), true);
      await pendingResult;
    } },
    store: { signature: JSON.stringify, load: () => structuredClone(state), save: (_, value) => { state = structuredClone(value); } } });
  router = createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: () => 'id', logger: log,
    pairedPractice: practice, pianoStation: req => ({ householdId: 'home', id: devices.get(req.get('X-Piano-Generation')) }) });
}

// In-process transport, with the station of each claimed generation standing in for its cookie.
async function api(url, body, method = 'GET', options) {
  const id = url.match(/device\/(\w+)\/(?:screens|piano)/)?.[1];
  if (id) {
    if (!body) return pair.view(id);
    grants.observe(id);
    if (body.op === 'release') return grants.release({ householdId: 'home', deviceId: id, ...body });
    if (body.op === 'observe') return {};
    const grant = grants.claim(id, body.instanceId, body.generation);
    if (!grant) throw Object.assign(new Error('Conflict'), { status: 409 });
    devices.set(grant.generation, id);
    const { epoch, revision } = pair.answer(id);
    return { epoch, revision, ...grant };
  }
  if (url.includes('paired-practice')) {
    if (method === 'PUT' && delay) { const wait = delay; delay = null; await wait; }
    return new Promise((resolve, reject) => {
      const req = { url: url.slice(url.indexOf('/paired-practice')), method, body, householdId: 'home', get: key => options.headers[key] };
      router.handle(req, { set() {}, status(code) { this.code = code; return this; },
        json(value) { if (this.code) reject(Object.assign(new Error(value.error), { status: this.code })); else resolve(value); },
        sendStatus() { resolve(null); } }, reject);
    });
  }
  if (url.endsWith('/users')) return [{ id: 'kid', name: 'Kid' }];
  if (url.endsWith('/display-config')) return { parsed: {}, visualizer: { keyboard: { startNote: 28, endNote: 103 } } };
  if (url.includes('/activity/desk')) return { pieces: [{ scoreId: 'one', title: 'One' }, { scoreId: 'two', title: 'Two' }] };
  return {};
}
function note(note, velocity = 80) {
  const message = { topic: 'midi', type: 'note', data: { event: velocity ? 'note_on' : 'note_off', note, velocity } };
  practice.observeInput(message);
  act(() => wsService._dispatch(message));
}
function mount(id, onRender) {
  h.configs[id] = { screen: id, websocket: { guardrails: { device: id } }, layout: { direction: 'row', children: [] },
    subscriptions: {
      notice: { on: { event: 'show' }, response: { overlay: 'test-notice' }, dismiss: { event: 'hide' } },
      midi: { on: { event: 'session_start' }, response: { overlay: 'piano', mode: 'pip' } } } };
  const host = <ScreenRenderer screenId={id} />;
  pages[id] = render(<MemoryRouter>
    {onRender ? <React.Profiler id={id} onRender={onRender}>{host}</React.Profiler> : host}
  </MemoryRouter>);
}
async function setup(initial = 'off', { empty = false, onRender } = {}) {
  power = initial;
  connected = true;
  boot();
  await pair.tick();
  await tick(24000);
  const task = plans.one.tasks.find(t => t.skill === 'mastery');
  state = { sequence: 1, lastContact: Date.now(), checkpoint: { sequence: 1, sessionId: grants.sessionFor('tv'),
    studyDay, learnerId: 'kid', selection: { shelf: 'mine', page: 0, piece: 'one' },
    drill: { scoreId: 'one', task, retry: { count: 1 } } } };
  if (empty) state = { sequence: 0, checkpoint: null };
  note(60, 0);
  mount('desk', onRender);
  mount('tv', onRender);
  if (notice) act(() => wsService._dispatch({ topic: 'notice', data: { event: 'show' } }));
  await tick(0);
  await act(async () => { await vi.dynamicImportSettled(); });
  await tick(100);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  const subscribe = wsService.onStatusChange.bind(wsService);
  vi.spyOn(wsService, 'onStatusChange').mockImplementation(listener => {
    const off = subscribe(listener);
    listener({ connected: true });
    return off;
  });
  pendingResult = null;
  devices.clear();
  pages = {};
  notice = false;
  delay = null;
  h.api.mockReset().mockImplementation(api);
  h.log.mockClear();
});
afterEach(async () => { cleanup(); await tick(0); vi.restoreAllMocks(); vi.useRealTimers(); });
const events = name => h.log.mock.calls.filter(([event]) => event === name).map(([, detail]) => detail);
const poll = async () => { await act(async () => { await pair.tick(); }); };
async function start() {
  await tick(500);
  expect(run()?.dataset.phase).toBe('ready');
  tap(55);
  expect(run()?.dataset.phase).toBe('countdown');
  expect(h.audio.size).toBe(1);
}
async function handoff(to) {
  power = to === 'off' ? 'off' : 'on';
  connected = to !== 'no-picture';
  await poll();
  const before = pair.answer('tv').lead;
  await tick(3999);
  await poll();
  expect(pair.answer('tv').lead).toBe(before);
  await tick(1);
  await poll();
  expect(pair.answer('tv').lead).toBe(!before);
  await tick(2000);
}
async function menu() {
  note(28);
  note(103);
  await tick(2000);
  note(28, 0);
  note(103, 0);
  expect(document.querySelectorAll('.office-menu')).toHaveLength(1);
}
it('rapidToggle', async () => {
  // Count both hosts on every React commit, including intermediate reconnect states.
  let maximum = 0;
  const track = () => { maximum = Math.max(maximum, document.querySelectorAll('.piano-visualizer').length); };
  await setup('off', { onRender: track });
  await start();
  const original = run();
  for (power of ['on', 'off', 'on', 'off']) {
    await poll();
    await tick(500);
    expect(run() === original).toBe(true);
  }
  expect(events('piano.teardown')).toHaveLength(0);
  for (const value of [true, false, true]) {
    act(() => { for (const listener of wsService.statusListeners) listener({ connected: value }); });
  }
  await tick(2000);
  expect(run()?.dataset.phase).toBe('ready');
  expect(events('piano.teardown')).toHaveLength(1);
  expect(document.querySelectorAll('.piano-learn-coach')).toHaveLength(1);
  await start();
  expect(maximum).toBe(1);
});

it('monitorToTv', async () => {
  await setup();
  await start();
  const first = run().dataset.attempt;
  await handoff('on');
  expect(run()?.dataset.attempt).not.toBe(first);
  expect(h.audio.size).toBe(0);
  await start();
  await menu();
  expect(events('office-sheet-music.menu-opened')).toHaveLength(1);
  expect(document.querySelectorAll('.piano-learn-coach')).toHaveLength(1);
  expect(events('piano.learn.coach.take')).toEqual([]);
  const [old, next] = events('screen-grant.issued');
  expect(events('screen-grant.owner').filter(e => e.before === 'desk')).toEqual([
    expect.objectContaining({ owner: 'tv', generation: old.generation, sessionId: old.sessionId }),
  ]);
  expect(events('piano.teardown')).toEqual([{ deviceId: 'desk', generation: old.generation, sessionId: old.sessionId }]);
  expect(events('piano.resume.loaded').at(-1)).toMatchObject({ generation: next.generation, sessionId: old.sessionId });
  // Go back to Pieces with D4 and pick the second song with a second D4.
  tap(62);
  await tick(100);
  tap(62);
  await tick(100);
  expect(state.checkpoint.drill?.scoreId).toBe('two');
  await handoff('no-picture');
  expect(state.checkpoint.drill?.scoreId).toBe('two');
  expect(events('piano.learn.coach.step').at(-1).scoreId).toBe('two');
  expect(h.api.mock.calls.filter(([path]) => /attempts|paired-practice\/result/.test(path))).toHaveLength(0);
});

it('tvToMonitor', async () => {
  await setup('on');
  await start();
  const savedDrill = state.checkpoint.drill;
  await tick(6050);
  note(60);
  expect(run()?.dataset.phase).toBe('running');
  await handoff('off');
  expect(state.checkpoint.drill).toEqual(savedDrill);
  expect(events('piano.learn.coach.take')).toEqual([]);
  expect(run()).toBeNull();
  note(60, 0);
  await tick(250);
  expect(run()?.dataset.phase).toBe('ready');
  await start();
});

it('resumes after an unrelated overlay leaves', async () => {
  notice = true;
  getWidgetRegistry().register('test-notice', () => <div className="test-notice" />, { requires: [], optional: [] });
  await setup();
  expect(document.querySelector('.test-notice')).toBeTruthy();
  expect(run()).toBeNull();
  act(() => wsService._dispatch({ topic: 'notice', data: { event: 'hide' } }));
  await tick(100);
  expect(run()?.dataset.phase).toBe('ready');
});
function tap(key) { note(key); note(key, 0); }
it('companionReload', async () => {
  await setup('on');
  await start();
  const original = run();
  pages.desk.unmount();
  mount('desk');
  await tick(100);
  act(() => wsService._dispatch({ topic: 'midi', data: { event: 'session_start' } }));
  await tick(100);
  expect(run() === original).toBe(true);
  expect(document.querySelectorAll('.piano-visualizer')).toHaveLength(1);
  expect(events('piano.exercise-runtime-installed')).toHaveLength(1);
  expect(h.audio.size).toBe(1);
});

it('keeps the monitor passive when the TV page disappears with picture', async () => {
  await setup('on');
  pages.tv.unmount();
  await tick(8000);
  await poll();
  act(() => wsService._dispatch({ topic: 'midi', data: { event: 'session_start' } }));
  expect(document.querySelector('.piano-visualizer')).toBeNull();
  mount('tv');
  await tick(100);
  expect(run()?.dataset.phase).toBe('ready');
  expect(events('screen-grant.issued').map(e => e.deviceId)).toEqual(['tv', 'tv']);
});

it('requires a learner key after both pages lose contact', async () => {
  await setup();
  pages.tv.unmount();
  pages.desk.unmount();
  await tick(8000);
  mount('desk');
  await tick(500);
  expect(events('piano.resume.loaded').at(-1).confirm).toBe(true);
  expect(run()).toBeNull();
  tap(60);
  await tick(500);
  expect(run()?.dataset.phase).toBe('ready');
});

it('rejects a delayed picker save after the generation changes', async () => {
  await setup();
  await menu();
  let finish;
  delay = new Promise(resolve => { finish = resolve; });
  tap(62);
  await tick(0);
  expect(delay).toBeNull();
  await handoff('on');
  const saved = structuredClone(state);
  await act(async () => { finish(); });
  expect(state).toEqual(saved);
  const [old] = events('screen-grant.issued');
  expect(events('piano.paired-practice.rejected')).toEqual([
    expect.objectContaining({ generation: old.generation, sessionId: old.sessionId, reason: 'Practice grant expired' }),
  ]);
});

it('waits for a new epoch to clear the startup barrier', async () => {
  await setup();
  const old = pair.view('desk');
  boot();
  await poll();
  await tick(23999);
  expect(run()).toBeNull();
  act(() => wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC('desk'), data: old }));
  await tick(1);
  expect(events('screen-grant.issued')).toHaveLength(2);
  expect(events('piano.resume.loaded').at(-1).confirm).toBe(false);
  // Both pages kept observing. Only the server lost its recorder history.
  tap(60);
  await tick(250);
  expect(run()?.dataset.phase).toBe('ready');
});

it('opens the configured MIDI subscription only on the primary', async () => {
  await setup('off', { empty: true });
  expect(document.querySelector('.piano-visualizer')).toBeNull();
  act(() => wsService._dispatch({ topic: 'midi', data: { event: 'session_start' } }));
  await tick(100);
  expect(document.querySelectorAll('.piano-visualizer')).toHaveLength(1);
  expect(events('subscription.show-pip')).toHaveLength(1);
  power = 'on';
  await poll();
  expect(pair.answer('tv').lead).toBe(true);
  await tick(2000);
  expect(pages.desk.container.querySelector('.piano-visualizer')).toBeNull();
  expect(pages.tv.container.querySelectorAll('.piano-visualizer')).toHaveLength(1);
  expect(events('subscription.show-pip')).toHaveLength(2);
});

it('keeps the piano through a station that answers nothing for sixteen seconds', async () => {
  await setup();
  await start();
  const original = run();
  let answer;
  const frozen = new Promise(resolve => { answer = resolve; });
  h.api.mockImplementation(async (...args) => { await frozen; return api(...args); });
  await tick(16000);
  expect(run() === original).toBe(true);
  await act(async () => { answer(); });
  h.api.mockImplementation(api);
  await tick(10000);
  expect(run() === original).toBe(true);
  expect(events('piano.teardown')).toEqual([]);
  expect(events('screen-grant.issued')).toHaveLength(1);
});

it('hands the piano to the reloaded page at once', async () => {
  await setup();
  const release = vi.spyOn(grants, 'release');
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  await tick(0);
  const [{ generation }] = events('screen-grant.issued');
  expect(release).toHaveBeenCalledWith(expect.objectContaining({ generation }));
  const sent = h.api.mock.calls.find(([, body]) => body?.op === 'release');
  expect(sent[3]).toEqual({ keepalive: true });
});

it('waits for lease expiry when the old page cannot acknowledge teardown', async () => {
  await setup();
  vi.spyOn(grants, 'release').mockImplementation(() => {});
  await handoff('on');
  expect(run()).toBeNull();
  expect(events('screen-grant.issued')).toHaveLength(1);
  await tick(22000);
  expect(events('screen-grant.issued').map(e => e.deviceId)).toEqual(['desk', 'tv']);
  expect(run()?.dataset.phase).toBe('ready');
});

it('recovers one accepted result when the TV takes over before the response', async () => {
  await setup();
  let finish;
  pendingResult = new Promise(resolve => { finish = resolve; });
  await start();
  const attempt = run().dataset.attempt;
  await tick(6020);
  for (const pitch of [60, 62, 64, 65, 67, 69, 71, 72]) {
    tap(pitch);
    await tick(1500);
  }
  await tick(2000);
  expect(events('piano.paired-practice.rejected')).toEqual([]);
  expect(state.pending?.attemptId).toBe(attempt);
  await handoff('on');
  await act(async () => { finish(); });
  await tick(100);
  expect(state.completed?.attemptId).toBe(attempt);
  expect(h.api.mock.calls.filter(([path]) => path.endsWith('/result'))).toHaveLength(1);
  expect(run()?.dataset.phase).toBe('ready');
});

it('suspends a take through a MIDI outage even while HTTP stays healthy', async () => {
  await setup();
  await start();
  await tick(6020);
  tap(60);
  expect(run()?.dataset.phase).toBe('running');
  const first = run().dataset.attempt;
  const saved = state.checkpoint.drill;
  const status = value => act(() => { for (const listener of wsService.statusListeners) listener({ connected: value }); });
  status(true);
  status(false);
  expect(run()).toBeNull();
  expect(h.audio.size).toBe(0);
  await tick(20000);
  expect(state.checkpoint.drill).toEqual(saved);
  expect(events('piano.learn.coach.take')).toEqual([]);
  expect(h.api.mock.calls.filter(([path]) => path.endsWith('/result'))).toHaveLength(0);
  expect(run()).toBeNull();
  expect(h.audio.size).toBe(0);
  let resolve;
  const blocked = new Promise(done => { resolve = done; });
  h.api.mockImplementation(async (path, ...args) => {
    if (path.endsWith('/screens') && !args[0]) await blocked;
    return api(path, ...args);
  });
  status(true);
  act(() => wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC('desk'), data: pair.view('desk') }));
  await tick(1000);
  expect(run()).toBeNull();
  resolve();
  await tick(2000);
  expect(run()?.dataset.phase).toBe('ready');
  expect(run().dataset.attempt).not.toBe(first);
});
