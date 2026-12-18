import { renderHook, render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { createElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let rosterResponses = [];
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn((path) => {
    if (path === 'api/v1/piano/activity/seat') return Promise.resolve(null);
    const next = rosterResponses.length ? rosterResponses.shift() : { users: [] };
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }),
}));
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { PianoUserProvider, usePianoUser } from './PianoUserContext.jsx';

import ProfilePicker from '../../../../../frontend/src/lib/identity/ProfilePicker.jsx';
import { usePianoScreenOff } from './usePianoScreenOff.js';
vi.mock('./PianoConfig.jsx', () => ({ usePianoKioskConfig: () => ({ config: {} }) }));
vi.mock('./useScreenControl.js', () => ({ useScreenControl: () => ({ turnOffScreen: async () => ({ ok: true }) }) }));
vi.mock('./usePianoScreensaverHooks.js', () => ({ useScreenOffCooldown: () => () => {} }));

const ROSTER = { users: [{ id: 'kc', name: 'KC' }, { id: 'alice', name: 'Alice' }] };
const wrapper = ({ children }) => createElement(PianoUserProvider, { pianoId: 'test' }, children);

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  rosterResponses = [ROSTER];
  DaysideAPI.mockClear();
});

describe('PianoUserContext restore', () => {
  it('defaults to the first roster user when nothing is saved', async () => {
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await waitFor(() => expect(result.current.currentUser).toBe('kc'));
  });

  it('restores a saved roster id', async () => {
    localStorage.setItem('piano:user:test', 'alice');
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await waitFor(() => expect(result.current.currentUser).toBe('alice'));
  });

  it('honors an explicit known query user ahead of the saved kiosk user', async () => {
    window.history.replaceState({}, '', '/piano/games/card-game?user=alice');
    localStorage.setItem('piano:user:test', 'kc');
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await waitFor(() => expect(result.current.currentUser).toBe('alice'));
  });

  it('restores a saved Guest selection instead of silently crediting users[0] (F3)', async () => {
    localStorage.setItem('piano:user:test', 'guest');
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await waitFor(() => expect(result.current.currentUser).toBe('guest'));
    expect(result.current.currentProfile).toEqual({ id: 'guest', name: 'Guest' });
  });

  it('ignores a saved id that is not on the roster', async () => {
    localStorage.setItem('piano:user:test', 'stranger');
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await waitFor(() => expect(result.current.currentUser).toBe('kc'));
  });
});

describe('PianoUserContext roster retry (F6)', () => {
  afterEach(() => vi.useRealTimers());

  it('retries a failed roster fetch and recovers', async () => {
    vi.useFakeTimers();
    rosterResponses = [new Error('boom'), ROSTER];
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });       // flush the initial rejection
    expect(result.current.users).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });    // first backoff slot
    expect(result.current.users).toHaveLength(2);
    expect(DaysideAPI).toHaveBeenCalledTimes(2);
  });

  it('gives up after the backoff schedule is exhausted', async () => {
    vi.useFakeTimers();
    rosterResponses = [new Error('a'), new Error('b'), new Error('c'), new Error('d'), new Error('e')];
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000 + 5000 + 15000 + 30000 + 1000); });
    expect(DaysideAPI).toHaveBeenCalledTimes(5); // initial + 4 retries, then stop
    expect(result.current.users).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(DaysideAPI).toHaveBeenCalledTimes(5); // no further attempts
  });
});

it('follows the card reader roster and clears a station participant when the seat expires', async () => {
  vi.useFakeTimers();
  try {
    window.history.replaceState({}, '', '/piano?user=alice');
    localStorage.setItem('piano:user:test', 'alice');
    rosterResponses = [
      { station: true, seatRevision: 1, seatGeneration: 'tap-one', users: [{ id: 'kc', name: 'KC' }] },
      { station: true, seatRevision: 2, seatGeneration: 'tap-two', users: [{ id: 'kc', name: 'KC' }] },
      { station: true, seatRevision: null, users: [] },
    ];
    const { result } = renderHook(() => usePianoUser(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current).toMatchObject({ currentUser: 'kc', seatRevision: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(result.current).toMatchObject({ currentUser: 'kc', seatRevision: 2 });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(result.current).toMatchObject({ currentUser: 'guest', users: [], seatRevision: null });
  } finally { vi.useRealTimers(); }
});

it.each(['prompt dismissal', 'screen off'])('%s stays Guest across a stale poll until a new tap', async action => {
  vi.useFakeTimers();
  try {
    const seat = { station: true, seatRevision: 5, seatGeneration: 'tap-five', users: [{ id: 'student', name: 'Student' }] };
    rosterResponses = [seat, seat, { ...seat, seatRevision: 6, seatGeneration: 'tap-six' }];
    function Player() {
      const { currentUser, setCurrentUser, users } = usePianoUser();
      const screenOff = usePianoScreenOff();
      return <><output>{currentUser}</output><ProfilePicker open users={users} timeoutMs={0}
        onDismiss={() => setCurrentUser('guest')} onScreenOff={screenOff} /></>;
    }
    render(<Player />, { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('status').textContent).toBe('student');
    if (action === 'prompt dismissal') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    else {
      fireEvent.click(screen.getByRole('button', { name: 'Turn off screen' }));
      fireEvent.click(screen.getByRole('button', { name: 'Tap again to confirm' }));
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/piano/activity/seat', { dismissRevision: 5, dismissGeneration: 'tap-five' }, 'POST');
    expect(screen.getByRole('status').textContent).toBe('guest');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('status').textContent).toBe('student');
  } finally { vi.useRealTimers(); }
});
