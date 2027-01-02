import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import express from 'express';
import http from 'node:http';

/**
 * Chess with a person, end to end: two screens of the house (the piano and the office) against the real routes, the real
 * referee and the real invitations. Everything a person does is a tap or a key of the piano.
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

import { GameInvitations, INVITATION_KEYS } from '../../../../games/chess/browser/live.mjs';
import { LiveChessService } from '../../../../games/chess/server/application/LiveChessService.mjs';
import { ScreenInvitations } from '../../../../games/chess/server/application/ScreenInvitations.mjs';
import { createLiveChessRouter } from '../../../../games/chess/server/api/liveChess.mjs';
import { PianoChessEntry } from './PianoChessEntry.jsx';
import { PianoLiveChess } from './PianoLiveChess.jsx';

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
const invitations = new ScreenInvitations({ screens: [{ id: 'piano', name: 'Piano' }, { id: 'office', name: 'Office' }], liveChess: live });

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano-games/chess/live', createLiveChessRouter({ liveChess: live, invitations }));
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = socketFetch;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
});

/** A screen's page: the shell that checks in and shows invitations, and the game it is in. */
function ScreenPage({ screenId, user, name, notes, start }) {
  const [view, setView] = useState(start);
  const props = { currentUser: user, playerName: name, activeNotes: notes, houseScreen: screenId };
  return (
    <>
      <GameInvitations screenId={screenId} player={{ id: user, name }} activeNotes={notes} onPlay={() => setView('live')} />
      {view === 'idle' && <p>Showing the news</p>}
      {view === 'chess' && <PianoChessEntry {...props} onPlayPerson={() => setView('live')} />}
      {view === 'live' && <PianoLiveChess {...props} onSocialChange={(social) => { if (!social) setView('chess'); }} />}
    </>
  );
}

const inviteButton = (piano) => waitFor(() => {
  const button = piano.getByRole('button', { name: /Invite the office/ });
  expect(button.textContent).toContain('Kid B is there');
  return button;
}, { timeout: 4000 });

const both = (pianoNotes = new Map(), officeNotes = new Map(), office = 'idle') => (
  <>
    <div data-testid="piano"><ScreenPage screenId="piano" user="kid-a" name="Kid A" notes={pianoNotes} start="chess" /></div>
    <div data-testid="office"><ScreenPage screenId="office" user="kid-b" name="Kid B" notes={officeNotes} start={office} /></div>
  </>
);

describe('chess with a person, end to end', () => {
  it('says why a screen that is off cannot be invited, and plays the computer as the game always was', async () => {
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    const alone = (notes = new Map()) => (
      <div data-testid="piano"><ScreenPage screenId="piano" user="kid-a" name="Kid A" notes={notes} start="chess" /></div>
    );
    const view = render(alone());
    const piano = within(screen.getByTestId('piano'));
    // Nobody else has checked in: the office is off, and choosing it says so instead of doing anything.
    const off = await piano.findByRole('button', { name: /Invite the office/ });
    expect(off.textContent).toContain('The office is off');
    await act(async () => { fireEvent.click(off); });
    expect(piano.getByText('The office is off', { selector: '[role=status]' })).toBeTruthy();
    expect(live.list().filter((game) => game.state === 'open')).toEqual([]);
    // The lobby is played with the keys: C4 is the first choice on the list, and the last one is the computer.
    view.rerender(alone(pressed(60)));
    view.rerender(alone(pressed(62)));
    await waitFor(() => expect(piano.queryByText('Who do you want to play?')).toBeNull());
  }, 30_000);

  it('invites from the piano, is answered with a key at the office, and both screens play the one game', async () => {
    const view = render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));

    // The lobby offers the other screen once it has checked in, and the computer.
    expect(await piano.findByText('Who do you want to play?')).toBeTruthy();
    // The office checks in a moment after the piano; until then the lobby says it is off.
    const invite = await waitFor(() => {
      const button = piano.getByRole('button', { name: /Invite the office/ });
      expect(button.textContent).toContain('Kid B is there');
      return button;
    }, { timeout: 4000 });
    expect(piano.getByRole('button', { name: /Play the computer/ })).toBeTruthy();

    await act(async () => { fireEvent.click(invite); });
    expect(await piano.findByText('Waiting for the office')).toBeTruthy();
    expect(piano.getByRole('button', { name: /Cancel/ })).toBeTruthy();

    // Within a couple of seconds the office has it in front of the news, with the two answers named by their keys.
    expect(await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 })).toBeTruthy();
    expect(office.getByText(`key ${INVITATION_KEYS.play.name}`)).toBeTruthy();
    expect(office.getByText(`key ${INVITATION_KEYS.notNow.name}`)).toBeTruthy();

    // Play, with the key.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    view.rerender(both(new Map(), pressed(INVITATION_KEYS.play.note)));
    await waitFor(() => expect(live.list().find((game) => game.state === 'playing')).toBeTruthy(), { timeout: 3000 });
    const game = live.list().find((each) => each.state === 'playing');
    expect(game.host.id).toBe('kid-a');
    expect(game.guest.id).toBe('kid-b');

    // Both screens left what they showed for the board.
    expect(await piano.findByText('Playing with you', {}, { timeout: 4000 })).toBeTruthy();
    expect(await office.findByText('Playing with you', {}, { timeout: 4000 })).toBeTruthy();
    expect(office.queryByText('Showing the news')).toBeNull();
    expect(office.queryByText('Kid A wants to play chess')).toBeNull();
  }, 30_000);

  it('Not now tells the inviter, who can ask again or play the computer', async () => {
    live.list().forEach((game) => { if (game.state !== 'ended') live.leave(game.id, { by: game.host.id }); });
    render(both());
    const piano = within(screen.getByTestId('piano'));
    const office = within(screen.getByTestId('office'));
    const button = await inviteButton(piano);
    await act(async () => { fireEvent.click(button); });
    const card = await office.findByText('Kid A wants to play chess', {}, { timeout: 3000 });
    expect(card).toBeTruthy();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    await act(async () => { fireEvent.click(office.getByRole('button', { name: /Not now/ })); });
    expect(await piano.findByText('Not this time', {}, { timeout: 3000 })).toBeTruthy();
    expect(piano.getByRole('button', { name: /Ask again/ })).toBeTruthy();
    expect(piano.getByRole('button', { name: /Back to the lobby/ })).toBeTruthy();
    // The office is back to what it showed.
    await waitFor(() => expect(office.queryByText('Kid A wants to play chess')).toBeNull());
    expect(office.getByText('Showing the news')).toBeTruthy();
  }, 30_000);

  it('cancelling from the piano takes the invitation off the office within a second or two', async () => {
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

});
