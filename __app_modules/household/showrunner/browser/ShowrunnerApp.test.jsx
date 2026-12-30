import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import ShowrunnerApp from './ShowrunnerApp.jsx';
import { KARAOKE_CLOSED, sampleLive, withNow } from './showFixture.js';
import { localToday, newTapId, performersOf } from './words.js';

const socket = vi.hoisted(() => ({ topic: null, notify: null }));
vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));
vi.mock('@/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, notify) => { socket.topic = topic; socket.notify = notify; },
}));
vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({ default: ({ onLogin }) => <button onClick={onLogin}>Sign-in form</button> }));

const http = status => Object.assign(new Error(`HTTP ${status}`), { status });
const network = () => Object.assign(new Error('Network error'), { transient: true });
const good = (live, status = 'on') => ({ ok: true, status, live });
const bad = (live, reason, code = 'X') => ({ ok: false, status: 'failed', code, reason, live });
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

let server;
/** `server.live`, `server.list` and `server.post(path, body)` answer the page. */
beforeEach(() => {
  server = { live: sampleLive(), list: { shows: [], openShowId: null }, down: null, post: vi.fn(async () => good(server.live)) };
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (server.down) throw server.down;
    if (method === 'POST') return server.post(path.split('/').at(-1), body);
    return path.endsWith('/live') ? server.live : server.list;
  });
});
afterEach(() => { vi.useRealTimers(); });

let where;
function Where() { where = useLocation(); return null; }
const mount = () => render(<MemoryRouter initialEntries={['/showrunner']}><ShowrunnerApp /><Where /></MemoryRouter>);
const button = name => screen.getByRole('button', { name });
const bar = () => within(screen.getByRole('contentinfo'));
const refetch = () => act(async () => { socket.notify({}); });
const lookAt = name => fireEvent.click(within(screen.getByRole('navigation', { name: 'Scenes' })).getByRole('button', { name }));
async function open() {
  mount();
  await screen.findByRole('navigation', { name: 'Scenes' });
}
/** A finger event with real coordinates; the test DOM's PointerEvent drops them. */
const finger = (target, type, clientX, clientY) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, detail: 1 }));
const posts = kind => server.post.mock.calls.filter(([path]) => path === kind).map(([, body]) => body);

