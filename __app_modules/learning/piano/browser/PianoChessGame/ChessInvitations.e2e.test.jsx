import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import express from 'express';
import http from 'node:http';

/**
 * Chess with a person, end to end: two screens of the house (the piano and the office) against the real together routes
 * and invitation service, the real live chess referee and the real game start. Everything a person does is a tap or a
 * key of the piano: C7 plays, G6 is not now, each a solo tap decided on release.
 */

vi.mock('../PianoKiosk/PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({ connected: false, status: 'disconnected' }),
  usePianoMidiNotes: () => ({ activeNotes: new Map(), noteHistory: [] }),
  usePianoMidiOptional: () => ({ connected: false, status: 'disconnected' }),
  usePianoMidiNotesOptional: () => ({ activeNotes: new Map(), noteHistory: [] }),
}));
vi.mock('./chessApi.js', () => ({
  requestOpponentMove: vi.fn(async () => null),
  requestOpponentQuip: vi.fn(async () => null),
  requestBestMove: vi.fn(async () => null),
  fetchChessConfig: vi.fn(async () => null),
  saveChessConfig: vi.fn(async () => null),
  saveGameRecord: vi.fn(async () => null),
  archiveGame: vi.fn(async () => null),
  beaconArchive: vi.fn(() => true),
  fetchLadder: vi.fn(async () => null),
  saveGameProgress: vi.fn(async () => null),
  beaconProgress: vi.fn(() => true),
  fetchResumableGame: vi.fn(async () => ({ game: null, window_days: 3 })),
}));
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
// What the office's piano asks the station for besides the games: who plays there (a grown-up School does not track, so
// games are open whatever the day's schoolwork), its config, and the rest answered empty.
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({
  ...await original(),
  DaysideAPI: vi.fn(async (path) => {
    if (String(path).includes('piano/users')) return [{ id: 'kid-b', name: 'Kid B', schoolLearner: false }];
    if (String(path).includes('piano/display-config')) return { parsed: {}, visualizer: { keyboard: { startNote: 28, endNote: 103 } } };
    return {};
  }),
}));

import { ANSWER_KEYS, ANSWER_KEY_NAMES, TogetherInvites } from '../../../../games/together/browser/together.mjs';
import { createLiveChessApi } from '../../../../games/chess/browser/live.mjs';
import { LiveChessService } from '../../../../games/chess/server/application/LiveChessService.mjs';
import { createTogetherGames } from '../../../../games/chess/server/composition/runtime.mjs';
import { createTogetherRuntime } from '../../../../games/together/server/composition/runtime.mjs';
import { createLiveChessRouter } from '../../../../games/chess/server/api/liveChess.mjs';
import { useSoloKeyTap } from '../game-platform/input/useSoloKeyTap.js';
import { PianoChessEntry } from './PianoChessEntry.jsx';
import { PianoLiveChess } from './PianoLiveChess.jsx';
import { PianoVisualizer } from '../PianoVisualizer.jsx';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';

const HOUSE = ['kid-a', 'kid-b'];
const pressed = (note) => new Map([[note, { velocity: 80, timestamp: Date.now() }]]);

let server;
let base;
const realFetch = globalThis.fetch;

