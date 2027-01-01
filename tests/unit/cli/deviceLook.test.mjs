import { expect, it, vi } from 'vitest';
import { addressOf, load, see, watch } from '../../../tools/cli/_deviceLook.mjs';

const answers = { open: { opened: '/fitness/home', stopped: [] }, screenshot: { type: 'image/jpeg', data: 'eA==' }, page: { text: 'Hello', controls: [1, 2], has: ['x'] }, touch: {}, home: { was: true }, measure: { fps: 60, heapMb: 10, longestFrameMs: 20 } };
const sender = (over = {}) => vi.fn(async (_id, action) => { const answer = { ...answers, ...over }[action]; if (answer instanceof Error) throw answer; return answer; });
const actions = send => send.mock.calls.map(([, action]) => action);

it('finds a view\'s address, and names the views for a wrong one', async () => {
  const read = async () => ({ sessions: [{ sessionId: '1', startTime: 1 }, { sessionId: '3', startTime: 3 }, { sessionId: 'group:2', startTime: 2 }] });
  expect(await addressOf('/fitness/x', read)).toBe('/fitness/x');
  expect(await addressOf('fitness:workout', read)).toBe('/fitness/home/session-3');
  expect(await addressOf('fitness:joined-workout', read)).toBe('/fitness/home/session-group:2');
  await expect(addressOf('constructor', read)).rejects.toThrow('fitness:home');
  await expect(addressOf('fitness:workout', async () => ({}))).rejects.toThrow('no such workout');
});

it('opens, presses, takes the picture and puts the screen back', async () => {
  const send = sender(), picture = vi.fn(() => ({ out: 'a.jpg' }));
  expect(await see({ id: 'gym', path: '/fitness/home', send, wait: '.x', touch: ['Play'], picture })).toMatchObject({ id: 'gym', text: 'Hello', controls: 2, out: 'a.jpg', kept: false });
  expect(actions(send)).toEqual(['open', 'page', 'touch', 'screenshot', 'page', 'home']);
  expect(send.mock.calls[0][2].params).toEqual({ path: '/fitness/home', rehearse: true });
  const kept = sender();
  await see({ id: 'gym', path: '/', send: kept, picture, keep: true });
  expect(actions(kept)).not.toContain('home');
  const broken = sender({ screenshot: new Error('dark') });
  await expect(see({ id: 'gym', path: '/', send: broken, picture, keep: true })).rejects.toThrow('dark');
  expect(actions(broken).at(-1)).toBe('home');
});

it('says how a screen bears pages opened over and over, and stops at the first that fails', async () => {
  let heapMb = 10;
  const send = vi.fn(async (_id, action) => (action === 'measure' ? { fps: heapMb, heapMb: heapMb++, longestFrameMs: 5 } : {}));
  expect(await load({ id: 'gym', paths: ['/a', '/b'], times: 2, seconds: 1, send })).toMatchObject({ ok: true, opened: 4, lowestFps: 10, grown: [{ path: '/a', heapMb: 2 }, { path: '/b', heapMb: 2 }] });
  const taken = sender({ open: new Error('in use') });
  expect(await load({ id: 'gym', paths: ['/a', '/b'], times: 5, seconds: 1, send: taken })).toMatchObject({ ok: false, opened: 0, lowestFps: null, rounds: [{ error: 'in use' }] });
  expect(actions(taken)).toEqual(['open', 'home']);
});

it('follows a screen and is not ok once it had a problem', async () => {
  let now = 0;
  const seen = [{ connection: 'connected', problems: [] }, { connection: 'connected', problems: [{ id: 'page', state: 'warn', detail: 'not ready' }] }, { connection: 'connected', problems: [] }];
  const follow = rows => { now = 0; return watch({ id: 'gym', minutes: 1, every: 20_000, clock: () => now, wait: async ms => { now += ms; }, status: async () => rows.shift() ?? { connection: 'connected' } }); };
  const answer = await follow([...seen]);
  expect(answer.ok).toBe(false);
  expect(answer.changes.map(({ what, to }) => [what, to])).toEqual([['problem page', 'warn: not ready'], ['problem page', null]]);
  expect(await follow([seen[0]])).toMatchObject({ ok: true, changes: [] });
});