describe('opening a show', () => {
  beforeEach(() => { server.live = { ...sampleLive(), show: null, sceneId: null, scenes: [], rooms: {} }; });

  it('always lets you pick the show, even when only one is dated today', async () => {
    server.list.shows = [{ id: 'a', title: 'Tonight', date: localToday(), sceneCount: 5, problems: [] }, { id: 'b', title: 'Old', date: '2020-01-01', sceneCount: 1, problems: [] }];
    server.post.mockImplementation(async () => { server.live = sampleLive(); return server.live; });
    mount();
    const tonight = await screen.findByRole('button', { name: /Tonight/ });
    expect(screen.getByRole('banner')).toHaveTextContent('Dayside Showtime');
    expect(screen.getByRole('main')).toContainElement(tonight);
    expect(button(/Old/)).toBeEnabled();
    expect(posts('open')).toEqual([]);
    fireEvent.click(tonight);
    await screen.findByRole('navigation', { name: 'Scenes' });
    expect(document.querySelector('.ds-chrome')).toBeNull();
    expect(button('All shows')).toBeVisible();
    expect(posts('open')).toEqual([{ showId: 'a' }]);
  });

  it('says what is wrong with a show, and still opens it', async () => {
    server.list.shows = [{ id: 'b', title: 'Old', date: '2020-01-01', sceneCount: 1, problems: [{ message: 'Unknown person' }] }];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Old/ }));
    await waitFor(() => expect(posts('open')).toEqual([{ showId: 'b' }]));
    expect(screen.getByText('1 thing to fix')).toBeInTheDocument();
  });

  it('asks before changing show or starting over', async () => {
    server.live = sampleLive();
    server.list.shows = [{ id: 'b', title: 'Other', date: '2020-01-01', sceneCount: 1, problems: [] }];
    server.post.mockImplementation(async () => server.live);
    await open();
    fireEvent.click(button('Show menu'));
    fireEvent.click(button('Start over'));
    expect(posts('open')).toEqual([]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(posts('open')).toEqual([{ showId: 'sample', restart: true }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(button('All shows'));
    fireEvent.click(await screen.findByRole('button', { name: /^Other/ }));
    expect(posts('open')).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open Other' }));
    await waitFor(() => expect(posts('open').at(-1)).toEqual({ showId: 'b' }));
  });
});

describe('looking and starting', () => {
  it('looks at another scene without sending anything, and holds its controls until Start scene', async () => {
    await open();
    lookAt(/Karaoke/);
    expect(server.post).not.toHaveBeenCalled();
    expect(button(/Jingle Bells/)).toBeDisabled();
    const start = button(/Start scene/);
    server.post.mockImplementation(async () => { server.live = { ...sampleLive(), sceneId: 'karaoke' }; return good(server.live); });
    fireEvent.click(start);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Start scene/ })).toBeNull());
    expect(posts('scene')).toEqual([{ sceneId: 'karaoke', tapId: expect.any(String) }]);
    expect(button(/Jingle Bells/)).toBeEnabled();
  });

  it('swipes to the next scene, and a drag never presses the button under it', async () => {
    await open();
    const target = screen.getAllByRole('button', { name: 'Open music' })[1];
    const drag = (x, y) => {
      finger(target, 'pointerdown', 200, 300);
      finger(target, 'pointermove', 200 + x, 300 + y);
      finger(target, 'pointerup', 200 + x, 300 + y);
      finger(target, 'click', 200 + x, 300 + y);
    };
    drag(0, 40);
    expect(server.post).not.toHaveBeenCalled();
    drag(-120, 5);
    expect(server.post).not.toHaveBeenCalled();
    expect(button(/Start scene/)).toBeInTheDocument();
  });

  it('presses on a real touch', async () => {
    await open();
    const target = screen.getAllByRole('button', { name: 'Open music' })[1];
    finger(target, 'pointerdown', 200, 300);
    finger(target, 'pointerup', 203, 301);
    await act(async () => { finger(target, 'click', 203, 301); });
    expect(posts('trigger')).toEqual([{ sceneId: 'concert', triggerId: 'p1.open', tapId: expect.any(String) }]);
  });

  it('keeps the next step of the live scene in reach while another scene is viewed', async () => {
    await open();
    lookAt(/Film/);
    await act(async () => { fireEvent.click(bar().getByRole('button', { name: /Next: Announce/ })); });
    expect(posts('trigger')).toEqual([{ sceneId: 'concert', triggerId: 'p1.announce', tapId: expect.any(String) }]);
  });
});

