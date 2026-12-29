// @vitest-environment dayside-dom
import { afterEach, expect, it, vi } from 'vitest';
import { openStudyWindow, resolveSelection } from './studyWindow.js';

const scope = { owner: 'demo', household: 'home' };
const input = { listId: 'course', uid: 'item', medium: 'watch', contentId: 'private', title: 'private' };
const popup = { postMessage: vi.fn(), close: vi.fn(), closed: false };
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.useRealTimers(); });

it('recovers from a blocked popup', async () => {
  vi.spyOn(window, 'open').mockReturnValue(null);
  expect(await openStudyWindow(input, scope)).toBe('blocked');
});

it('ignores foreign messages and launches once on double tap', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(popup);
  const first = openStudyWindow(input, scope);
  const second = openStudyWindow(input, scope);
  expect(open).toHaveBeenCalledOnce();
  const send = (type, id, source = popup, account = scope) => window.dispatchEvent(new MessageEvent('message', {
    origin: window.location.origin, source, data: { type, id, scope: account },
  }));
  send('study:hello', null, {});
  send('study:hello', null, popup, { ...scope, owner: 'other' });
  expect(popup.postMessage).not.toHaveBeenCalled();
  send('study:hello');
  const request = popup.postMessage.mock.calls[0][0];
  expect(request.selection).toEqual({ listId: 'course', uid: 'item', medium: 'watch' });
  send('study:ready', 'wrong');
  send('study:ready', request.id);
  send('study:ready', request.id);
  expect(popup.postMessage).toHaveBeenCalledTimes(2);
  send('study:started', request.id);
  expect(await Promise.all([first, second])).toEqual(['ready', 'ready']);
});

it('closes timed out launch and releases its listener', async () => {
  vi.useFakeTimers();
  vi.spyOn(window, 'open').mockReturnValue(popup);
  const result = openStudyWindow(input, scope);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toBe('failed');
  expect(popup.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('resolves only authorized leaves and checks the requested action', async () => {
  const request = vi.fn().mockResolvedValueOnce({ items: [], cursor: 'next' })
    .mockResolvedValue({ items: [{ uid: 'item', contentId: 'plex:2', available: true, actions: ['watch'] }] });
  expect((await resolveSelection(input, request)).lesson.contentId).toBe('plex:2');
  expect(await resolveSelection({ ...input, medium: 'listen' }, request)).toBeNull();
  request.mockResolvedValue({ items: [{ uid: 'item', hold: true, available: true, actions: ['watch'] }] });
  expect(await resolveSelection(input, request)).toBeNull();
});
