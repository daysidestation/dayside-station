// @vitest-environment dayside-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...(await original()), daysideApiResponse: api.read }));
vi.mock('../../../../shared/contracts/device-activity/registry.mjs', async original => ({ ...(await original()), readSnapshot: value => value }));
import { listAround, useOtherScreen } from './useOtherScreen.js';

const ok = body => ({ ok: true, status: 200, json: async () => body });
const song = n => ({ id: 'm', schema: 'media.playback', version: 1, primary: true, payload: { state: 'playing', position: 5, currentItem: { contentId: `x:${n}`, queueItemId: `q${n}`, title: `T${n}`, library: 'Songs' } } });
const snapshot = (revision, activities, more) => ({ deviceId: 'tv', version: 1, revision, observedAt: `at-${revision}`, activities, ...more });
const queue = [1, 2, 3].map(n => ({ activityId: 'm', queueItemId: `q${n}`, contentId: `x:${n}`, title: `T${n}` }));
const list = path => path.includes('view=extended');
const run = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); api.read.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('useOtherScreen', () => {
  it('reads nothing while it is not wanted', async () => {
    const { result } = renderHook(() => useOtherScreen('tv', false));
    await run(5000);
    expect(result.current).toBeNull();
    expect(api.read).not.toHaveBeenCalled();
  });

  it('reads what is on with its whole list, over pages', async () => {
    api.read.mockImplementation(async path => {
      if (!list(path)) return path.includes('since') ? new Promise(() => {}) : ok(snapshot(4, [song(1)]));
      return path.includes('cursor=2') ? ok({ deviceId: 'tv', version: 1, revision: 4, items: queue.slice(2), cursor: null }) : ok({ deviceId: 'tv', version: 1, revision: 4, items: queue.slice(0, 2), cursor: 2 });
    });
    const { result } = renderHook(() => useOtherScreen('tv', true));
    await run(200);
    expect(result.current.activity).toMatchObject({ library: 'Songs', item: { queueItemId: 'q1' } });
    expect(result.current.items).toHaveLength(3);
    expect(listAround(result.current.activity, result.current.items)).toMatchObject({ position: 1, total: 3, next: [{ title: 'T2' }, { title: 'T3' }] });
    expect(api.read.mock.calls.at(-1)[0]).toContain('since=4');
  });

  it.each([['the scores of a game', true, [3, 5]], ['a game by its name when they cannot be read', false, undefined]])('shows %s', async (_name, answers, scores) => {
    const game = more => ({ id: 'g', schema: 'game.session', version: 1, primary: true, label: 'Jeopardy', payload: { title: 'Jeopardy', ...more } });
    api.read.mockImplementation(async path => {
      if (path.includes('view=detail')) return answers ? ok(snapshot(4, [game({ scores: [3, 5] })], { cursor: null })) : { ok: false, status: 409 };
      return path.includes('since') ? new Promise(() => {}) : ok(snapshot(4, [game()]));
    });
    const { result } = renderHook(() => useOtherScreen('tv', true));
    await run(200);
    expect(result.current.activity).toMatchObject({ name: 'game', payload: { title: 'Jeopardy' } });
    expect(result.current.activity.payload.scores).toEqual(scores);
  });

  it('shows what is on although its list cannot be read', async () => {
    api.read.mockImplementation(async path => (list(path) ? { ok: false, status: 409 } : ok(snapshot(1, [song(1)]))));
    const { result } = renderHook(() => useOtherScreen('tv', true));
    await run(200);
    expect(result.current).toMatchObject({ activity: { item: { title: 'T1' } }, items: [] });
  });

  it.each([['empty', []], ['the list before it', queue.slice(0, 1).map(row => ({ ...row, queueItemId: 'old' }))], ['a 409', null]])(
    'asks again soon when the first answer for a new item is %s', async (_name, first) => {
      let asked = 0;
      api.read.mockImplementation(async path => {
        if (!list(path)) return path.includes('since') ? new Promise(() => {}) : ok(snapshot(4, [song(2)]));
        asked += 1;
        if (asked === 1) return first ? ok({ deviceId: 'tv', version: 1, revision: 4, items: first, cursor: null }) : { ok: false, status: 409 };
        return ok({ deviceId: 'tv', version: 1, revision: 4, items: queue, cursor: null });
      });
      const { result } = renderHook(() => useOtherScreen('tv', true));
      await run(200);
      const { readAt } = result.current;
      await run(1100);
      expect(listAround(result.current.activity, result.current.items)).toMatchObject({ position: 2, total: 3 });
      // The clock runs on from when the position was read.
      expect(result.current.readAt).toBe(readAt);
      await run(60_000);
      expect(asked).toBe(2);
    });

  it('stops asking for a list the item never stands in', async () => {
    let asked = 0;
    api.read.mockImplementation(async path => {
      if (!list(path)) return path.includes('since') ? new Promise(() => {}) : ok(snapshot(4, [song(9)]));
      asked += 1;
      return ok({ deviceId: 'tv', version: 1, revision: 4, items: queue, cursor: null });
    });
    renderHook(() => useOtherScreen('tv', true));
    await run(60_000);
    expect(asked).toBe(6);
  });

  it('an unchanged report does not count as news', async () => {
    api.read.mockImplementation(async path => ok(list(path) ? { revision: 1, items: [], cursor: null } : snapshot(1, [song(1)])));
    const { result } = renderHook(() => useOtherScreen('tv', true));
    await run(1);
    const { seenAt } = result.current;
    await run(20_000);
    expect(result.current.seenAt).toBe(seenAt);
  });

  it('keeps the last report through a failed read, drops it when refused, and starts afresh for another screen', async () => {
    let answer = async path => ok(list(path) ? { revision: 1, items: [], cursor: null } : snapshot(1, [song(1)]));
    api.read.mockImplementation(path => answer(path));
    const { result, rerender } = renderHook(({ on }) => useOtherScreen('tv', on), { initialProps: { on: true } });
    await run(1);
    answer = async () => { throw new Error('line down'); };
    await run(1000);
    expect(result.current).not.toBeNull();
    answer = async () => ({ ok: false, status: 403 });
    await run(4000);
    expect(result.current).toBeNull();
    const calls = api.read.mock.calls.length;
    await run(20_000);
    expect(api.read.mock.calls.length).toBe(calls);
    rerender({ on: false });
    await run(60_000);
    expect(api.read.mock.calls.length).toBe(calls);
  });
});