describe('taps', () => {
  const next = () => bar().getByRole('button', { name: /^Next: Announce/ });

  it('says Sending… at once and ignores more taps until the answer', async () => {
    const answer = deferred();
    server.post.mockImplementation(() => answer.promise);
    await open();
    fireEvent.click(next());
    fireEvent.click(next());
    expect(posts('trigger')).toHaveLength(1);
    expect(next()).toHaveTextContent('Sending…');
    await act(async () => { answer.resolve(good(withNow('piano', { sceneId: 'concert', triggerId: 'p1.announce', kind: 'announce', title: 'Robin' }))); });
    expect(next()).toHaveTextContent('On');
  });

  it('says Sent, never On, when the screen could not confirm', async () => {
    server.post.mockImplementation(async () => good(withNow('piano', { sceneId: 'concert', triggerId: 'p1.announce', kind: 'announce', title: 'Robin', status: 'sent' }), 'sent'));
    await open();
    await act(async () => { fireEvent.click(next()); });
    expect(next()).toHaveTextContent('Sent');
    expect(bar().queryByText('On')).toBeNull();
  });

  it('retries with the same tap id after a lost connection', async () => {
    server.post.mockRejectedValueOnce(network());
    await open();
    await act(async () => { fireEvent.click(next()); });
    await waitFor(() => expect(next()).toHaveTextContent('Retry'));
    await waitFor(() => expect(next()).toBeEnabled());
    await act(async () => { fireEvent.click(next()); });
    const [first, second] = posts('trigger');
    expect(second.tapId).toBe(first.tapId);
  });

  it('retries with a new tap id after a real failure, and shows the whole reason', async () => {
    server.live = { ...sampleLive(), sceneId: 'karaoke' };
    server.post.mockImplementationOnce(async () => bad(server.live, KARAOKE_CLOSED, 'KARAOKE_CLOSED'));
    await open();
    await act(async () => { fireEvent.click(button(/Joy to the World/)); });
    expect(screen.getByRole('alert')).toHaveTextContent(KARAOKE_CLOSED);
    expect(button(/Joy to the World/)).toHaveTextContent('Retry');
    await act(async () => { fireEvent.click(button(/Joy to the World/)); });
    const [first, second] = posts('trigger');
    expect(second.tapId).not.toBe(first.tapId);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('drops a lost-connection failure when its screen has come on after all', async () => {
    server.post.mockRejectedValueOnce(network());
    await open();
    await act(async () => { fireEvent.click(next()); });
    server.live = withNow('piano', { sceneId: 'concert', triggerId: 'p1.announce', kind: 'announce', title: 'Robin' });
    await refetch();
    await waitFor(() => expect(next()).toHaveTextContent('On'));
  });

  it('shows a tap the server is still working on after a reload, and does not send it twice', async () => {
    server.live = sampleLive({ inFlight: [{ tapId: 'old', sceneId: 'concert', triggerId: 'p1.announce', startedAt: 'x' }] });
    await open();
    expect(next()).toHaveTextContent('Sending…');
    fireEvent.click(next());
    expect(server.post).not.toHaveBeenCalled();
  });

  it('disables a trigger with a problem and says why', async () => {
    server.live.scenes[0].triggers[3].problem = 'The music for Robin is missing.';
    await open();
    expect(screen.getAllByRole('button', { name: 'Announce' })[1]).toBeDisabled();
    expect(next()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('The music for Robin is missing.');
  });

  it('does not call a tap failed when a later tap took its place', async () => {
    server.live = { ...sampleLive(), sceneId: 'karaoke' };
    const first = deferred();
    server.post.mockImplementationOnce(() => first.promise);
    await open();
    fireEvent.click(button(/Joy to the World/));
    await act(async () => { fireEvent.click(button(/Silver Bells/)); });
    await act(async () => { first.resolve(bad(server.live, 'A newer tap took its place.', 'SUPERSEDED')); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button(/Joy to the World/)).not.toHaveTextContent('Retry');
  });

  it("says a broken scene's problem once, not on every card", async () => {
    server.live.problems = [{ scene: 'concert', trigger: null, message: 'There is no room called “den”.' }];
    server.live.scenes[0].triggers.forEach(item => { item.problem = 'There is no room called “den”.'; });
    await open();
    expect(screen.getAllByText('There is no room called “den”.')).toHaveLength(1);
  });

  it('makes a tap id over plain http, where randomUUID is missing', () => {
    vi.stubGlobal('crypto', { getRandomValues: bytes => bytes.map(() => Math.floor(Math.random() * 256)) });
    const ids = [newTapId(), newTapId()];
    vi.unstubAllGlobals();
    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe('connection and access', () => {
  it('keeps the last state, stops all commands and says so when home is out of reach', async () => {
    await open();
    expect(socket.topic).toBe('showrunner');
    server.down = network();
    await refetch();
    expect(await screen.findByText("Can't reach home. Trying again.")).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Robin' })).toBeInTheDocument();
    screen.getAllByRole('button', { name: 'Announce' }).forEach(item => expect(item).toBeDisabled());
    server.down = null;
    await refetch();
    await waitFor(() => expect(screen.queryByText("Can't reach home. Trying again.")).toBeNull());
  });

  it('polls every 4 seconds', async () => {
    vi.useFakeTimers();
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    const before = DaysideAPI.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(DaysideAPI.mock.calls.length).toBe(before + 1);
  });

  it('does not let a slow read put back the state from before a tap', async () => {
    await open();
    const slow = deferred();
    const answered = withNow('piano', { sceneId: 'concert', triggerId: 'p1.announce', kind: 'announce', title: 'Robin' });
    DaysideAPI.mockImplementationOnce(() => slow.promise);
    await refetch();
    server.live = answered;
    server.post.mockImplementation(async () => good(answered));
    await act(async () => { fireEvent.click(bar().getByRole('button', { name: /^Next/ })); });
    await act(async () => { slow.resolve(sampleLive()); });
    expect(bar().getByRole('button', { name: /^Next/ })).toHaveTextContent('On');
  });

  it('asks for sign-in on 401 and carries on after it', async () => {
    server.down = http(401);
    mount();
    expect(await screen.findByText('Sign in to run the show')).toBeInTheDocument();
    server.down = null;
    await act(async () => { fireEvent.click(button('Sign-in form')); });
    expect(await screen.findByRole('navigation', { name: 'Scenes' })).toBeInTheDocument();
  });

  it('in the phone app a refused read or tap shows no form and does not say that home is away', async () => {
    window.dayside = { deviceId: 'phone' };
    try {
      await open();
      server.down = http(401);
      await refetch();
      await act(async () => { fireEvent.click(bar().getByRole('button', { name: /^Next/ })); });
      expect(await screen.findAllByText('This phone isn’t signed in yet. Try again.')).not.toHaveLength(0);
      expect(screen.queryByText(/reach home/)).toBeNull();
      expect(screen.queryByText('Sign-in form')).toBeNull();
      expect(screen.getByRole('navigation', { name: 'Scenes' })).toBeInTheDocument();
      server.down = null;
      await act(async () => { fireEvent.click(bar().getByRole('button', { name: /^Next/ })); });
      expect(server.post).toHaveBeenCalledTimes(1);
    } finally { delete window.dayside; }
  });

  it('turns away anyone who may not run a show', async () => {
    server.down = http(403);
    mount();
    expect(await screen.findByText('Only an admin can run a show.')).toBeInTheDocument();
  });
});

describe('running items', () => {
  it('stops a song with one tap', async () => {
    server.live = withNow('piano', { sceneId: 'karaoke', triggerId: 'play.sample:4', kind: 'play', title: 'Carol of the Bells' }, { sceneId: 'karaoke' });
    await open();
    await act(async () => { fireEvent.click(bar().getByRole('button', { name: 'Stop' })); });
    expect(posts('control')).toEqual([{ sceneId: 'karaoke', action: 'rest', tapId: expect.any(String) }]);
  });

  it('asks for a second tap before it stops a film', async () => {
    server.live = withNow('living', { sceneId: 'film', triggerId: 'play', kind: 'play', title: 'The Winter Train' }, { sceneId: 'film' });
    server.live.rooms.living.media = { state: 'paused', position: 600, duration: 5160 };
    await open();
    expect(screen.getByText('1 h 16 min left')).toBeInTheDocument();
    fireEvent.click(bar().getByRole('button', { name: 'Stop' }));
    expect(server.post).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(bar().getByRole('button', { name: 'Tap to stop' })); });
    expect(posts('control')[0].action).toBe('rest');
    await act(async () => { fireEvent.click(button('Play')); });
    expect(posts('control')[1].action).toBe('play');
  });

  it('shows a room left behind only while something there still has to be stopped', async () => {
    server.live = withNow('living', { sceneId: 'film', triggerId: 'play', kind: 'play', title: 'The Winter Train' }, { sceneId: 'film' });
    server.live.rooms.piano.now = { sceneId: 'concert', triggerId: null, kind: 'rest', title: 'Resting card', since: 'x', status: 'on' };
    await open();
    expect(bar().queryByText('Resting card')).toBeNull();
    server.live = structuredClone(server.live);
    Object.assign(server.live.rooms.piano.now, { triggerId: 'p1.open', kind: 'open', title: 'Silent Night' });
    await refetch();
    expect(await bar().findByText('Silent Night')).toBeInTheDocument();
    expect(bar().getAllByRole('button', { name: 'Stop' })).toHaveLength(2);
  });

  it('puts up the title card, the background or a black screen in the live scene only', async () => {
    server.live.show.hasTitleCard = true;
    await open();
    fireEvent.click(button('Black screen'));
    await waitFor(() => expect(posts('control')).toEqual([expect.objectContaining({ sceneId: 'concert', action: 'black' })]));
    fireEvent.click(button('Title card'));
    await waitFor(() => expect(posts('control').at(-1)).toMatchObject({ action: 'title' }));
    fireEvent.click(button('Background'));
    await waitFor(() => expect(posts('control').at(-1)).toMatchObject({ action: 'background' }));
    lookAt(/Karaoke/);
    expect(screen.queryByRole('button', { name: 'Black screen' })).toBeNull();
  });

  it('gives the game its remote only once it is open', async () => {
    server.live = sampleLive({ sceneId: 'games' });
    await open();
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull();
    server.live = withNow('living', { sceneId: 'games', triggerId: 'start', kind: 'start', title: 'Charades', status: 'sent' }, { sceneId: 'games' });
    await refetch();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'OK' })); });
    expect(posts('control')).toEqual([{ sceneId: 'games', action: 'select', tapId: expect.any(String) }]);
    expect(bar().getByRole('button', { name: 'End game' })).toBeEnabled();
  });

  it('sends the last volume asked for while one is on its way', async () => {
    server.live = sampleLive({ sceneId: 'present' });
    const first = deferred();
    server.post.mockImplementationOnce(() => first.promise);
    await open();
    fireEvent.click(button('Volume up'));
    fireEvent.click(button('Volume up'));
    fireEvent.click(button('Volume up'));
    expect(posts('control')).toHaveLength(1);
    await act(async () => { first.resolve(good(server.live)); });
    await waitFor(() => expect(posts('control').map(body => body.value)).toEqual([40, 50]));
  });

  it('searches a long board', async () => {
    server.live = sampleLive({ sceneId: 'karaoke' });
    await open();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'frosty' } });
    expect(button(/Frosty/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Joy to the World/ })).toBeNull();
  });
});

