// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The office answers one invitation after another with its keyboard: the real office host, invitation layer and
 * `useSoloKeyTap`, fed by the station's `midi` messages as the office keyboard sends them (each key held 450 ms, as
 * `dscli device notes` plays it). The station is a fake queue that records each answer.
 */
const bus = vi.hoisted(() => ({ subs: new Set() }));
vi.mock('../../../hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (filter, callback) => {
    const { useEffect } = require('react');
    useEffect(() => { const sub = { filter, callback }; bus.subs.add(sub); return () => bus.subs.delete(sub); }, [filter, callback]);
  },
}));
vi.mock('../../../../../__capabilities/screen-host/browser/overlays.mjs', () => ({
  useScreenOverlay: () => ({ showOverlay() {}, dismissOverlay() {}, fullscreenComponent: null }),
}));
vi.mock('../../../../../__capabilities/screen-host/browser/pip.mjs', () => ({ usePip: () => ({}) }));
vi.mock('../../../../../__capabilities/screen-host/browser/piano.mjs', () => ({ usePianoOwnership: () => ({ isCurrent: () => true }) }));
const school = vi.hoisted(() => ({ entitlement: null, users: [], config: {} }));
vi.mock('../../../lib/api.mjs', () => ({
  DaysideAPI: async (path) => {
    const url = String(path);
    if (url.includes('piano/users')) return school.users;
    if (url.includes('display-config')) return school.config;
    if (url.includes('entitlements')) return school.entitlement();
    return {};
  },
}));
vi.mock('./OwnedPiano.jsx', () => ({ default: () => null }));

import OfficeInvitations from './OfficeInvitations.jsx';

const PLAY = 96;
const NOT_NOW = 91;
const HOLD_MS = 450;
const invitation = { id: 'inv-1', title: 'chess', from: { screenId: 'piano', screenName: 'Piano', player: { id: 'kid-a', name: 'Kid A' } } };
const entitlement = (decision) => ({ items: [{
  capabilityId: 'piano.games', gateId: 'school.day-complete', subject: { kind: 'learner', id: 'kid-b' },
  period: { kind: 'interval', id: 'school-day:2027-01-02', startsAt: 0, endsAt: 4_102_444_800_000 },
  decision, basisState: decision === 'granted' ? 'satisfied' : 'unsatisfied', degraded: false,
}] });

let queued;
let answers;
let reports;
const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.setItem('dayside.piano.launcher.user', 'kid-b');
  school.users = [{ id: 'kid-b', name: 'Kid B', schoolLearner: true }];
  school.entitlement = () => entitlement('denied');
  school.config = { parsed: {} };
  queued = invitation;
  answers = [];
  reports = [];
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body });
    const answered = /\/invitations\/([^/]+)\/answer$/.exec(url);
    if (answered) {
      answers.push({ id: answered[1], play: JSON.parse(init.body).play });
      queued = null;
      return reply({ invitation: { id: answered[1], gameId: 'game-1' } });
    }
    const reported = /\/invitations\/([^/]+)\/report$/.exec(url);
    if (reported) {
      reports.push({ id: reported[1], ...JSON.parse(init.body) });
      queued = null;
      return reply({ invitation: { id: reported[1], state: 'blocked' } });
    }
    return reply({ shown: queued, queued: 0, out: null });
  });
});
afterEach(() => { cleanup(); window.localStorage.clear(); vi.useRealTimers(); globalThis.fetch = realFetch; });

const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const send = (event, note) => act(async () => {
  for (const sub of bus.subs) sub.callback({ topic: 'midi', type: 'note', data: { event, note, velocity: event === 'note_on' ? 90 : 0 } });
});
const tap = async (note) => { await send('note_on', note); await wait(HOLD_MS); await send('note_off', note); await wait(0); };
const layer = () => document.querySelector('.game-invitation');
const playButton = () => document.querySelector('.game-invitation__answer--play');
const mount = () => render(<OfficeInvitations screenId="office-tv" deviceId="office-tv" pair={{ paired: false, ready: true, lead: true }} />);
const shows = async () => { mount(); await wait(1000); expect(layer()).toBeTruthy(); };

