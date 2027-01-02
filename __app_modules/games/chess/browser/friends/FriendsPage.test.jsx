import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '../../../../../frontend/src/lib/auth.js';
import { chessStation, gameUnderWay } from './__fixtures__/chessStation.mjs';

let station;
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, listener) => station.onMessage(listener),
}));
const { default: FriendsPage } = await import('./FriendsPage.jsx');

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async name => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await pass(0); };
const square = at => document.querySelector(`[data-square="${at}"]`);
const signIn = sub => act(() => setToken(`x.${btoa(JSON.stringify({ sub }))}.x`));
const Address = () => <span data-testid="address">{useLocation().pathname}</span>;
const address = () => screen.getByTestId('address').textContent;

async function open(path) {
  const view = render(<StrictMode><MemoryRouter initialEntries={[path]}><Address /><Routes>
    <Route path="/chess/friends" element={<FriendsPage />} />
    <Route path="/chess/friends/:gameId" element={<FriendsPage />} />
  </Routes></MemoryRouter></StrictMode>);
  await pass(0);
  return view;
}
const follow = async name => { await act(async () => { fireEvent.click(screen.getByRole('link', { name })); }); await pass(0); };
const joins = () => station.writes().filter(({ path }) => path.endsWith('/join'));
const answer = async (id, yes) => { await act(async () => { await station.answer(id, yes); }); await pass(0); };
async function sayName(name) {
  fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: name } });
  await press('Play');
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  station = chessStation({ people: [{ id: 'alex', name: 'Alex' }, { id: 'robin', name: 'Robin' }, { id: 'sam', name: 'Sam' }] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { act(() => clearToken()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the list of games', () => {
  it('offers Play for an offer and Watch for a game under way, and leaves out what has ended', async () => {
    await gameUnderWay(station.chess);
    await station.chess.offer({ host: { id: 'sam', name: 'Sam' } });
    const ended = await gameUnderWay(station.chess, { host: { id: 'kim', name: 'Kim' }, guest: { id: 'lee', name: 'Lee' } });
    await station.chess.resign(ended, { by: 'lee' });
    await open('/chess/friends');
    expect(screen.getByRole('heading', { name: 'Play or watch' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual([
      'Sam is waiting for a playerPlay', 'Alex and RobinWatch',
    ]);
    await follow('Watch');
    expect(address()).toBe('/chess/friends/live-g1');
    expect(screen.getByRole('status').textContent).toBe("Alex's turn");
  });

  it('keeps a paused game: its players go back to their board, and everybody else can watch', async () => {
    const id = await gameUnderWay(station.chess);
    await station.chess.pause(id);
    const view = await open('/chess/friends');
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual(['Alex and RobinWatch']);
    await follow('Watch');
    expect(screen.getByRole('status').textContent).toBe('The game is paused');
    view.unmount();
    signIn('robin');
    await open('/chess/friends');
    await follow('Play');
    expect(screen.getByRole('status').textContent).toBe('The game is paused');
    expect(joins()).toEqual([]);
  });

  it('says what to do when nobody is waiting, and only once it knows', async () => {
    station.down = true;
    await open('/chess/friends');
    expect(screen.queryByText(/Nobody is waiting/)).toBeNull();
    station.down = false;
    await pass(5_000);
    expect(screen.getByText('Nobody is waiting. Open Chess with a friend at the piano.')).toBeTruthy();
  });
});

describe('pressing Play on the list', () => {
  it.each([
    ['somebody signed in', () => signIn('robin'), { id: 'robin', name: 'Robin', visitor: false }],
    ['a visitor who gave a name before', () => sessionStorage.setItem('chess-friends:visitor', JSON.stringify({ id: 'visitor-1', name: 'Jo' })),
      { id: 'visitor-1', name: 'Jo', visitor: true }],
  ])('joins once and opens the board for %s, also on a double tap', async (_who, become, guest) => {
    become();
    const { id } = await station.offer();
    const view = await open('/chess/friends');
    expect(joins()).toEqual([]);
    await act(async () => {
      const play = screen.getByRole('button', { name: 'Play' });
      fireEvent.click(play);
      fireEvent.click(play);
    });
    await pass(0);
    expect(joins()).toHaveLength(1);
    if (guest.visitor) await answer(id, true);
    expect(station.chess.get(id).guest).toMatchObject(guest);
    expect(address()).toBe(`/chess/friends/${id}`);
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
    view.unmount();
    await open(`/chess/friends/${id}`);
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
    expect(joins()).toHaveLength(1);
  });

  it('asks a stranger for a name, and Play there asks the piano', async () => {
    const { id } = await station.offer();
    await open('/chess/friends');
    await follow('Play');
    expect(joins()).toEqual([]);
    await sayName('Jo');
    expect(joins()).toHaveLength(1);
    await answer(id, true);
    expect(station.chess.get(id).guest.name).toBe('Jo');
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('says so when the station cannot be reached, and Play again joins', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open('/chess/friends');
    station.down = true;
    await press('Play');
    expect(screen.getByRole('alert').textContent).toBe("Couldn't join. Try again.");
    expect(address()).toBe('/chess/friends');
    station.down = false;
    await press('Play');
    expect(address()).toBe(`/chess/friends/${id}`);
  });

  it('says so when somebody else was first, and offers to watch', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open('/chess/friends');
    station.onMessage(() => {});
    await station.chess.join(id, { player: { id: 'sam', name: 'Sam' } });
    await press('Play');
    expect(screen.getByRole('alert').textContent).toBe('That game has already started.');
    expect(screen.getByRole('link', { name: 'Watch' })).toBeTruthy();
  });

  it('stops offering another try once somebody else has the seat', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open('/chess/friends');
    station.down = true;
    await press('Play');
    station.down = false;
    await act(async () => { await station.chess.join(id, { player: { id: 'sam', name: 'Sam' } }); });
    expect(screen.getByRole('link', { name: 'Watch' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await follow('Watch');
    expect(screen.getByRole('status').textContent).toBe("Alex's turn");
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

const GONE = 'That game is not there any more.';

// What takes an offer away between the last read and the press. Nothing on the page has heard of it yet.
const vanishings = [
  ['the host left', async id => { station.onMessage(() => {}); await station.chess.leave(id, { by: 'alex' }); }, 'The game was called off.'],
  ['the station restarted', async () => { station.restart(); }, GONE],
];

describe('an offer that is gone when Play is pressed on the list', () => {
  it.each(vanishings)('says so in the place of its row: %s', async (_why, vanish) => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open('/chess/friends');
    await vanish(id);
    await press('Play');
    expect(screen.getByRole('alert').textContent).toBe(GONE);
    expect(screen.queryByText(/already started/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(address()).toBe('/chess/friends');
    await pass(6_000);
    expect(screen.getByRole('alert').textContent).toBe(GONE);
    await pass(30_000);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Nobody is waiting/)).toBeTruthy();
  });

  it('leaves the other rows where they were, so a second tap does not join another game', async () => {
    signIn('robin');
    await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await station.chess.offer({ host: { id: 'sam', name: 'Sam' } });
    await open('/chess/friends');
    station.restart();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[0]); });
    await pass(0);
    const rows = screen.getAllByRole('listitem').map(row => row.textContent);
    expect(rows).toEqual([GONE, 'Sam is waiting for a playerPlayStay together']);
  });

  it('takes the words away when the piano hands the game back', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open('/chess/friends');
    // Somebody took the seat, and then the station restarted: this page heard of neither before the press.
    const heard = station.onMessage(() => {});
    await station.chess.join(id, { player: { id: 'sam', name: 'Sam' } });
    const lost = station.chess.get(id);
    station.restart();
    await press('Play');
    expect(screen.getByRole('alert').textContent).toBe(GONE);
    station.onMessage(heard);
    await act(async () => { await station.restore(lost); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual(['Alex and SamWatch']);
  });

  it('takes the words away when the list is left', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    const other = await gameUnderWay(station.chess, { host: { id: 'kim', name: 'Kim' }, guest: { id: 'lee', name: 'Lee' } });
    await open('/chess/friends');
    station.onMessage(() => {});
    await station.chess.leave(id, { by: 'alex' });
    await press('Play');
    expect(screen.getByRole('alert').textContent).toBe(GONE);
    await follow('Watch');
    expect(address()).toBe(`/chess/friends/${other}`);
    await follow('All games');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('an offer that is gone when it is joined at its address', () => {
  it.each(vanishings)('says so after the name question: %s', async (_why, vanish, words) => {
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open(`/chess/friends/${id}`);
    await vanish(id);
    await sayName('Jo');
    expect(screen.getByRole('status').textContent).toBe(words);
    expect(screen.queryByText(/already started|wants to play/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Play|Join|Try again)$/ })).toBeNull();
  });

  it.each(vanishings)('says so after Join: %s', async (_why, vanish, words) => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open(`/chess/friends/${id}`);
    await vanish(id);
    await press('Join');
    expect(screen.getByRole('status').textContent).toBe(words);
    expect(screen.queryByText(/already started|wants to play/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Join|Try again/ })).toBeNull();
  });
});

const SCHOOL_FIRST = "Finish today's school work first.";
const CANNOT_CHECK = "Can't check right now. Try again soon.";

describe('school work comes first for a child who is signed in', () => {
  const robin = () => station.people.find(({ id }) => id === 'robin');
  let id;
  beforeEach(async () => { ({ id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } })); });

  it.each([['left', SCHOOL_FIRST], ['unknown', CANNOT_CHECK]])('says so on the list, with no Play: %s', async (school, words) => {
    robin().school = school;
    signIn('robin');
    await open('/chess/friends');
    expect(screen.getByRole('listitem').textContent).toBe(`Alex is waiting for a player${words}`);
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Play' })).toBeNull();
  });

  it.each([['left', SCHOOL_FIRST], ['unknown', CANNOT_CHECK]])('says so on the offer at its address, with no Join: %s', async (school, words) => {
    robin().school = school;
    signIn('robin');
    await open(`/chess/friends/${id}`);
    expect(screen.getByText('Alex wants to play chess')).toBeTruthy();
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Join|Play/ })).toBeNull();
  });

  it('takes the name question away from a child who signs in while it is up', async () => {
    robin().school = 'left';
    await open(`/chess/friends/${id}`);
    fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: 'Jo' } });
    signIn('robin');
    await pass(0);
    expect(screen.queryByLabelText('What is your name?')).toBeNull();
    expect(screen.getByText(SCHOOL_FIRST)).toBeTruthy();
    expect(joins()).toEqual([]);
  });

  it('holds also for a child who gave a visitor name before', async () => {
    robin().school = 'left';
    sessionStorage.setItem('chess-friends:visitor', JSON.stringify({ id: 'visitor-1', name: 'Jo' }));
    signIn('robin');
    await open('/chess/friends');
    expect(screen.getByText(SCHOOL_FIRST)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });

  it('offers Play on its own once the work is done', async () => {
    robin().school = 'left';
    signIn('robin');
    await open('/chess/friends');
    robin().school = 'done';
    await pass(15_000);
    await press('Play');
    expect(station.chess.get(id).guest).toMatchObject({ id: 'robin' });
  });

  it('still lets them watch, and finish a game they are in', async () => {
    await station.chess.join(id, { player: { id: 'robin', name: 'Robin' } });
    await gameUnderWay(station.chess, { host: { id: 'sam', name: 'Sam' }, guest: { id: 'kim', name: 'Kim' } });
    robin().school = 'left';
    signIn('robin');
    await open('/chess/friends');
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual(['Alex and RobinPlay', 'Sam and KimWatch']);
    await follow('Play');
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('does not hold a visitor', async () => {
    for (const person of station.people) person.school = 'left';
    await station.chess.leave(id, { by: 'alex' });
    ({ id } = await station.offer());
    await open(`/chess/friends/${id}`);
    await sayName('Jo');
    expect(station.chess.get(id).asking).toMatchObject([{ name: 'Jo' }]);
  });

  it.each([
    ['from the list', '/chess/friends', 'Play'],
    ['at the address', null, 'Join'],
  ])('does not hold an adult, who has no school plan, %s', async (_where, path, button) => {
    station.people.push({ id: 'pat', name: 'Pat', adult: true });
    signIn('pat');
    await open(path ?? `/chess/friends/${id}`);
    await press(button);
    expect(station.chess.get(id).guest).toMatchObject({ id: 'pat', name: 'Pat', visitor: false });
  });
});

describe('a game in the address', () => {
  it('asks a visitor for a name, seats them as a visitor, and a reload returns to the same seat', async () => {
    const { id } = await station.offer();
    const view = await open(`/chess/friends/${id}`);
    expect(screen.getByRole('button', { name: 'Play' }).disabled).toBe(true);
    await sayName('  Jo ');
    await answer(id, true);
    expect(joins()).toHaveLength(1);
    const { guest } = station.chess.get(id);
    expect(guest).toMatchObject({ name: 'Jo', visitor: true });
    expect(guest.id).toMatch(/^visitor-[\w-]{16,}$/);

    view.unmount();
    await open(`/chess/friends/${id}`);
    await act(async () => { await station.chess.move(id, { by: 'alex', ply: 0, from: 'e2', to: 'e4' }); });
    expect(screen.getByRole('status').textContent).toBe('Your move');
    fireEvent.click(square('e7'));
    await act(async () => { fireEvent.click(square('e5')); });
    expect(station.chess.get(id).moves.at(-1)).toMatchObject({ by: guest.id, san: 'e5' });
  });

  it('plays a signed-in person as themselves, by the name the house uses', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open(`/chess/friends/${id}`);
    expect(screen.queryByLabelText('What is your name?')).toBeNull();
    await press('Join');
    expect(station.chess.get(id).guest).toMatchObject({ id: 'robin', name: 'Robin', visitor: false });
  });

  it('joins nobody by being opened or reloaded', async () => {
    signIn('robin');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    (await open(`/chess/friends/${id}`)).unmount();
    await open(`/chess/friends/${id}`);
    await pass(30_000);
    expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy();
    expect(station.writes()).toEqual([]);
  });

  it('says why a visitor who gave a name could not join, and lets them try again', async () => {
    const { id } = await station.offer();
    await open(`/chess/friends/${id}`);
    station.down = true;
    await sayName('Jo');
    expect(screen.getByText("Couldn't join. Try again.")).toBeTruthy();
    station.down = false;
    await press('Try again');
    expect(station.chess.get(id).asking).toMatchObject([{ name: 'Jo' }]);
  });

  it('says that the game has started, over the board to watch', async () => {
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open(`/chess/friends/${id}`);
    station.onMessage(() => {});
    await station.chess.join(id, { player: { id: 'sam', name: 'Sam' } });
    await sayName('Jo');
    expect(screen.getByRole('alert').textContent).toBe('That game has already started.');
    expect(screen.getByRole('status').textContent).toBe("Alex's turn");
  });

  it('keeps a visitor in their seat when somebody signs in halfway', async () => {
    const { id } = await station.offer();
    await open(`/chess/friends/${id}`);
    await sayName('Jo');
    await answer(id, true);
    signIn('sam');
    await pass(0);
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('shows the game in the address, not the newest one of this player', async () => {
    signIn('robin');
    const older = await gameUnderWay(station.chess, { moves: [['e2', 'e4']] });
    await gameUnderWay(station.chess, { host: { id: 'sam', name: 'Sam' }, moves: [['d2', 'd4']] });
    await open(`/chess/friends/${older}`);
    expect(square('e4').getAttribute('aria-label')).toContain('wP');
    expect(square('d4').getAttribute('aria-label')).toBe('d4');
  });

  it('watches a game of other people without a word to the station', async () => {
    const id = await gameUnderWay(station.chess);
    await open(`/chess/friends/${id}`);
    await pass(60_000);
    expect(station.writes()).toEqual([]);
    expect(document.querySelectorAll('.watched-chess :is(a, button, input, [tabindex])')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'All games' }).getAttribute('href')).toBe('/chess/friends');
  });

  it('keeps a player at their board while the station has lost the game', async () => {
    signIn('robin');
    const id = await gameUnderWay(station.chess, { moves: [['e2', 'e4']] });
    await open(`/chess/friends/${id}`);
    const lost = station.chess.get(id);
    station.restart();
    await pass(60_000);
    expect(screen.getByRole('status').textContent).toBe('Your move');
    await act(async () => { await station.restore(lost); });
    fireEvent.click(square('e7'));
    await act(async () => { fireEvent.click(square('e5')); });
    expect(station.chess.get(id).moves).toHaveLength(2);
    station.restart();
    await pass(125_000);
    expect(screen.getByRole('status').textContent).toBe('This game is over');
  });

  it('shows a player how it ended, and Done goes back to the list', async () => {
    signIn('robin');
    const id = await gameUnderWay(station.chess);
    await open(`/chess/friends/${id}`);
    await act(async () => { await station.chess.resign(id, { by: 'alex' }); });
    expect(screen.getByRole('status').textContent).toBe('Alex resigned. You won!');
    await press('Done');
    expect(address()).toBe('/chess/friends');
  });

  it('says where the partner is only to the one who is not at the piano, and says the last move in words', async () => {
    signIn('alex');
    const id = await gameUnderWay(station.chess, { moves: [['e2', 'e4'], ['d7', 'd5'], ['e4', 'd5']] });
    const side = name => within(document.querySelector(`.chess-partner__half--${name}`));
    const view = await open(`/chess/friends/${id}`);
    expect(side('partner').getByText('Black')).toBeTruthy();
    expect(side('partner').getByText('Moved a pawn to d5')).toBeTruthy();
    expect(side('me').getByText('Took a pawn on d5 with a pawn')).toBeTruthy();
    view.unmount();
    signIn('robin');
    await open(`/chess/friends/${id}`);
    expect(side('partner').getByText('At the piano, White')).toBeTruthy();
    expect(side('partner').getByText('Took a pawn on d5 with a pawn')).toBeTruthy();
  });

  it('shows whoever offered the game that it is waiting', async () => {
    signIn('alex');
    const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
    await open(`/chess/friends/${id}`);
    expect(screen.getByRole('status').textContent).toBe('Waiting for a player');
  });
});

describe('a visitor asks the child at the piano first', () => {
  const asking = () => station.chess.get(id).asking.map(({ name }) => name);
  const status = () => screen.getByRole('status').textContent;
  let id;
  beforeEach(async () => { ({ id } = await station.offer()); });
  const ask = async () => {
    const view = await open(`/chess/friends/${id}`);
    await sayName('Jo');
    return view;
  };

  it('says whom it asks, keeps the request up while they wait, and opens the board on a yes', async () => {
    await ask();
    expect(status()).toBe('Asking Alex');
    expect(screen.getByText('Alex says yes or no at the piano.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Play|Join|Try again)$/ })).toBeNull();
    expect(square('e2')).toBeNull();
    await pass(60_000);
    expect(asking()).toEqual(['Jo']);
    await answer(id, true);
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
    await pass(1_000);
    expect(station.chess.get(id).state).toBe('playing');
    // The request became the seat: nothing took it back.
    expect(station.writes().filter(({ path }) => path.endsWith('/leave'))).toEqual([]);
  });

  it('says not this time after a no, also on the list, with no way to ask again', async () => {
    const view = await ask();
    await answer(id, false);
    expect(status()).toBe('Not this time');
    expect(screen.queryByRole('button', { name: /^(Play|Join|Try again|Cancel)$/ })).toBeNull();
    view.unmount();
    await open('/chess/friends');
    expect(screen.getByRole('listitem').textContent).toBe('Alex is waiting for a playerNot this time.');
    expect(screen.queryByRole('link', { name: 'Play' })).toBeNull();
  });

  it('stops asking on Cancel, and can ask again', async () => {
    await ask();
    await press('Cancel');
    expect(asking()).toEqual([]);
    expect(status()).toBe('Alex wants to play chess');
    await press('Join');
    expect(asking()).toEqual(['Jo']);
  });

  it.each([
    ['goes to the list', async () => { await follow('All games'); }],
    ['closes or reloads the page', async () => { await act(async () => { window.dispatchEvent(new Event('pagehide')); }); }],
  ])('stops asking when the visitor %s', async (_how, leave) => {
    await ask();
    await leave();
    await pass(10);
    expect(asking()).toEqual([]);
  });

  it('stops asking when somebody signs in on the page', async () => {
    await ask();
    signIn('robin');
    await pass(10);
    expect(asking()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy();
  });

  it('tells them that the game has started with somebody else, over the board to watch', async () => {
    await ask();
    await act(async () => { await station.chess.join(id, { player: { id: 'sam', name: 'Sam' } }); });
    expect(screen.getByRole('alert').textContent).toBe('The game has started with Sam. You can watch.');
    expect(status()).toBe("Alex's turn");
  });

  it('says so when the offer is called off, or lost with the station', async () => {
    const view = await ask();
    await act(async () => { await station.chess.leave(id, { by: 'alex' }); });
    expect(status()).toBe('The game was called off.');
    view.unmount();
    ({ id } = await station.offer());
    await open(`/chess/friends/${id}`);
    await press('Join');
    expect(status()).toBe('Asking Alex');
    station.restart();
    await pass(10_000);
    expect(status()).toBe(GONE);
  });

  it('says so when too many are asking already, and lets them try again', async () => {
    for (const name of ['a', 'b', 'c', 'd']) await station.chess.join(id, { player: { id: `visitor-${name}` } });
    await ask();
    expect(screen.getByText('Others are asking too. Try again in a minute.')).toBeTruthy();
    await act(async () => { await station.answer(id, false); });
    await press('Try again');
    expect(asking()).toContain('Jo');
  });

  it('says so when their request ran out while the page was cut off, and can ask again', async () => {
    await ask();
    station.down = true;
    await pass(35_000);
    station.down = false;
    await pass(5_000);
    expect(screen.getByText('Your request ran out. You can ask again.')).toBeTruthy();
    await press('Ask again');
    expect(status()).toBe('Asking Alex');
  });

  it.each(['from the list', 'from the name question'])('stops asking when they leave before the answer to Play: %s', async (where) => {
    if (where === 'from the list') sessionStorage.setItem('chess-friends:visitor', JSON.stringify({ id: 'visitor-1', name: 'Jo' }));
    let goOn;
    station.slowJoins = new Promise((resolve) => { goOn = resolve; });
    const view = await open(where === 'from the list' ? '/chess/friends' : `/chess/friends/${id}`);
    if (where === 'from the list') await press('Play'); else await sayName('Jo');
    expect(asking()).toEqual(['Jo']);
    view.unmount();
    goOn();
    await pass(10);
    expect(asking()).toEqual([]);
  });

  it('lets nobody else take back the request of somebody signed in from outside the household', async () => {
    station.outsiders.push('robin');
    signIn('robin');
    await open('/chess/friends');
    await press('Play');
    expect(asking()).toEqual(['Robin']);
    await station.chess.leave(id, { by: 'robin' });
    expect(asking()).toEqual(['Robin']);
    await press('Cancel');
    expect(asking()).toEqual([]);
  });

  /** A visitor who has played, and whom the piano offers the next game. */
  async function rematchOffered() {
    const view = await ask();
    await answer(id, true);
    await act(async () => { await station.chess.resign(id, { by: 'alex' }); });
    await press('Done');
    const next = await station.rematch(id);
    await pass(5_000);
    let goOn;
    station.slowJoins = new Promise((resolve) => { goOn = resolve; });
    return { view, next, goOn };
  }

  it('leaves the rematch when they are gone before the answer to Play', async () => {
    const { view, next, goOn } = await rematchOffered();
    await press('Play');
    expect(station.chess.get(next.id).state).toBe('playing');
    view.unmount();
    goOn();
    await pass(10);
    expect(station.chess.get(next.id)).toMatchObject({ state: 'ended', result: { reason: 'left' } });
  });

  it('keeps the rematch on a second tap on Play, when its row has become a game before the answer', async () => {
    const { view, next, goOn } = await rematchOffered();
    await press('Play');
    await pass(5_000);
    await follow('Play');
    expect(address()).toBe(`/chess/friends/${next.id}`);
    goOn();
    await pass(10);
    expect(station.chess.get(next.id).state).toBe('playing');
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
    view.unmount();
  });

  it('keeps the rematch whose board comes before the answer to Join', async () => {
    const { view, next, goOn } = await rematchOffered();
    view.unmount();
    await open(`/chess/friends/${next.id}`);
    await press('Join');
    await pass(5_000);
    goOn();
    await pass(10);
    expect(station.chess.get(next.id).state).toBe('playing');
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('plays the rematch that the piano offers without asking again', async () => {
    await ask();
    await answer(id, true);
    await act(async () => { await station.chess.resign(id, { by: 'alex' }); });
    await press('Done');
    const next = await station.rematch(id);
    await pass(5_000);
    await press('Play');
    expect(station.chess.get(next.id)).toMatchObject({ state: 'playing', guest: { name: 'Jo' } });
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('says so when nobody can answer', async () => {
    await station.chess.leave(id, { by: 'alex' });
    ({ id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } }));
    await ask();
    expect(screen.getByText("Visitors can't join this game.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Join|Try again)$/ })).toBeNull();
  });
});

describe('showing the game on a screen of the house', () => {
  const panel = () => screen.queryByRole('dialog', { name: 'Show on a screen' });
  const row = name => within(panel()).getByText(name).closest('li');
  const sent = () => station.writes().filter(({ path }) => path.endsWith('/screens')).map(({ body }) => body);
  let id;
  beforeEach(async () => {
    station.tvs = [{ id: 'den', name: 'Den TV' }, { id: 'attic', name: 'Attic TV' }];
    id = await gameUnderWay(station.chess);
  });
  const openPanel = async () => { await open(`/chess/friends/${id}`); await press('Show on a screen'); };

  it('names the screens, waits for the one that was pressed, and says when it shows the game', async () => {
    await openPanel();
    expect(within(panel()).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Den TVShow', 'Attic TVShow']);
    await press('Show on Den TV');
    expect(sent()).toEqual([{ screenId: 'den' }]);
    expect(row('Den TV').textContent).toContain('Opening');
    expect(within(row('Den TV')).queryByRole('button')).toBeNull();
    // Whoever goes back to the board still sees how it stands.
    fireEvent.mouseDown(document.body);
    await pass(300);
    expect(panel()).toBeNull();
    expect(screen.getByRole('button', { name: 'Opening Den TV' })).toBeTruthy();
    station.tvs[0].state = 'open';
    await pass(2_000);
    await press('On Den TV');
    expect(row('Den TV').textContent).toBe('Den TVShowing');
    expect(sent()).toHaveLength(1);
  });

  it('does not go back to an older answer that comes in after the press', async () => {
    await openPanel();
    let release;
    station.slowScreens = new Promise(done => { release = done; });
    await pass(2_000);
    station.slowScreens = null;
    await press('Show on Den TV');
    await act(async () => { release(); });
    await pass(0);
    expect(row('Den TV').textContent).toContain('Opening');
  });

  it('asks before it takes a screen that is in use', async () => {
    station.tvs[0].busy = true;
    await openPanel();
    await press('Show on Den TV');
    expect(within(row('Den TV')).getByRole('alert').textContent).toBe('This is in use. Replace it?');
    await press('Keep it');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent()).toEqual([{ screenId: 'den' }]);
    await press('Show on Den TV');
    await press('Replace');
    expect(sent().at(-1)).toEqual({ screenId: 'den', replace: true });
    expect(row('Den TV').textContent).toContain('Opening');
  });

  it('forgets the question when the list is closed', async () => {
    station.tvs[0].busy = true;
    await openPanel();
    await press('Show on Den TV');
    await press('Show on a screen');
    await pass(300);
    await press('Show on a screen');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says that a screen did not open, and lets it be tried again', async () => {
    await openPanel();
    await press('Show on Den TV');
    station.tvs[0].state = 'failed';
    await pass(2_000);
    expect(within(panel()).getByRole('alert').textContent).toBe("Den TV didn't open.");
    await press('Try Den TV again');
    expect(row('Den TV').textContent).toContain('Opening');
  });

  it('says so when the station cannot be asked', async () => {
    await openPanel();
    station.down = true;
    await press('Show on Den TV');
    expect(within(panel()).getByRole('alert').textContent).toBe("Den TV didn't open.");
    station.down = false;
    await press('Try Den TV again');
    expect(row('Den TV').textContent).toContain('Opening');
  });

  it('is there for a player and for whoever watches, and not without screens or a game to show', async () => {
    signIn('robin');
    const view = await open(`/chess/friends/${id}`);
    expect(screen.getByRole('button', { name: 'Show on a screen' })).toBeTruthy();
    await act(async () => { await station.chess.resign(id, { by: 'alex' }); });
    expect(screen.queryByRole('button', { name: 'Show on a screen' })).toBeNull();
    view.unmount();
    station.tvs = [];
    const other = await gameUnderWay(station.chess, { host: { id: 'kim', name: 'Kim' }, guest: { id: 'lee', name: 'Lee' } });
    await open(`/chess/friends/${other}`);
    expect(screen.queryByRole('button', { name: 'Show on a screen' })).toBeNull();
  });
});