/** The page's fetch, over a real socket (the test DOM's own fetch refuses another origin). */
function socketFetch(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${url}`, { method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => { resolve({ ok: res.statusCode < 400, status: res.statusCode, json: async () => JSON.parse(text) }); });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const live = new LiveChessService({ idFactory: () => Math.random().toString(36).slice(2, 10), isHousehold: (id) => HOUSE.includes(id) || id === 'guest' });
/** The screens the station cannot reach (their display is off). */
const off = new Set(['office']);
/** Why the office cannot play now, when its player's schoolwork is not done (what `OfficeInvitations` passes down). */
let officeBlocked = null;
const houseScreens = () => ({
  devices: { listDevices: () => [{ id: 'piano', capabilities: { screen: true } }, { id: 'office', capabilities: { screen: true } }] },
  displayPower: { isDisplayOn: async (id) => ({ state: off.has(id) ? 'off' : 'on' }) },
  handlers: { isFresh: () => true },
});
const quiet = { info() {}, warn() {}, error() {}, child() { return this; } };
const together = createTogetherRuntime({
  eventBus: null, houseScreens, rootLogger: quiet, games: createTogetherGames({ chess: live }),
  readTogetherConfig: () => ({ screens: { piano: 'Piano', office: 'Office' } }),
});

beforeAll(async () => {
  // Who plays at the office: its piano remembers the last player picked there.
  window.localStorage.setItem('dayside.piano.launcher.user', 'kid-b');
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano-games/chess/live', createLiveChessRouter({ liveChess: live }));
  app.use('/api/v1/piano-games/together', together.router);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = socketFetch;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
});

/**
 * A screen's page: the shell that checks in and shows invitations, and the game it is in. The piano goes to the game's
 * address (`live`); the office opens its piano on the game (`office-piano`), as `OfficeInvitations` does: the same
 * `PianoVisualizer` the office screen hosts its piano games in, opened on `chess-live`.
 */
function ScreenPage({ screenId, user, name, notes, start, office = false }) {
  const [view, setView] = useState(start);
  const props = { currentUser: user, playerName: name, activeNotes: notes, houseScreen: screenId };
  return (
    <>
      <TogetherInvites screenId={screenId} soloKeyTap={useSoloKeyTap} player={{ id: user, name }} activeNotes={notes} onPlay={() => setView(office ? 'office-piano' : 'live')} blocked={office ? officeBlocked : null} />
      {view === 'idle' && <p>Showing the news</p>}
      {view === 'chess' && <PianoChessEntry {...props} onPlayPerson={() => setView('live')} />}
      {view === 'live' && <PianoLiveChess {...props} onSocialChange={(social) => { if (!social) setView('chess'); }} />}
      {view === 'office-piano' && <PianoVisualizer initialGame="chess-live" onClose={() => setView('idle')} />}
    </>
  );
}

/** The office is on: its Invite button is there and does not say it is off. */
const inviteButton = (piano) => waitFor(() => {
  const button = piano.getByRole('button', { name: /Invite the office/ });
  expect(button.textContent).not.toContain('is off');
  return button;
}, { timeout: 4000 });

/** A key of the piano, struck and let go: the way the answer keys are used. */
const tap = async (view, render, note) => {
  view.rerender(render(pressed(note)));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  view.rerender(render(new Map()));
};

const both = (pianoNotes = new Map(), officeNotes = new Map(), office = 'idle') => (
  <>
    <div data-testid="piano"><ScreenPage screenId="piano" user="kid-a" name="Kid A" notes={pianoNotes} start="chess" /></div>
    <div data-testid="office"><ScreenOverlayProvider><ScreenPage screenId="office" user="kid-b" name="Kid B" notes={officeNotes} start={office} office /></ScreenOverlayProvider></div>
  </>
);

describe('chess with a person, end to end', () => {
  it('says why a screen that is off cannot be invited, and plays the computer as the game always was', async () => {
    off.add('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    const alone = (notes = new Map()) => (
      <div data-testid="piano"><ScreenPage screenId="piano" user="kid-a" name="Kid A" notes={notes} start="chess" /></div>
    );
    const view = render(alone());
    const piano = within(screen.getByTestId('piano'));
    // Nobody else has checked in: the office is off, and choosing it says so instead of doing anything.
    const button = await piano.findByRole('button', { name: /Invite the office/ });
    expect(button.textContent).toContain('The office is off');
    await act(async () => { fireEvent.click(button); });
    expect(piano.getByText('The office is off', { selector: '[role=status]' })).toBeTruthy();
    expect(live.list()).toEqual([]);
    // The lobby is played with the keys: C4 is the first choice on the list, D4 lets a visitor join, E4 is the computer.
    view.rerender(alone(pressed(60)));
    view.rerender(alone(pressed(64)));
    await waitFor(() => expect(piano.queryByText('Who do you want to play?')).toBeNull());
  }, 30_000);

  it('invites from the piano, is answered with a key at the office, and both screens play the one game', async () => {
    off.delete('office');
    const view = render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));

    // The lobby offers the other screen while it is on, and the computer.
    expect(await piano.findByText('Who do you want to play?')).toBeTruthy();
    const invite = await inviteButton(piano);
    expect(piano.getByRole('button', { name: /Play the computer/ })).toBeTruthy();

    await act(async () => { fireEvent.click(invite); });
    expect(await piano.findByText('Waiting for the office')).toBeTruthy();
    expect(piano.getByRole('button', { name: /Cancel/ })).toBeTruthy();

    // Within a couple of seconds the office has it in front of the news, with the two answers named by their keys.
    expect(await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 })).toBeTruthy();
    expect(office.getByText(`key ${ANSWER_KEY_NAMES.play}`)).toBeTruthy();
    expect(office.getByText(`key ${ANSWER_KEY_NAMES.notNow}`)).toBeTruthy();
    expect(ANSWER_KEYS).toEqual({ play: 96, notNow: 91 });

    // Play, with C7: a tap, decided when the key is let go. A chord holding it answers nothing.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    view.rerender(both(new Map(), new Map([[96, { velocity: 80 }], [60, { velocity: 80 }]])));
    view.rerender(both());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect(live.list()).toEqual([]);
    await tap(view, (notes) => both(new Map(), notes), ANSWER_KEYS.play);
    await waitFor(() => expect(live.list().find((game) => game.state === 'playing')).toBeTruthy(), { timeout: 3000 });
    const game = live.list().find((each) => each.state === 'playing');
    expect(game.host.id).toBe('kid-a');
    expect(game.guest.id).toBe('kid-b');

    // Both screens left what they showed for the board of that one game: the piano at its address, the office in its
    // piano, where it plays with its keyboard.
    expect(await piano.findByText('Playing with you', {}, { timeout: 4000 })).toBeTruthy();
    expect(await office.findByText('Playing with you', {}, { timeout: 8000 })).toBeTruthy();
    for (const side of ['piano', 'office']) {
      expect(screen.getByTestId(side).querySelectorAll('.chess-board__square')).toHaveLength(64);
    }
    expect(screen.getByTestId('office').querySelector('.piano-visualizer')).toBeTruthy();
    expect(office.queryByText('Showing the news')).toBeNull();
    expect(office.queryByText('Kid A wants to play chess')).toBeNull();
  }, 30_000);

  it('an office seat that leaves before its board opens ends the game, and the piano sees its partner leave', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    const view = render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));
    const button = await inviteButton(piano);
    await act(async () => { fireEvent.click(button); });
    await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    await tap(view, (notes) => both(new Map(), notes), ANSWER_KEYS.play);
    await waitFor(() => expect(live.list().find((game) => game.state === 'playing')).toBeTruthy(), { timeout: 3000 });
    const game = live.list().find((each) => each.state === 'playing');
    expect(await piano.findByText('Playing with you', {}, { timeout: 4000 })).toBeTruthy();
    // The office's seat never mounted its board; Back leaves the game the way the office's OwnedPiano does.
    await act(async () => { await createLiveChessApi(socketFetch).leave(game.id, { by: 'kid-b' }); });
    await waitFor(() => expect(live.list().find((each) => each.id === game.id).state).toBe('ended'), { timeout: 3000 });
    expect(await piano.findByText('The game was left before the end.', {}, { timeout: 9000 })).toBeTruthy();
  }, 30_000);

  it('Not now tells the inviter, who can ask again or play the computer', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    const view = render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));
    const button = await inviteButton(piano);
    await act(async () => { fireEvent.click(button); });
    const card = await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 });
    expect(card).toBeTruthy();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    // G6, tapped alone.
    await tap(view, (notes) => both(new Map(), notes), ANSWER_KEYS.notNow);
    expect(await piano.findByText('Not this time', {}, { timeout: 3000 })).toBeTruthy();
    expect(piano.getByRole('button', { name: /Ask again/ })).toBeTruthy();
    expect(piano.getByRole('button', { name: /Back to the lobby/ })).toBeTruthy();
    // The office is back to what it showed.
    await waitFor(() => expect(office.queryByText('Kid A wants to play chess')).toBeNull());
    expect(office.getByText('Showing the news')).toBeTruthy();
  }, 30_000);

  it('an office that cannot play shows the reason with no Play, and tells the inviter it cannot play right now', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    officeBlocked = 'Finish school first';
    try {
      const view = render(both());
      const piano = within(screen.getByTestId('piano'));
      const office = within(screen.getByTestId('office'));
      const button = await inviteButton(piano);
      await act(async () => { fireEvent.click(button); });
      expect(await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 })).toBeTruthy();
      expect(office.getByText('Finish school first')).toBeTruthy();
      expect(office.queryByText('Play')).toBeNull();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
      // C7 does nothing: no game starts and the invitation stays.
      await tap(view, (notes) => both(new Map(), notes), ANSWER_KEYS.play);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(live.list().filter((game) => game.state === 'playing')).toEqual([]);
      expect(office.getByText('Kid A wants to play chess')).toBeTruthy();
      // Not now (G6) is still there, and the inviter is told.
      await tap(view, (notes) => both(new Map(), notes), ANSWER_KEYS.notNow);
      expect(await piano.findByText("The office can't play right now", {}, { timeout: 3000 })).toBeTruthy();
      expect(piano.getByText('Finish school first.')).toBeTruthy();
    } finally {
      officeBlocked = null;
    }
  }, 30_000);

  it('cancelling from the piano takes the invitation off the office within a second or two', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));
    const button = await inviteButton(piano);
    await act(async () => { fireEvent.click(button); });
    await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 });
    await act(async () => { fireEvent.click(piano.getByRole('button', { name: /Cancel/ })); });
    await waitFor(() => expect(office.queryByText('Kid A wants to play chess')).toBeNull(), { timeout: 3000 });
    expect(await piano.findByText('Who do you want to play?')).toBeTruthy();
  }, 30_000);

  it('is answered by the piano keys only: Enter and Escape do nothing, and a key pressed in a chord does not answer', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    const view = render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));
    const button = await inviteButton(piano);
    await act(async () => { fireEvent.click(button); });
    await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    // G6 held with another key: no answer.
    view.rerender(both(new Map(), new Map([[91, { velocity: 80 }], [64, { velocity: 80 }]])));
    view.rerender(both());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(office.getByText('Kid A wants to play chess')).toBeTruthy();
    expect(live.list().filter((game) => game.state === 'playing')).toEqual([]);
    // The old answer keys (G5, F5) answer nothing either.
    await tap(view, (notes) => both(new Map(), notes), 79);
    await tap(view, (notes) => both(new Map(), notes), 77);
    expect(office.getByText('Kid A wants to play chess')).toBeTruthy();
  }, 30_000);

  it('lets a visitor join from the lobby: the one live chess game offers itself, with no invitation sent', async () => {
    off.delete('office');
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    render(both());
    const piano = within(screen.getByTestId('piano'));
    const button = await piano.findByRole('button', { name: /Let a visitor join/ });
    // What the office shows once it has read its screen (an earlier test may have left it an invitation).
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
    const officeBefore = screen.getByTestId('office').textContent;
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(live.list().filter((game) => game.state === 'open' && game.host.id === 'kid-a')).toHaveLength(1), { timeout: 4000 });
    // Nothing was sent to another screen: the office shows what it showed before.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
    expect(screen.getByTestId('office').textContent).toBe(officeBefore);
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
  }, 30_000);
});
