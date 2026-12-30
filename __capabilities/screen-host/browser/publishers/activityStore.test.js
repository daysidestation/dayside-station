// @vitest-environment dayside-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { notifySessionChange } from '../../../../frontend/src/lib/auth.js';
import { publishActivities } from './activityStore.js';

let answer;
let posts;
beforeEach(() => {
  vi.useFakeTimers();
  answer = 401;
  posts = [];
  vi.stubGlobal('fetch', async (_url, { body }) => {
    posts.push(JSON.parse(body).action);
    return { ok: answer === 200, status: answer, json: async () => ({ lease: 'l', serverTime: Date.now() }) };
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);

it.each([401, 403])('a person\'s page refused with %s stops reporting, and starts again with a sign-in', async (refusal) => {
  answer = refusal;
  const stop = publishActivities('browser:one');
  await pass(10 * 60_000);
  expect(posts).toEqual(['open']);
  answer = 200;
  notifySessionChange();
  await pass(100);
  expect(posts).toEqual(['open', 'open', 'replace']);
  stop();
  await pass(0);
});

it('a station refused while the server starts goes on asking', async () => {
  const stop = publishActivities('tv');
  await pass(130_000);
  expect(posts.length).toBeGreaterThan(2);
  stop();
  await pass(0);
});
