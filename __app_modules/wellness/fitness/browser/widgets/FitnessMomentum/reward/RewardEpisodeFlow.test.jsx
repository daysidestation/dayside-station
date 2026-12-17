import React from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

const h = vi.hoisted(() => ({ api: null, identity: null, roster: [], onPlay: null, calls: [], kiosk: false }));
vi.mock('@/lib/api.mjs', async (importOriginal) => ({ ...await importOriginal(), DaysideAPI: (...args) => h.api(...args) }));
vi.mock('../../../identity/useIdentity.js', () => ({ useIdentity: () => h.identity, useOptionalIdentity: () => h.identity }));
vi.mock('../../../context/FitnessContext.jsx', () => ({
  useFitnessSelector: (select) => select({ participantRoster: h.roster }),
  shallowEqualSelection: Object.is,
}));
vi.mock('../../../useFitnessScreen.js', () => ({ useFitnessScreen: () => ({ onPlay: h.onPlay }) }));
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => h.kiosk, isLocalDevHost: () => true }));

import RewardEpisodeFlow from './RewardEpisodeFlow.jsx';

const BASE = 'api/v1/fitness/reward-episodes/child-a';
const CHILD = { id: 'child-a', name: 'Child A' };
const ep = (n) => ({ id: `cat:e${n}`, title: `Short ${n}`, thumbnail: null, duration: 420 + n });
const CLAIM = { childId: 'child-a', schoolDay: '2026-12-16', setId: 'shorts', episodeId: 'cat:e2', title: 'Short 2', duration: 422, completedAt: null };
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const httpError = (status, body) => Object.assign(new Error(`HTTP ${status}`), { status, body });

let routes;
function api(path, data, method = 'GET') {
  h.calls.push({ path, method, data });
  const route = routes[`${method} ${path}`];
  if (!route) return Promise.reject(new Error(`unrouted ${method} ${path}`));
  return route(data);
}
const called = (suffix) => h.calls.filter((c) => c.path === `${BASE}/${suffix}`);
const flow = (state = 'available', onClose = vi.fn()) => ({ onClose, ...render(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state }} onClose={onClose} />) });

beforeEach(() => {
  h.calls = [];
  h.kiosk = false;
  h.api = vi.fn(api);
  h.onPlay = vi.fn();
  h.roster = [{ id: 'child-a', isActive: true, hrInactive: false }];
  h.identity = {
    phase: 'normal',
    registerIdentify: vi.fn(async () => ({ matched: true, userId: 'child-a' })),
    clearUnlock: vi.fn(),
    unlockState: 'scanning', unlockedUser: null, expectedPeople: [], unlockReason: null,
  };
  routes = {
    [`POST ${BASE}/scan`]: async () => ({ intentId: `intent-${called('scan').length}`, expiresAt: 0 }),
    [`GET ${BASE}/options`]: async () => ({ sets: [{ id: 'shorts', label: 'Shorts', pick: 'choose', episodes: [ep(1), ep(2), ep(3)] }] }),
    [`POST ${BASE}/claim`]: async () => ({ claim: CLAIM }),
    [`POST ${BASE}/resume`]: async () => ({ claim: CLAIM }),
  };
});
afterEach(() => vi.useRealTimers());

