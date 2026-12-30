import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WHOLE } from './pageFrame.js';
import { useScreenPlace } from './useScreenPlace.js';

const later = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
let commands, onFailure;
const mount = (reported) => renderHook((props) => useScreenPlace({ deviceId: 'tv', contentId: 'komga:1', commands, onFailure, ...props }), { initialProps: { reported } });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  onFailure = vi.fn();
  commands = { goTo: vi.fn(async () => {}), view: vi.fn(async () => {}) };
});
afterEach(() => vi.useRealTimers());

it('shows a move at once and sends the newest while one is under way', async () => {
  const waiting = [];
  commands.view.mockImplementation(() => new Promise((done) => waiting.push(done)));
  const { result } = mount({ page: 1 });
  for (const y of [0.3, 0.4, 0.5, 0.6]) act(() => result.current.move({ zoom: 2, x: 0.5, y }));
  expect(result.current.place).toEqual({ page: 1, zoom: 2, x: 0.5, y: 0.6 });
  expect(commands.view.mock.calls).toEqual([[{ page: 1, zoom: 2, x: 0.5, y: 0.3 }]]);
  waiting[0]();
  await later(0);
  expect(commands.view.mock.calls.slice(1)).toEqual([[{ page: 1, zoom: 2, x: 0.5, y: 0.6 }]]);
});

it('does not wait for a screen that is slow to confirm', async () => {
  commands.view.mockImplementation(() => new Promise(() => {}));
  const { result } = mount({ page: 1 });
  act(() => result.current.move({ zoom: 2, y: 0.3 }));
  act(() => result.current.move({ zoom: 2, y: 0.4 }));
  await later(1000);
  expect(commands.view).toHaveBeenCalledTimes(2);
});

it('turns first and then shows the part, and between whole pages only turns', async () => {
  const { result } = mount({ page: 1 });
  act(() => result.current.move({ page: 2 }));
  await later(0);
  expect(commands.goTo).toHaveBeenLastCalledWith(2);
  expect(commands.view).not.toHaveBeenCalled();
  act(() => result.current.move({ zoom: 2, y: 0 }));
  await later(0);
  act(() => result.current.move({ page: 3 }));
  await later(0);
  expect(commands.view).toHaveBeenLastCalledWith({ page: 3, zoom: 2, x: 0.5, y: 0 });
});

it('follows the screen, but not what it said of the place before a move made here', async () => {
  const { result, rerender } = mount({ page: 1 });
  act(() => result.current.move({ page: 4 }));
  rerender({ reported: { page: 2 } });
  await later(1000);
  expect(result.current.place.page).toBe(4);
  rerender({ reported: { page: 4 } });
  await later(3000);
  rerender({ reported: { page: 5 } });
  await later(0);
  expect(result.current.place).toEqual({ page: 5, ...WHOLE });
  rerender({ reported: { page: 5, zoom: 2, x: 0.5, y: 0.1 } });
  await later(0);
  expect(result.current.place).toEqual({ page: 5, zoom: 2, x: 0.5, y: 0.1 });
});

it('goes back to where the screen is when it refuses, and says so', async () => {
  commands.goTo.mockRejectedValue(Object.assign(new Error('no'), { code: 'NOT_APPLIED' }));
  const { result } = mount({ page: 1 });
  act(() => result.current.move({ page: 4, zoom: 2 }));
  await later(0);
  expect(result.current.place).toEqual({ page: 1, ...WHOLE });
  expect(commands.view).not.toHaveBeenCalled();
  expect(onFailure).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'NOT_APPLIED' }));
});

it('opens again on the part it was left at, on that page only', async () => {
  const first = mount({ page: 2 });
  act(() => first.result.current.move({ zoom: 2, y: 0.3 }));
  first.unmount();
  expect(mount({ page: 2 }).result.current.place).toEqual({ page: 2, zoom: 2, x: 0.5, y: 0.3 });
  expect(mount({ page: 3 }).result.current.place).toEqual({ page: 3, ...WHOLE });
});
