import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { DeviceReportService } from './DeviceReportService.mjs';
import { DeviceCommandService } from './DeviceCommandService.mjs';

const report = extra => ({ protocol: 'device-report.v1', build: { id: 'b1' }, nextReportWithin: 60,
  commands: ['reload', 'restart', 'sound', 'logs', 'format-disk'], ...extra });
let reports, lastUse, playing, remote, service;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  reports = new DeviceReportService({ scheduler: new NodeApplicationScheduler() });
  lastUse = vi.fn(async () => null);
  playing = null;
  remote = { performAction: vi.fn(async () => ({ result: 'ok' })), getScreenshot: async () => ({ buffer: Buffer.from('png'), contentType: 'image/png' }) };
  service = new DeviceCommandService({ reports, remote, isRemote: id => id === 'tablet', nowPlaying: () => playing, lastUse });
});
afterEach(() => vi.useRealTimers());
const heard = extra => reports.receive('den-tv', { report: report(extra) });
const run = (action, extra) => service.run({ deviceId: 'den-tv', action, ...extra });

it('gives a waiting screen its command at once and answers with what it did', async () => {
  heard();
  const call = reports.collect('den-tv', 25);
  const asked = run('reload');
  const [command, ...more] = await call;
  expect([command.action, more]).toEqual(['reload', []]);
  reports.receive('den-tv', { report: report(), results: [{ id: command.id, ok: true, result: { healthy: true } }] });
  expect(await asked).toEqual({ state: 'done', result: { healthy: true } });
  const failing = run('sound');
  const [next] = await reports.collect('den-tv', 25);
  reports.receive('den-tv', { report: report(), results: [{ id: next.id, ok: false, error: 'no window' }] });
  expect(await failing).toEqual({ state: 'failed', error: 'no window' });
});

it('never gives a command twice, nor one that waited too long', async () => {
  heard();
  const late = run('sound');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await late).toEqual({ state: 'no_answer', fetched: false });
  expect(await reports.collect('den-tv', 0)).toEqual([]);
  const lost = run('sound');
  await vi.advanceTimersByTimeAsync(0);
  expect(await reports.collect('den-tv', 0)).toHaveLength(1);
  expect(await reports.collect('den-tv', 0)).toEqual([]);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await lost).toEqual({ state: 'no_answer', fetched: true });
});

it('leaves a command for the next call when the waiting one is gone', async () => {
  heard();
  let stop;
  const gone = reports.collect('den-tv', 25, end => { stop = end; });
  stop();
  expect(await gone).toEqual([]);
  const replaced = reports.collect('den-tv', 25), current = reports.collect('den-tv', 25);
  expect(await replaced).toEqual([]);
  void run('sound');
  expect(await current).toHaveLength(1);
  const idle = reports.collect('den-tv', 25);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(await idle).toEqual([]);
});

it.each([
  ['sound', () => heard({ use: { sounding: true } }), /making sound/],
  ['a touch', () => heard({ use: { lastInputAt: new Date(Date.now() - 60_000).toISOString() } }), /touched/],
  ['playback', () => { heard(); playing = { state: 'playing', title: 'A film' }; }, /A film/],
  ['an open magazine nobody has touched for a while', () => { heard({ use: { lastInputAt: new Date(Date.now() - 3_600_000).toISOString() } }); playing = { state: 'showing', title: 'A magazine' }; }, /A magazine is open/],
  ['notes at the piano', () => { heard(); lastUse.mockResolvedValue('piano'); }, /piano/],
  ['an unreadable log', () => { heard(); lastUse.mockRejectedValue(new Error('down')); }, /cannot tell/],
])('does not reload or restart over %s unless told to', async (_name, arrange, reason) => {
  arrange();
  for (const action of ['reload', 'restart']) {
    expect(await run(action)).toEqual({ state: 'in_use', reason: expect.stringMatching(reason) });
  }
  expect(await reports.collect('den-tv', 0)).toEqual([]);
  void run('reload', { interrupt: true });
  void run('logs', { params: { lines: 9999, file: '/etc/passwd' } });
  await vi.advanceTimersByTimeAsync(0);
  expect((await reports.collect('den-tv', 0)).map(({ action, params }) => [action, params])).toEqual([['reload', {}], ['logs', { lines: 500 }]]);
});

it('offers only what the screen says it takes and the station knows', async () => {
  heard();
  expect(service.commands('den-tv')).toEqual(['reload', 'restart', 'sound', 'logs']);
  for (const action of ['screenshot', 'format-disk', 'constructor']) expect((await run(action)).state).toBe('unsupported');
  expect(service.commands('stranger')).toEqual([]);
  await vi.advanceTimersByTimeAsync(91_000);
  expect(await run('sound')).toEqual({ state: 'offline', lastSeenAt: new Date(1_800_000_000_000).toISOString() });
});