describe('lost answers, stopping early and quick presses', () => {
  const filmStarting = { inFlight: [{ tapId: 'other', sceneId: 'film', triggerId: 'play', startedAt: 'x' }] };
  const stop = name => bar().getByRole('button', { name });

  it('names what is starting and stops it with one tap, before anything is on', async () => {
    server.live = sampleLive({ sceneId: 'film', ...filmStarting });
    await open();
    expect(bar().getAllByText('The Winter Train')[0]).toBeInTheDocument();
    await act(async () => { fireEvent.click(stop('Stop')); });
    expect(posts('control')).toEqual([{ sceneId: 'film', action: 'rest', tapId: expect.any(String) }]);
  });

  it('stops an item this page is still sending, over a resting picture', async () => {
    server.live = withNow('living', { sceneId: 'film', triggerId: null, kind: 'rest', title: 'Resting picture' }, { sceneId: 'film' });
    const play = deferred();
    server.post.mockImplementationOnce(() => play.promise);
    await open();
    expect(bar().queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.click(button('Play'));
    await act(async () => { fireEvent.click(stop('Stop')); });
    expect(posts('control')).toHaveLength(1);
    await act(async () => { play.resolve(bad(server.live, 'A newer tap took its place.', 'SUPERSEDED')); });
    expect(bar().queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('keeps Stop after a start that could not be confirmed, and Retry when that Stop fails', async () => {
    server.live = sampleLive({ sceneId: 'film' });
    server.post.mockImplementationOnce(async () => bad(server.live, 'The TV did not confirm.'));
    await open();
    await act(async () => { fireEvent.click(button('Play')); });
    server.post.mockImplementationOnce(async () => bad(server.live, 'The TV did not answer.'));
    await act(async () => { fireEvent.click(stop('Stop')); });
    expect(screen.getByText('The TV did not answer.')).toBeInTheDocument();
    await act(async () => { fireEvent.click(stop('Stop: Retry')); });
    expect(posts('control')).toHaveLength(2);
  });

  it('needs only one tap to retry a Stop that failed on a running film', async () => {
    server.live = withNow('living', { sceneId: 'film', triggerId: 'play', kind: 'play', title: 'The Winter Train' }, { sceneId: 'film' });
    server.post.mockImplementationOnce(async () => bad(server.live, 'The TV did not answer.'));
    await open();
    fireEvent.click(stop('Stop'));
    await act(async () => { fireEvent.click(stop('Tap to stop')); });
    await act(async () => { fireEvent.click(stop('Stop: Retry')); });
    expect(posts('control')).toHaveLength(2);
  });

  async function openGame() {
    server.live = withNow('living', { sceneId: 'games', triggerId: 'start', kind: 'start', title: 'Charades' }, { sceneId: 'games' });
    await open();
  }

  it('sends quick remote presses one after another, in order, with at most five waiting', async () => {
    const answers = [];
    server.post.mockImplementation(() => { const answer = deferred(); answers.push(answer); return answer.promise; });
    await openGame();
    ['Right', 'Right', 'Down', 'OK', 'Left', 'Up', 'Back', 'Back'].forEach(name => fireEvent.click(button(name)));
    expect(posts('control')).toHaveLength(1);
    for (let index = 0; index < 6; index += 1) await act(async () => { answers[index].resolve(good(server.live)); });
    expect(posts('control').map(body => body.action)).toEqual(['right', 'right', 'down', 'select', 'left', 'up']);
    expect(new Set(posts('control').map(body => body.tapId)).size).toBe(6);
  });

  it('forgets waiting presses when one fails, when the game is ended and when the scene changes', async () => {
    await openGame();
    const press = async answer => {
      server.post.mockClear();
      const first = deferred();
      server.post.mockImplementationOnce(() => first.promise);
      fireEvent.click(button('Right'));
      fireEvent.click(button('Down'));
      await answer(first);
      return posts('control').map(body => body.action);
    };
    expect(await press(first => act(async () => { first.resolve(bad(server.live, 'No answer.')); }))).toEqual(['right']);
    expect(await press(async first => {
      await act(async () => { fireEvent.click(stop('End game')); });
      await act(async () => { first.resolve(good(server.live)); });
    })).toEqual(['right', 'rest']);
    expect(await press(async first => {
      await act(async () => { first.resolve(good(sampleLive({ sceneId: 'film' }))); });
    })).toEqual(['right']);
  });

  it('counts a scene start with a lost answer as done once that scene is live', async () => {
    server.post.mockImplementationOnce(async () => { throw network(); });
    await open();
    lookAt(/Karaoke/);
    await act(async () => { fireEvent.click(button(/Start scene/)); });
    server.live = sampleLive({ sceneId: 'karaoke' });
    await refetch();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Start scene/ })).toBeNull());
    expect(screen.queryByText("Didn't work")).toBeNull();
    lookAt(/Concert/);
    server.live = sampleLive({ sceneId: 'concert' });
    await refetch();
    lookAt(/Karaoke/);
    expect(button(/^Start scene/)).toHaveTextContent('Start scene');
  });

  it('shows a tap with a lost answer as sending while the server still works on it', async () => {
    server.post.mockImplementationOnce(async (path, { tapId }) => {
      server.live = sampleLive({ inFlight: [{ tapId, sceneId: 'concert', triggerId: 'p1.announce', startedAt: 'x' }] });
      throw network();
    });
    await open();
    const next = () => bar().getByRole('button', { name: /^Next: Announce/ });
    await act(async () => { fireEvent.click(next()); });
    await waitFor(() => expect(next()).toHaveTextContent('Sending…'));
    server.live = sampleLive();
    await refetch();
    await waitFor(() => expect(next()).toHaveTextContent('Retry'));
  });

  it('shows a scene start with a lost answer as sending while the server still works on it', async () => {
    server.post.mockImplementationOnce(async (path, { tapId }) => {
      server.live = sampleLive({ inFlight: [{ tapId, sceneId: 'karaoke', triggerId: null, startedAt: 'x' }] });
      throw network();
    });
    await open();
    lookAt(/Karaoke/);
    await act(async () => { fireEvent.click(button(/Start scene/)); });
    await waitFor(() => expect(button(/Start scene/)).toHaveTextContent('Sending…'));
  });

  it('keeps the sign-in form open while the server goes on refusing this person', async () => {
    server.down = http(403);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in as an admin' }));
    await refetch();
    expect(button('Sign-in form')).toBeInTheDocument();
    await act(async () => { fireEvent.click(button('Sign-in form')); });
    expect(await screen.findByText('Only an admin can run a show.')).toBeInTheDocument();
  });

  it('never sends an old volume again', async () => {
    server.live = sampleLive({ sceneId: 'present' });
    await open();
    await act(async () => { fireEvent.click(button('Volume up')); });
    await act(async () => { fireEvent.keyUp(screen.getByRole('slider'), { key: 'Tab' }); });
    expect(posts('control').map(body => body.value)).toEqual([40]);
  });
});