describe('RewardEpisodeFlow', () => {
  it('a verdict for another child is a cancellation: no options, no claim, no resume, back to the retry', async () => {
    h.identity.registerIdentify = vi.fn(async () => ({ matched: true, userId: 'child-b' }));
    flow('available');
    await settle();
    expect(h.identity.registerIdentify).toHaveBeenCalledWith('reward-episode', { expect: ['child-a'] });
    expect(called('options')).toHaveLength(0);
    expect(called('claim')).toHaveLength(0);
    expect(called('resume')).toHaveLength(0);
    expect(h.onPlay).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
  });

  it('the same for a claimed reward: a wrong verdict never resumes', async () => {
    h.identity.registerIdentify = vi.fn(async () => ({ matched: true, userId: 'child-b' }));
    flow('claimed');
    await settle();
    expect(called('resume')).toHaveLength(0);
    expect(h.onPlay).not.toHaveBeenCalled();
  });

  it('waits for the strap: no scan until the roster entry is live, then scans by itself', async () => {
    h.roster = [{ id: 'child-a', isActive: true, hrInactive: true }];
    const { rerender } = flow('available');
    await settle();
    expect(screen.getByText('Put your heart strap on, Child A')).toBeTruthy();
    expect(called('scan')).toHaveLength(0);
    expect(h.identity.registerIdentify).not.toHaveBeenCalled();
    h.roster = [{ id: 'child-a', isActive: false, hrInactive: false }];
    rerender(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state: 'available' }} onClose={vi.fn()} />);
    await settle();
    expect(called('scan')).toHaveLength(0);
    h.roster = [{ id: 'child-a', isActive: true, hrInactive: false }];
    rerender(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state: 'available' }} onClose={vi.fn()} />);
    await settle();
    expect(called('scan')).toHaveLength(1);
    expect(h.identity.registerIdentify).toHaveBeenCalledTimes(1);
  });

  it('a child missing from the roster waits for the strap', async () => {
    h.roster = [{ id: 'child-b', isActive: true }];
    flow('available');
    await settle();
    expect(screen.getByText('Put your heart strap on, Child A')).toBeTruthy();
    expect(called('scan')).toHaveLength(0);
  });

  it('a claimed reward resumes after the scan and plays; options are never read', async () => {
    const { onClose } = flow('claimed');
    await settle();
    expect(called('resume')).toEqual([{ path: `${BASE}/resume`, method: 'POST', data: { intentId: 'intent-1' } }]);
    expect(called('options')).toHaveLength(0);
    expect(h.onPlay).toHaveBeenCalledTimes(1);
    expect(h.onPlay.mock.calls[0][0]).toMatchObject({ contentId: 'cat:e2', reward: { childId: 'child-a', schoolDay: '2026-12-16' } });
    expect(onClose).toHaveBeenCalled();
  });

  it('an available reward: one set skips the set step; tapping an episode claims it and plays the claim', async () => {
    flow('available');
    await settle();
    expect(screen.queryByText('Shorts', { selector: '.reward-flow__set-label' })).toBeNull();
    const tiles = screen.getAllByRole('button', { name: /^Play Short/ });
    expect(tiles).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 2' }));
    await settle();
    expect(called('claim')).toEqual([{ path: `${BASE}/claim`, method: 'POST', data: { intentId: 'intent-1', setId: 'shorts', episodeId: 'cat:e2' } }]);
    expect(h.onPlay.mock.calls[0][0]).toMatchObject({ contentId: 'cat:e2', reward: { childId: 'child-a' } });
  });

  it('several sets: pick a set, then an episode', async () => {
    routes[`GET ${BASE}/options`] = async () => ({ sets: [
      { id: 'shorts', label: 'Shorts', pick: 'choose', episodes: [ep(1), ep(2)] },
      { id: 'series', label: 'The Series', pick: 'in_order', episodes: [ep(7)] },
    ] });
    flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'The Series' }));
    await settle();
    expect(screen.getAllByRole('button', { name: /^Play Short/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Play Short 7']);
  });

  it('a double tap sends one claim', async () => {
    flow('available');
    await settle();
    const tile = screen.getByRole('button', { name: 'Play Short 1' });
    // Both taps land before React re-renders the step away.
    act(() => { tile.click(); tile.click(); });
    await settle();
    expect(called('claim')).toHaveLength(1);
    expect(h.onPlay).toHaveBeenCalledTimes(1);
  });

  it('a finished claim returned by a 409 is not replayed', async () => {
    routes[`POST ${BASE}/claim`] = async () => { throw httpError(409, { error: 'already-claimed', claim: { ...CLAIM, completedAt: 5 } }); };
    flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 1' }));
    await settle();
    expect(h.onPlay).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe("You already watched today's episode.");
  });

  it('409 already-claimed plays the claim the server returned', async () => {
    const other = { ...CLAIM, episodeId: 'cat:e9', title: 'Short 9' };
    routes[`POST ${BASE}/claim`] = async () => { throw httpError(409, { error: 'already-claimed', claim: other }); };
    flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 1' }));
    await settle();
    expect(h.onPlay).toHaveBeenCalledTimes(1);
    expect(h.onPlay.mock.calls[0][0]).toMatchObject({ contentId: 'cat:e9', title: 'Short 9' });
  });

  it('a server refusal is one plain sentence and a Close, never the code', async () => {
    routes[`POST ${BASE}/claim`] = async () => { throw httpError(403, { error: 'not-earned' }); };
    const { onClose, container } = flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 1' }));
    await settle();
    expect(container.textContent).not.toMatch(/not-earned|403/);
    expect(screen.getByRole('alert').textContent).toMatch(/schoolwork/i);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('an unknown error gets the generic sentence', async () => {
    routes[`GET ${BASE}/options`] = async () => { throw new Error('Network error'); };
    flow('available');
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Ask a grown-up for help.');
  });

  it('a cancelled or timed-out scan goes back a step with a retry, not to an error', async () => {
    h.identity.registerIdentify = vi.fn(async () => ({ matched: false, reason: 'cancelled' }));
    flow('available');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(called('options')).toHaveLength(0);
    h.identity.registerIdentify = vi.fn(async () => ({ matched: true, userId: 'child-a' }));
    fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
    await settle();
    expect(called('scan')).toHaveLength(2);
    expect(called('options')).toHaveLength(1);
  });

  it('a rejected prompt is a cancellation too', async () => {
    h.identity.registerIdentify = vi.fn(async () => { throw new Error('gone'); });
    flow('available');
    await settle();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
  });

  it('a lockdown: says the reader is locked and does not scan', async () => {
    h.identity.phase = 'locked';
    flow('available');
    await settle();
    expect(screen.getByText('The fingerprint reader is locked for a moment')).toBeTruthy();
    expect(called('scan')).toHaveLength(0);
    expect(h.identity.registerIdentify).not.toHaveBeenCalled();
  });

  it('closing during the scan closes the prompt', async () => {
    h.identity.registerIdentify = vi.fn(() => new Promise(() => {}));
    const { onClose } = flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.identity.clearUnlock).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('the episode grid is buttons a pad can walk: arrows move focus, Enter picks', async () => {
    const keyRef = { current: null };
    render(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state: 'available' }} onClose={vi.fn()} keyRef={keyRef} />);
    await settle();
    expect(document.activeElement.getAttribute('aria-label')).toBe('Play Short 1');
    act(() => { keyRef.current('ArrowRight'); });
    expect(document.activeElement.getAttribute('aria-label')).toBe('Play Short 2');
    act(() => { keyRef.current('Enter'); });
    await settle();
    expect(called('claim')[0].data.episodeId).toBe('cat:e2');
  });
  it('an expired scan at the claim goes back to Scan again, then to the same picker, and the next tap claims', async () => {
    let first = true;
    routes[`POST ${BASE}/claim`] = async (data) => {
      if (first) { first = false; throw httpError(403, { error: 'scan-not-verified' }); }
      return { claim: { ...CLAIM, episodeId: data.episodeId } };
    };
    flow('available');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 2' }));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
    await settle();
    expect(h.identity.registerIdentify).toHaveBeenCalledTimes(2);
    expect(called('options')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Play Short/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Play Short 3' }));
    await settle();
    expect(called('claim').map((c) => c.data)).toEqual([
      { intentId: 'intent-1', setId: 'shorts', episodeId: 'cat:e2' },
      { intentId: 'intent-2', setId: 'shorts', episodeId: 'cat:e3' },
    ]);
    expect(h.onPlay.mock.calls[0][0]).toMatchObject({ contentId: 'cat:e3' });
  });

  it('an expired scan at the resume goes back to Scan again, and the re-scan resumes', async () => {
    let first = true;
    routes[`POST ${BASE}/resume`] = async () => {
      if (first) { first = false; throw httpError(403, { error: 'scan-not-verified' }); }
      return { claim: CLAIM };
    };
    flow('claimed');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
    await settle();
    expect(called('resume').map((c) => c.data)).toEqual([{ intentId: 'intent-1' }, { intentId: 'intent-2' }]);
    expect(h.onPlay).toHaveBeenCalledTimes(1);
  });

  it('a 409 claim that was forfeited or whose period has passed is not played', async () => {
    for (const stale of [{ forfeitedAt: 5 }, { periodEndsAt: Date.now() - 1000 }]) {
      h.onPlay.mockClear();
      routes[`POST ${BASE}/claim`] = async () => { throw httpError(409, { error: 'already-claimed', claim: { ...CLAIM, periodEndsAt: Date.now() + 3600_000, ...stale } }); };
      const { unmount } = flow('available');
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Play Short 1' }));
      await settle();
      expect(h.onPlay).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toBeTruthy();
      unmount();
    }
  });

  it('on the kiosk, Escape during the scan cancels once', async () => {
    h.kiosk = true;
    h.identity.registerIdentify = vi.fn(() => new Promise(() => {}));
    flow('available');
    await settle();
    fireEvent.keyDown(document.querySelector('.reward-flow__panel'), { key: 'Escape' });
    expect(h.identity.clearUnlock).toHaveBeenCalledTimes(1);
  });

  it('on the scan step the pad cannot reach the sheet behind the prompt; B cancels the scan only', async () => {
    h.identity.registerIdentify = vi.fn(() => new Promise(() => {}));
    const keyRef = { current: null };
    const onClose = vi.fn();
    render(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state: 'available' }} onClose={onClose} keyRef={keyRef} />);
    await settle();
    act(() => { keyRef.current('ArrowUp'); keyRef.current('Enter'); });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('aria-label')).not.toBe('Close');
    act(() => { keyRef.current('Escape'); });
    expect(h.identity.clearUnlock).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('on the kiosk the sheet behind the scan prompt is bare: nothing to show through', async () => {
    h.kiosk = true;
    h.identity.registerIdentify = vi.fn(() => new Promise(() => {}));
    flow('available');
    await settle();
    const panel = document.querySelector('.reward-flow__panel');
    expect(panel.textContent).toBe('');
    expect(panel.querySelector('button, svg, img')).toBeNull();
  });

  it('the locked step returns to Scan again when the lockdown clears', async () => {
    h.identity.phase = 'locked';
    const { rerender } = flow('available');
    await settle();
    expect(screen.getByText('The fingerprint reader is locked for a moment')).toBeTruthy();
    h.identity = { ...h.identity, phase: 'normal' };
    rerender(<RewardEpisodeFlow child={CHILD} status={{ childId: 'child-a', state: 'available' }} onClose={vi.fn()} />);
    await settle();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
    expect(called('scan')).toHaveLength(0);
  });
});