it('works a screen the station calls itself, by its own names', async () => {
  const on = action => service.run({ deviceId: 'tablet', action, by: 'account:1' });
  expect(await on('reload')).toEqual({ state: 'done', result: 'ok' });
  expect(remote.performAction).toHaveBeenCalledWith('tablet', 'refresh', {}, 'account:1');
  expect(await on('screenshot')).toEqual({ state: 'done', result: { type: 'image/png', data: Buffer.from('png').toString('base64') } });
  expect((await on('logs')).state).toBe('unsupported');
  remote.performAction.mockRejectedValue(new Error('no answer'));
  expect(await on('restart')).toEqual({ state: 'failed', error: 'no answer' });
});

it('lends a person\'s hands to one operator at a time, never over somebody\'s use', async () => {
  Object.assign(remote, { useHands: vi.fn(async () => ({ touched: 'Play' })), readPage: vi.fn(async () => ({ controls: [] })) });
  const on = (action, params, by = 'service:test') => service.run({ deviceId: 'tablet', action, params, by });
  lastUse.mockResolvedValue('playback');
  expect((await on('touch', { name: 'Play' })).state).toBe('in_use');
  expect((await on('page')).state).toBe('done');
  lastUse.mockResolvedValue(null);
  expect(await on('touch', { name: 'Play', extra: 1 })).toEqual({ state: 'done', result: { touched: 'Play' } });
  expect(remote.useHands).toHaveBeenLastCalledWith('tablet', 'touch', { name: 'Play' });
  // Their own touches count as use now. They go on, and nobody else may.
  lastUse.mockResolvedValue('playback');
  expect((await on('notes', { notes: [{ note: 60, ms: 200 }] })).state).toBe('done');
  expect((await on('touch', { name: 'Play' }, 'account:2')).state).toBe('in_use');
  expect((await on('reload')).state).toBe('in_use');
  vi.setSystemTime(Date.now() + 301_000);
  expect((await on('key', { key: 'enter' })).state).toBe('in_use');
});

it('reads a page on a screen it calls while somebody uses it, and changes nothing there', async () => {
  remote.useHands = vi.fn(async () => ({}));
  lastUse.mockResolvedValue('a game');
  const on = (action, params) => service.run({ deviceId: 'tablet', action, params, by: 'service:test' });
  for (const [action, params, state] of [['state', {}, 'done'], ['measure', {}, 'done'], ['move', { machine: 'a', move: 'b' }, 'in_use'], ['eval', { js: '1' }, 'in_use']]) expect([action, (await on(action, params)).state]).toEqual([action, state]);
  expect(remote.useHands.mock.calls).toEqual([['tablet', 'state', {}], ['tablet', 'measure', { seconds: 5 }]]);
});

it('holds a page up, and ends the hold', async () => {
  remote.useHands = vi.fn(async () => ({}));
  for (const seconds of [1800, 0]) {
    expect((await service.run({ deviceId: 'tablet', action: 'hold', params: { seconds }, interrupt: true })).state).toBe('done');
    expect(remote.useHands).toHaveBeenLastCalledWith('tablet', 'hold', { seconds });
  }
  expect((await service.run({ deviceId: 'tablet', action: 'hold', params: { seconds: 3601 }, interrupt: true })).state).toBe('failed');
});

it.each([['touch', {}], ['touch', { name: 'a', css: 'b' }], ['touch', { at: { x: 2, y: 0 } }], ['key', {}], ['notes', { notes: [{ note: 200 }] }],
  ['open', { path: 'https://elsewhere.example/' }], ['open', { path: '//elsewhere.example' }]])('does not send a %s that makes no sense: %j', async (action, params) => {
  remote.useHands = vi.fn();
  expect((await service.run({ deviceId: 'tablet', action, params })).state).toBe('failed');
  expect(remote.useHands).not.toHaveBeenCalled();
});

it('answers what is attached to a station from its last report, without asking the station', async () => {
  const attached = { host: 'den-tv', online: false, equipment: [{ key: 'display:HDMI-A-1', name: 'Projector' }] };
  service = new DeviceCommandService({ reports, lastUse, equipment: id => (id === 'den-tv' ? attached : null) });
  expect(await run('equipment')).toEqual({ state: 'done', result: attached });
  expect((await service.run({ deviceId: 'tablet', action: 'equipment' })).state).toBe('unsupported');
});

it('keeps a report only for the screen that sent it', () => {
  expect(reports.receive('den-tv', { report: report({ deviceId: 'gym' }) })).toEqual({ ok: false, error: 'another_device' });
  expect(reports.receive('den-tv', { report: { protocol: 'device-report.v1' } }).error).toBe('build');
  expect(reports.receive('den-tv').ok).toBe(false);
  expect(reports.latest('den-tv')).toBeNull();
});