it('groups performer steps and marks who is done', () => {
  const performers = performersOf(sampleLive().scenes[0]);
  expect(performers.map(({ name, piece, done }) => [name, piece, done])[0]).toEqual(['Sam', 'Jingle Bells', true]);
  expect(performers[1].done).toBe(false);
});

describe('rooms', () => {
  it('says which room every scene uses, on the strip and on Start, before anything is started', async () => {
    const live = sampleLive({ sceneId: null });
    Object.assign(live.scenes[2], { room: 'living', rooms: ['piano', 'living'] });
    server.live = live;
    await open();
    const strip = within(screen.getByRole('navigation', { name: 'Scenes' }));
    expect(strip.getByRole('button', { name: /Karaoke/ })).toHaveTextContent('Piano');
    expect(strip.getByRole('button', { name: /Party games/ })).toHaveTextContent('Living room');
    lookAt(/Open one present/);
    expect(button(/Start scene/)).toHaveTextContent('Open one present, Living room and Piano');
    expect(screen.getByRole('main')).toHaveTextContent('Sound in Living room');
  });

  it('marks a next scene that moves to another room, and not one that stays', async () => {
    server.live = sampleLive({ sceneId: 'karaoke' });
    await open();
    expect(bar().getByText('Moves to Living room')).toBeInTheDocument();
    server.live = sampleLive({ sceneId: 'games' });
    server.live.scenes[3].next = null;
    await refetch();
    expect(bar().queryByText(/oves to/)).toBeNull();
    expect(bar().getByText('Living room', { selector: '.sr-after span' })).toBeInTheDocument();
  });

  it('starts a scene in another room, or in both, and moves the live one', async () => {
    await open();
    lookAt(/Open one present/);
    fireEvent.click(button('Change room'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Both rooms.*Sound in Living room/ }));
    await waitFor(() => expect(posts('scene')).toEqual([{ sceneId: 'present', rooms: ['living', 'piano'], tapId: expect.any(String) }]));
    server.live = sampleLive({ sceneId: 'present' });
    await refetch();
    fireEvent.click(await screen.findByRole('button', { name: 'Change room' }));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByRole('button', { name: 'Living room (now)' })).toBeDisabled();
    fireEvent.click(sheet.getByRole('button', { name: 'Piano' }));
    await waitFor(() => expect(posts('scene').at(-1)).toMatchObject({ sceneId: 'present', rooms: ['piano'] }));
  });

  it('offers no other room when there is none, and says when a scene has no music', async () => {
    server.live = sampleLive({ sceneId: 'present' });
    server.live.scenes[2].music = false;
    await open();
    expect(screen.getByText('This scene has no music.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pause music/ })).toBeNull();
    lookAt(/Party games/);
    expect(screen.queryByRole('button', { name: 'Change room' })).toBeNull();
  });
});

