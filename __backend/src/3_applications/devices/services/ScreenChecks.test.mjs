import { beforeEach, expect, it, vi } from 'vitest';
import { ScreenChecks } from './ScreenChecks.mjs';
import { SCREEN_CHECK_PAGES } from '../screenCheckPages.mjs';

const pages = { fitness: [{ id: 'home', name: 'Home', path: '/fitness/home', has: '.card' }, { id: 'newest', name: 'Newest workout', find: 'FIND' }] };
const device = { name: 'Sample screen', screen_checks: 'fitness' };
let build, now, hour, saved, pictures, asked, answers, inUse, sendPush, checks;

beforeEach(() => {
  [build, now, hour, saved, pictures, asked, inUse] = ['a1', 0, 12, {}, [], [], null];
  answers = { reload: {}, open: { liveStopped: true }, screenshot: { data: Buffer.from('picture').toString('base64') }, home: {}, find: '/fitness/home/session-1', faults: [] };
  sendPush = vi.fn(async () => ({ ok: true }));
  const commands = { inUse: async () => inUse, run: async ({ action, params }) => {
    asked.push(action === 'open' ? `open ${params.path}` : action === 'eval' ? params.js : action);
    const answer = action === 'eval' ? { value: params.js === 'FIND' ? answers.find : { looking: answers.looking ?? true, faults: answers.faults } } : answers[action];
    return answer?.state ? answer : { state: 'done', result: answer };
  } };
  checks = new ScreenChecks({ readDevices: () => ({ screen: device, other: {} }), pages, commands, faultsScript: () => 'FAULTS', sendPush, build: () => build, hour: () => hour,
    store: { runs: id => saved[id] ?? [], save: (id, runs) => { saved[id] = structuredClone(runs); }, savePicture: (...what) => pictures.push(what.slice(0, 3)), picture: () => Buffer.from('x') },
    scheduler: {}, pause: async () => {}, clock: () => now, logger: {} });
});

it('looks at each page once after a deploy, keeps the pictures and puts the screen back', async () => {
  await checks.checkAll();
  expect(asked).toEqual(['reload', 'open /fitness/home', 'screenshot', 'FAULTS', 'FIND', 'open /fitness/home/session-1', 'screenshot', 'FAULTS', 'home']);
  expect(saved.screen[0]).toMatchObject({ build: 'a1', state: 'passed', pages: { home: { state: 'ok', picture: true }, newest: { state: 'ok' } } });
  expect(pictures).toEqual([['screen', 'a1', 'home'], ['screen', 'a1', 'newest']]);
  asked = [];
  await checks.checkAll();
  expect(asked).toEqual([]);
  expect(sendPush).not.toHaveBeenCalled();
});

it('fails a page that is broken twice, and tells a phone once, with nothing of the page in the words', async () => {
  answers.faults = [{ kind: 'cut', text: 'Somebody at 150 bpm' }];
  await checks.checkAll();
  expect(saved.screen[0].state).toBe('waiting');
  await checks.checkAll();
  await checks.checkAll();
  expect(saved.screen[0].state).toBe('failed');
  expect(sendPush).toHaveBeenCalledTimes(1);
  expect(sendPush.mock.calls[0][0]).toEqual({ title: 'Sample screen check failed', message: 'Home: text is cut off. 1 more failed.',
    data: expect.objectContaining({ clickAction: '/api/v1/fleet/screen/screen-checks/a1/home' }) });
});

it('tells nobody at night, and again when no phone took it', async () => {
  answers.faults = [{ kind: 'cut' }];
  hour = 3;
  await checks.checkAll();
  await checks.checkAll();
  expect(sendPush).not.toHaveBeenCalled();
  hour = 8;
  sendPush.mockResolvedValueOnce({ ok: false });
  await checks.checkAll();
  await checks.checkAll();
  await checks.checkAll();
  expect(sendPush).toHaveBeenCalledTimes(2);
});

it('leaves a screen alone that is in use, and says after twelve hours that it was not checked', async () => {
  inUse = 'Somebody touched it';
  await checks.checkAll();
  expect(asked).toEqual([]);
  expect(saved.screen[0]).toMatchObject({ state: 'waiting', reason: 'Somebody touched it' });
  now = 12 * 3_600_000;
  await checks.checkAll();
  await checks.checkAll();
  expect(sendPush).toHaveBeenCalledTimes(1);
  expect(sendPush.mock.calls[0][0].title).toBe('Sample screen was not checked');
});

it('keeps nothing of a page that somebody took back, and looks at the rest later', async () => {
  answers.looking = false;
  await checks.checkAll();
  expect(pictures).toEqual([]);
  expect(saved.screen[0]).toMatchObject({ state: 'waiting', reason: 'Somebody took the screen', pages: {} });
  answers.looking = true;
  await checks.checkAll();
  expect(asked.filter(action => action === 'reload')).toHaveLength(1);
  expect(saved.screen[0].state).toBe('passed');
});

it('does not count as checked on a package that lets live messages through, or a screen out of touch', async () => {
  answers.open = {};
  await checks.checkAll();
  expect(saved.screen[0]).toMatchObject({ state: 'waiting', pages: {} });
  expect(asked.at(-1)).toBe('home');
  answers.reload = { state: 'offline' };
  build = 'b2';
  await checks.checkAll();
  expect(saved.screen.map(run => run.state)).toEqual(['waiting', 'replaced']);
});

it('passes over what the household does not have, and a page that will not open fails', async () => {
  answers.find = null;
  await checks.checkAll();
  expect(saved.screen[0]).toMatchObject({ state: 'passed', pages: { newest: { state: 'none' } } });
  build = 'b2';
  answers.open = { state: 'failed', error: 'x' };
  await checks.checkAll();
  await checks.checkAll();
  expect(saved.screen[0]).toMatchObject({ state: 'failed', pages: { home: { faults: [{ kind: 'broken' }] } } });
});

it('has one address or a way to find it for every page, and only made-up answers under the station', () => {
  for (const { id, name, path, find, answers: made } of SCREEN_CHECK_PAGES.fitness) {
    expect(id).toMatch(/^[a-z-]+$/);
    expect(name).toBeTruthy();
    expect(Boolean(path) !== Boolean(find)).toBe(true);
    if (made) expect(Object.keys(made).every(key => key.startsWith('/api/'))).toBe(true);
    if (find) expect(() => new Function(`return ${find}`)).not.toThrow();
  }
});