it('lists what the app that is on offers, and does one of those only', async () => {
  const app = { controls: () => ({ activityId: 'a1', on: 'Kite', controls: [{ id: 'reel', label: 'Reel in' }, { id: 'cut', label: 'Cut the line', confirm: true, saves: true }, { id: 'loop', label: 'Loop', available: false }] }),
    run: vi.fn(async () => ({ ok: true })) };
  service = new DeviceCommandService({ reports, lastUse, app });
  const act = params => run('do', { params, by: 'service:keys' });
  expect((await run('controls')).result).toMatchObject({ on: 'Kite', controls: [{ id: 'reel' }, { id: 'cut' }, { id: 'loop' }] });
  expect(await act({ control: 'reel' })).toEqual({ state: 'done', result: { done: 'reel' } });
  expect(app.run).toHaveBeenCalledWith('den-tv', { activityId: 'a1', action: 'reel', by: 'service:keys' });
  for (const params of [{ control: 'cut' }, { control: 'loop' }, { control: 'fly' }, undefined]) expect((await act(params)).state).toBe('failed');
  expect(app.run).toHaveBeenCalledTimes(1);
  app.run.mockResolvedValue({ ok: false, error: 'It is over' });
  expect(await act({ control: 'cut', confirmed: true })).toEqual({ state: 'failed', error: 'It is over' });
  expect(app.run).toHaveBeenLastCalledWith('den-tv', { activityId: 'a1', action: 'cut', by: 'service:keys', saves: true });
  app.run.mockResolvedValue({ ok: true, note: 'It is in the tree' });
  expect(await act({ control: 'reel' })).toEqual({ state: 'done', result: { done: 'reel', note: 'It is in the tree' } });
  app.controls = () => null;
  expect((await run('controls')).result).toEqual({ on: null, controls: [] });
});

it('works the page of a terminal that runs code for the station, and refuses a rehearsal where there is none', async () => {
  const terminals = { run: vi.fn(async () => ({ state: 'done', result: {} })) };
  service = new DeviceCommandService({ reports, remote, terminals, isRemote: id => id === 'tablet', lastUse });
  heard({ commands: ['eval', 'open', 'home', 'touch'] });
  expect(service.commands('den-tv')).toEqual(['page', 'touch', 'open', 'state', 'move', 'measure', 'eval', 'home']);
  await run('open', { params: { path: '/x', rehearse: true, answers: { '/api/v1/a': 1 }, extra: 1 } });
  expect(terminals.run).toHaveBeenLastCalledWith('den-tv', 'open', { path: '/x', rehearse: true, answers: { '/api/v1/a': 1 } }, { timeoutMs: 75_000 });
  for (const params of [{ path: '/x', answers: { '/api/a': 1 } }, { path: '/x', rehearse: true, answers: { 'https://a/': 1 } }]) expect((await run('open', { params })).state).toBe('failed');
  lastUse.mockResolvedValue('a workout');
  for (const [action, params, state] of [['state', {}, 'done'], ['measure', { seconds: 5 }, 'done'], ['page', {}, 'done'], ['move', { machine: 'a', move: 'b' }, 'in_use'], ['eval', { js: '1' }, 'in_use']]) expect([action, (await run(action, { params, by: 'other' })).state]).toEqual([action, state]);
  lastUse.mockResolvedValue(null);
  remote.useHands = vi.fn(async () => ({}));
  for (const [action, params] of [['open', { path: '/x', rehearse: true }], ['home', {}]]) {
    expect((await service.run({ deviceId: 'tablet', action, params })).state).toBe('done');
    expect(remote.useHands).toHaveBeenLastCalledWith('tablet', action, params);
  }
  remote.useHands.mockRejectedValue(Object.assign(new Error('too old'), { code: 'SCREEN_UNSUPPORTED' }));
  expect(await service.run({ deviceId: 'tablet', action: 'home' })).toEqual({ state: 'unsupported', error: 'too old' });
});

it('does not take the music of an empty menu for somebody using the screen', async () => {
  const machine = { state: 'done', result: { state: { playing: true }, moves: [] } };
  const terminals = { run: vi.fn(async () => machine) };
  service = new DeviceCommandService({ reports, terminals, lastUse });
  const menu = extra => heard({ commands: ['reload', 'eval'], use: { sounding: true, ...extra } });
  menu();
  expect(await service.inUse('den-tv')).toBe(null);
  expect(terminals.run).toHaveBeenCalledWith('den-tv', 'state', { machine: 'background-music' }, expect.anything());
  menu({ lastInputAt: new Date().toISOString() });
  expect(await service.inUse('den-tv')).toMatch(/touched/);
  menu();
  machine.result.state.playing = false;
  expect(await service.inUse('den-tv')).toMatch(/making sound/);
  terminals.run.mockRejectedValue(new Error('gone'));
  expect(await service.inUse('den-tv')).toMatch(/making sound/);
});
