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
// A grown-up School does not track is the office's player: games are open to them, so Play is offered.
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: async (path) => (String(path).includes('piano/users') ? [{ id: 'kid-b', name: 'Kid B', schoolLearner: false }] : []) }));
vi.mock('./OwnedPiano.jsx', () => ({ default: () => null }));

import OfficeInvitations from './OfficeInvitations.jsx';

const PLAY = 96;
const NOT_NOW = 91;
const HOLD_MS = 450;
const invitation = (id) => ({ id, title: 'chess', from: { screenId: 'piano', screenName: 'Piano', player: { id: 'kid-a', name: 'Kid A' } } });

let queued;
let answers;
const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.setItem('dayside.piano.launcher.user', 'kid-b');
  queued = null;
  answers = [];
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body });
    const answered = /\/invitations\/([^/]+)\/answer$/.exec(url);
    if (answered) {
      const id = decodeURIComponent(answered[1]);
      answers.push({ id, play: JSON.parse(init.body).play });
      queued = null;
      return reply({ invitation: { id, gameId: 'game-1' } });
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
/** The station queues it; the office reads it on its next poll (every second). */
const arrives = async (id) => { queued = invitation(id); await wait(1000); expect(layer()).toBeTruthy(); };
/** It is on the screen and takes keys (`data-armed`, what the device test waits for). */
const answerable = async (id) => { await arrives(id); await wait(800); expect(layer().dataset.armed).toBe('true'); };
const gone = async () => { await wait(1000); expect(layer()).toBeNull(); };

const mount = () => render(<OfficeInvitations screenId="office-tv" deviceId="office-tv" pair={{ paired: false, ready: true, lead: true }} />);

describe('the office answers one invitation after another with its keys', () => {
  it('A, G6, A declined, B, C7: the Play answer for B is sent exactly once', async () => {
    mount();
    await answerable('A');
    await tap(NOT_NOW);
    expect(answers).toEqual([{ id: 'A', play: false }]);
    await gone();
    await answerable('B');
    await tap(PLAY);
    await wait(2000);
    expect(answers).toEqual([{ id: 'A', play: false }, { id: 'B', play: true }]);
  });

  it('C7, then a new invitation, then G6', async () => {
    mount();
    await answerable('A');
    await tap(PLAY);
    await gone();
    await answerable('B');
    await tap(NOT_NOW);
    await wait(2000);
    expect(answers).toEqual([{ id: 'A', play: true }, { id: 'B', play: false }]);
  });

  it('two Not nows in a row', async () => {
    mount();
    await answerable('A');
    await tap(NOT_NOW);
    await gone();
    await answerable('B');
    await tap(NOT_NOW);
    await wait(2000);
    expect(answers).toEqual([{ id: 'A', play: false }, { id: 'B', play: false }]);
  });

  it('says when it takes keys: a key pressed before then answers nothing, on any invitation, and the next tap does', async () => {
    mount();
    for (const id of ['A', 'B']) {
      await arrives(id);
      expect(layer().dataset.armed).toBe('false');
      // Struck as soon as it shows and let go 450 ms later, then held across the moment it takes keys: meant for what
      // was there before, whichever invitation it is. (The live run pressed C7 this soon on the second invitation.)
      await tap(PLAY);
      await send('note_on', PLAY);
      await wait(HOLD_MS);
      expect(layer().dataset.armed).toBe('true');
      await send('note_off', PLAY);
      await wait(0);
      expect(answers.filter((answer) => answer.id === id)).toEqual([]);
      await tap(id === 'A' ? NOT_NOW : PLAY);
      if (id === 'A') await gone();
    }
    expect(answers).toEqual([{ id: 'A', play: false }, { id: 'B', play: true }]);
  });
});