describe('hosting a game', () => {
  const running = (game) => {
    const live = withNow('living', { sceneId: 'games', triggerId: 'start', kind: 'start', title: 'Charades' }, { sceneId: 'games' });
    live.rooms.living.game = game;
    return live;
  };
  const host = '/party-games/host/s%3A1?back=show';

  it('takes the phone that started the game to its host controls, without a scan', async () => {
    server.live = sampleLive({ sceneId: 'games' });
    server.post.mockImplementation(async () => { server.live = running(null); return good(server.live); });
    await open();
    await act(async () => { fireEvent.click(button('Start game')); });
    expect(where.pathname).toBe('/showrunner');
    server.live = running({ sessionId: 's:1', title: 'Charades' });
    await refetch();
    await waitFor(() => expect(where.pathname + where.search).toBe(host));
  });

  it('only offers them to a phone that did not start it, or that came back', async () => {
    server.live = running({ sessionId: 's:1', title: 'Charades' });
    await open();
    expect(where.pathname).toBe('/showrunner');
    fireEvent.click(button('Host controls'));
    expect(where.pathname + where.search).toBe(host);
  });
});

it('ends the show after asking, and shows the list', async () => {
  server.list.shows = [{ id: 'b', title: 'Other', date: '2020-01-01', sceneCount: 1, problems: [] }];
  server.post.mockImplementation(async () => { server.live = { ...sampleLive(), show: null, sceneId: null, scenes: [], rooms: {} }; return server.live; });
  await open();
  fireEvent.click(button('Show menu'));
  fireEvent.click(button('End show'));
  expect(server.post).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End show' }));
  expect(await screen.findByRole('button', { name: /Other/ })).toBeInTheDocument();
  expect(posts('end')).toHaveLength(1);
});

describe('Showtime', () => {
  it('resumes without reopening the show and returns to Shows without ending it', async () => {
    render(<MemoryRouter initialEntries={['/showtime']}><ShowrunnerApp /><Where /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Resume/ }));
    await screen.findByRole('navigation', { name: 'Scenes' });
    expect(document.querySelector('.ds-chrome')).toBeNull();
    fireEvent.click(button('All shows'));
    await screen.findByRole('heading', { name: 'Shows' });
    expect(where.search).toBe('?tab=shows');
    expect(server.post).not.toHaveBeenCalled();
  });

  it('refreshes immediately when the phone comes online', async () => {
    await open();
    server.down = network();
    await refetch();
    server.down = null;
    await act(async () => window.dispatchEvent(new Event('online')));
    expect(screen.queryByText("Can't reach home. Trying again.")).toBeNull();
  });
});