describe('the office checks its player\u2019s school access before it offers Play', () => {
  it('locked: says why, offers no Play, C7 does nothing, and Not now reports the office cannot play', async () => {
    await shows();
    await wait(1000);
    expect(layer().textContent).toContain('Finish school first');
    expect(playButton()).toBeNull();
    await tap(PLAY);
    await wait(500);
    expect(answers).toEqual([]);
    expect(reports).toEqual([]);
    expect(layer()).toBeTruthy();
    await tap(NOT_NOW);
    await wait(1500);
    expect(answers).toEqual([]);
    expect(reports).toEqual([{ id: 'inv-1', by: 'office-tv', blocked: { reason: 'Finish school first' } }]);
    expect(layer()).toBeNull();
  });

  it('unlocked: Play works as before', async () => {
    school.entitlement = () => entitlement('granted');
    await shows();
    await wait(1000);
    expect(playButton()).toBeTruthy();
    expect(layer().textContent).not.toContain('Checking');
    await tap(PLAY);
    await wait(1500);
    expect(answers).toEqual([{ id: 'inv-1', play: true }]);
    expect(reports).toEqual([]);
  });

  it('still checking: says so, offers no Play, and a C7 tap is not counted', async () => {
    let release;
    school.entitlement = () => new Promise((resolve) => { release = () => resolve(entitlement('granted')); });
    await shows();
    await wait(1000);
    expect(layer().textContent).toContain('Checking');
    expect(playButton()).toBeNull();
    await tap(PLAY);
    await wait(500);
    expect(answers).toEqual([]);
    // The answer arrives: the tap made before it is not kept, and Play is offered.
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
    expect(playButton()).toBeTruthy();
    await wait(500);
    expect(answers).toEqual([]);
  });

  it('games switched off by an admin: the reason, no Play, and Not now reports blocked', async () => {
    school.entitlement = () => entitlement('granted');
    school.config = { parsed: { gameAccess: { disabledFor: ['kid-b'] } } };
    await shows();
    await wait(1000);
    expect(layer().textContent).toContain('Games are off for this player');
    expect(playButton()).toBeNull();
    await tap(PLAY);
    await wait(500);
    expect(answers).toEqual([]);
    await tap(NOT_NOW);
    await wait(1500);
    expect(reports).toEqual([{ id: 'inv-1', by: 'office-tv', blocked: { reason: 'Games are off for this player' } }]);
    expect(layer()).toBeNull();
  });

  it('a title the admin kept for this player is offered Play', async () => {
    school.entitlement = () => entitlement('granted');
    school.config = { parsed: { gameAccess: { disabledFor: ['kid-b'], allow: { 'kid-b': ['chess'] } } } };
    await shows();
    await wait(1000);
    expect(playButton()).toBeTruthy();
    await tap(PLAY);
    await wait(1500);
    expect(answers).toEqual([{ id: 'inv-1', play: true }]);
  });

  it('a title outside the player\u2019s kept games: the reason, no Play, and Not now reports blocked', async () => {
    school.entitlement = () => entitlement('granted');
    school.config = { parsed: { gameAccess: { disabledFor: ['kid-b'], allow: { 'kid-b': ['tetris'] } } } };
    await shows();
    await wait(1000);
    expect(layer().textContent).toContain('This game is off for this player');
    expect(playButton()).toBeNull();
    await tap(PLAY);
    await wait(500);
    expect(answers).toEqual([]);
    await tap(NOT_NOW);
    await wait(1500);
    expect(reports).toEqual([{ id: 'inv-1', by: 'office-tv', blocked: { reason: 'This game is off for this player' } }]);
    expect(layer()).toBeNull();
  });

  it('nobody picked: a game needs a player, so the reason shows before Play and Not now reports blocked', async () => {
    window.localStorage.clear();
    await shows();
    await wait(1000);
    expect(layer().textContent).toContain('Pick who is playing first');
    expect(playButton()).toBeNull();
    await tap(NOT_NOW);
    await wait(1500);
    expect(reports).toEqual([{ id: 'inv-1', by: 'office-tv', blocked: { reason: 'Pick who is playing first' } }]);
  });
});
