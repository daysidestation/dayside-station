import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcquireTarget } from '../../../../../__capabilities/presentation/server/public.mjs';
import { TargetGateway } from './TargetGateway.mjs';
import { ShowrunnerNotFound, ShowrunnerService } from './ShowrunnerService.mjs';
import { ShowContent } from './ShowContent.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const clock = { now: () => Date.now(), wait };
const scheduler = {
  every: (ms, task) => { const timer = setInterval(task, ms); return () => clearInterval(timer); },
  withDeadline: (work, { milliseconds }) => Promise.race([work, wait(milliseconds).then(() => { throw new Error('late'); })]),
};
const file = () => ({
  title: 'Winter show', date: '2026-12-24',
  rooms: { piano: { label: 'Piano', device: 'piano-tablet', kind: 'piano' }, hall: { label: 'Hall', device: 'hall-tv', kind: 'screen', rest: 'art:winter' } },
  scenes: [
    { id: 'concert', title: 'Concert', type: 'performers', room: 'piano', performers: [{ person: 'test-learner', piece: 'Jingle Bells', content: 'files:a.musicxml' }] },
    { id: 'songs', title: 'Karaoke', type: 'board', room: 'piano', source: 'plex:1', player: 'karaoke' },
    { id: 'dinner', title: 'Dinner', type: 'ambient', room: 'hall', look: 'art:dinner' },
    { id: 'film', title: 'Film', type: 'feature', room: 'hall', content: 'plex:9', after: 'art:late' },
    { id: 'talk', title: 'Talk', type: 'ambient', note: 'Sit down' },
  ],
});
const on = { ok: true, status: 'on' };
const no = { ok: false, status: 'failed', code: 'DEVICE_OFFLINE', reason: 'The hall TV is not answering. Is it on?' };

beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-24T18:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

function gateway() {
  const screen = { online: true, state: 'idle', content: null };
  return {
    screen, app: vi.fn(() => undefined), usedElsewhere: vi.fn(() => false), layUnder: vi.fn(async () => {}), leave: vi.fn(async () => on), release: vi.fn(), rest: vi.fn(async () => on), settle: vi.fn(async () => on), run: vi.fn(async () => on), control: vi.fn(async () => on), card: vi.fn(async () => on),
    observe: () => screen, status: () => ({ online: true, message: null, volume: null, media: null }),
  };
}

function home({ saved = null, shows = { winter: { raw: file() } } } = {}) {
  const disk = { state: saved, writes: 0 }, gateways = { piano: gateway(), screen: gateway() }, publish = vi.fn();
  const catalog = {
    resolve: async (ref) => ({ source: 'plex', localId: ref }), findItem: vi.fn(async (_r, ref) => ({ item: { id: ref, title: 'The Film', thumbnail: '/f.jpg', duration: 5000 }, presence: 'found' })),
    resolvePlayables: vi.fn(async () => [{ id: 'plex:12', title: 'White', thumbnail: '/w.jpg', duration: 100 }, { id: 'plex:11', title: 'Blue' }]),
  };
  const content = new ShowContent({ catalog, looks: { getPreset: async () => ({ kind: 'found', value: {} }) }, clock, scheduler, logger });
  const make = () => new ShowrunnerService({
    presentation: new AcquireTarget({ gateway: new TargetGateway(gateways, logger), resolveTarget: id => id, clock, logger }),
    store: { listShows: () => Object.keys(shows), readShow: (id) => shows[id] ?? null, readState: () => structuredClone(disk.state), writeState: (state) => { disk.state = structuredClone(state); disk.writes += 1; } },
    content, gateways, people: (id) => (id === 'test-learner' ? { id, name: 'Test Learner' } : null), deviceKnown: () => true, clock, scheduler, publish, logger,
  });
  let taps = 0;
  const service = make();
  const ask = (method, body) => service[method]({ tapId: `t${++taps}`, operatorId: 'test-parent', ...body });
  return { service, make, disk, shows, gateways, publish, catalog,
    scene: (sceneId, more) => ask('startScene', { sceneId, ...more }), fire: (sceneId, triggerId, more) => ask('fire', { sceneId, triggerId, ...more }),
    control: (sceneId, action, more) => ask('control', { sceneId, action, ...more }) };
}
const callsOf = (port, key) => port.mock.calls.map(([, options]) => options[key]);
const flush = () => vi.advanceTimersByTimeAsync(0);
/** A gateway call that answers when told to. */
function held(port) {
  let answer;
  port.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  return (value = on) => answer(value);
}

describe('running a show', () => {
  it('lists shows, and answers with nothing open', async () => {
    const h = home({ shows: { winter: { raw: file() }, torn: { error: 'unreadable' } } });
    expect(h.service.list()).toMatchObject({ openShowId: null, shows: [{ id: 'winter', sceneCount: 5, problems: [] }, { id: 'torn', sceneCount: 0, problems: [{ scene: null }] }] });
    expect(await h.service.live()).toEqual({ show: null, problems: [], revision: 0, sceneId: null, scenes: [], rooms: {}, inFlight: [] });
    expect(await h.scene('concert')).toMatchObject({ ok: false, code: 'NO_SHOW' });
    await expect(h.service.open('nothing')).rejects.toThrow(ShowrunnerNotFound);
    expect(home({ shows: {} }).service.list()).toEqual({ shows: [], openShowId: null });
  });

  it('opens without touching a screen, and serves the board sorted by title', async () => {
    const h = home();
    const live = await h.service.open('winter');
    expect(live).toMatchObject({ show: { id: 'winter', title: 'Winter show', date: '2026-12-24' }, sceneId: null, problems: [] });
    expect(live.scenes[1].triggers.map((t) => t.title)).toEqual(['Blue', 'White']);
    expect(live.scenes[0].next).toBe('p0.announce');
    expect(live.scenes[0].triggers[0]).toEqual({ id: 'p0.announce', kind: 'announce', label: 'Announce', title: 'Jingle Bells', person: { id: 'test-learner', name: 'Test Learner' }, image: null, duration: null, doneAt: null, problem: null });
    expect(h.gateways.piano.rest).not.toHaveBeenCalled();
    expect(h.gateways.screen.rest).not.toHaveBeenCalled();
  });

  it('starts a scene with its resting look, then settles the room it left', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('concert');
    h.gateways.piano.settle.mockResolvedValueOnce(no);
    const result = await h.scene('dinner');
    expect(result).toMatchObject({ ok: true, status: 'on', live: { sceneId: 'dinner', rooms: { hall: { now: { sceneId: 'dinner', triggerId: 'look', kind: 'look', status: 'on' } } } } });
    expect(result.live.scenes[2].triggers[0].doneAt).toBeTruthy();
    expect(callsOf(h.gateways.screen.rest, 'look')).toEqual(['art:dinner']);
    await flush();
    expect(h.gateways.piano.settle).toHaveBeenCalledTimes(1);
    expect((await h.service.live()).rooms.piano.message).toMatch('did not go back');
    await h.scene('film');
    await flush();
    expect(h.gateways.screen.settle).not.toHaveBeenCalled(); // the same room
  });

  it('Stop in an ambient scene goes back to its own look; the room it leaves goes to the room’s', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('dinner');
    expect((await h.control('dinner', 'rest')).live.rooms.hall.now).toMatchObject({ kind: 'look', triggerId: 'look' });
    expect(callsOf(h.gateways.screen.rest, 'look')).toEqual(['art:dinner', 'art:dinner']);
    await h.scene('concert');
    await flush();
    expect(callsOf(h.gateways.screen.settle, 'look')).toEqual(['art:winter']);
    expect((await h.service.live()).rooms.hall.now.kind).toBe('rest');
  });

  it('makes no sound in the room it leaves, and leaves what somebody else has put on there alone', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('film');
    await h.scene('concert');
    await flush();
    expect(callsOf(h.gateways.screen.settle, 'silent')).toEqual([true]);
    await h.scene('film');
    h.gateways.screen.usedElsewhere.mockReturnValue(true);
    await h.scene('concert');
    await flush();
    expect(h.gateways.screen.usedElsewhere).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'hall' }),
      expect.objectContaining({ looks: expect.arrayContaining(['art:winter', 'art:dinner', 'art:late']) }));
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    expect((await h.service.live()).rooms.hall.now).toBeNull();
  });

  it('gives the piano its screen back when another show opens or this one starts over', async () => {
    const h = home();
    await h.service.open('winter');
    await h.service.open('winter', { restart: true });
    expect(h.gateways.piano.release).not.toHaveBeenCalled();
    await h.scene('concert');
    await h.service.open('winter');
    expect(h.gateways.piano.release).not.toHaveBeenCalled();
    await h.make().open('winter', { restart: true }); // also right after a server restart
    expect(h.gateways.piano.release).toHaveBeenCalledTimes(1);
  });

  it('stays where it was when the new room does not answer, and writes nothing', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('concert');
    const writes = h.disk.writes;
    h.gateways.screen.rest.mockResolvedValueOnce(no);
    expect(await h.scene('dinner')).toMatchObject({ ok: false, status: 'failed', reason: no.reason, live: { sceneId: 'concert' } });
    expect(h.disk.writes).toBe(writes);
    expect(h.gateways.piano.settle).not.toHaveBeenCalled();
  });

  it('starts a scene that has no screen', async () => {
    const h = home();
    await h.service.open('winter');
    expect(await h.scene('talk')).toMatchObject({ ok: true, live: { sceneId: 'talk' } });
  });

  it('marks a trigger done once its screen has taken it, and only then', async () => {
    const h = home();
    await h.service.open('winter');
    expect(await h.fire('concert', 'p0.announce')).toMatchObject({ code: 'NOT_LIVE' });
    await h.scene('concert');
    h.gateways.piano.run.mockResolvedValueOnce(no);
    expect((await h.fire('concert', 'p0.announce')).live.scenes[0].next).toBe('p0.announce');
    const { live } = await h.fire('concert', 'p0.announce');
    expect(live.scenes[0]).toMatchObject({ next: 'p0.open', triggers: [{ doneAt: '2026-12-24T18:00:00.000Z' }, { doneAt: null }, { doneAt: null }] });
    expect(live.rooms.piano.now).toMatchObject({ triggerId: 'p0.announce', kind: 'announce', title: 'Announce: Test Learner' });
    expect(h.gateways.piano.run.mock.calls[0][2]).toMatchObject({ operatorId: 'test-parent' });
    expect((await h.fire('concert', 'p0.announce', { tapId: 'later' })).ok).toBe(true);
  });

  it('answers a throwing screen in words', async () => {
    const h = home();
    await h.service.open('winter');
    h.gateways.piano.rest.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await h.scene('concert')).toMatchObject({ ok: false, code: 'INTERNAL', reason: 'That did not work. Tap to try again.' });
  });

  it('keeps its place through a restart, and forgets it for another show', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('concert');
    await h.fire('concert', 'p0.announce');
    const again = h.make();
    expect(await again.live()).toMatchObject({ sceneId: 'concert', rooms: { piano: { now: { triggerId: 'p0.announce' } } } });
    expect((await again.open('winter')).scenes[0].next).toBe('p0.open');
    expect(await again.open('winter', { restart: true })).toMatchObject({ sceneId: null, rooms: { piano: { now: null } } });
  });

  it('tells pages that something changed, and nothing more', async () => {
    const h = home();
    await h.service.open('winter');
    expect(h.publish.mock.calls.every(([message]) => Object.keys(message).join() === 'revision')).toBe(true);
    const revisions = h.publish.mock.calls.map(([message]) => message.revision);
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b));
  });

  it('answers although the state cannot be saved', async () => {
    const h = home();
    await h.service.open('winter');
    Object.defineProperty(h.disk, 'state', { set() { throw new Error('ENOSPC'); }, get: () => null });
    expect((await h.scene('concert')).ok).toBe(true);
  });
});

describe('the cards of a show', () => {
  const dressed = () => ({ ...file(), title_card: 'art:opener', background: 'art:village' });

  it('puts up the title card and a black screen, and goes back to the background', async () => {
    const h = home({ shows: { winter: { raw: dressed() } } });
    await h.service.open('winter');
    await h.scene('concert');
    expect(h.gateways.piano.rest).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ title: 'Winter show', image: '/f.jpg' }));
    const titled = await h.control('concert', 'title');
    expect(titled.live.show.hasTitleCard).toBe(true);
    expect(titled.live.rooms.piano.now).toMatchObject({ kind: 'title', status: 'on' });
    expect(h.gateways.piano.card).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: 'title', ref: 'art:opener', image: '/f.jpg' }), expect.anything());
    expect((await h.control('concert', 'black')).live.rooms.piano.now).toMatchObject({ kind: 'black', title: 'Black screen' });
    expect((await h.control('concert', 'background')).live.rooms.piano.now).toMatchObject({ kind: 'background' });
    // In a scene that rests on a look of its own, Background is still the show's.
    await h.scene('dinner');
    await h.control('dinner', 'background');
    expect(h.gateways.screen.card).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ ref: 'art:village' }), expect.anything());
    expect((await h.control('dinner', 'rest')).live.rooms.hall.now).toMatchObject({ kind: 'look' });
  });

  it('takes the resting look for a background when the show has none', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('film');
    await h.control('film', 'background');
    expect(h.gateways.screen.card).not.toHaveBeenCalled();
    expect(h.gateways.screen.rest).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ look: 'art:late' }));
  });

  it('says so when a show has no title card, and keeps what was on when a screen refuses', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('film');
    expect(await h.control('film', 'title')).toMatchObject({ ok: false, code: 'NO_PICTURE' });
    h.gateways.screen.card.mockResolvedValueOnce(no);
    const refused = await h.control('film', 'black');
    expect(refused).toMatchObject({ ok: false, code: 'DEVICE_OFFLINE' });
    expect(refused.live.rooms.hall.now.kind).toBe('rest');
  });
});

describe('taps', () => {
  async function ready(sceneId) { const h = home(); await h.service.open('winter'); await h.scene(sceneId); return h; }

  it('one tap id is one command, whenever it is asked again', async () => {
    const h = await ready('concert');
    const [a, b] = await Promise.all([h.fire('concert', 'p0.open', { tapId: 'x' }), h.fire('concert', 'p0.open', { tapId: 'x' })]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await h.fire('concert', 'p0.open', { tapId: 'x' })).status).toBe(a.status);
    expect(b.ok).toBe(true);
    expect(h.gateways.piano.run).toHaveBeenCalledTimes(1);
  });

  it('a second tap on the same thing joins the first, for a moment after it too', async () => {
    const h = await ready('concert');
    const answer = held(h.gateways.piano.run);
    const taps = [h.fire('concert', 'p0.open'), h.fire('concert', 'p0.open')];
    await flush();
    expect((await h.service.live()).inFlight).toMatchObject([{ sceneId: 'concert', triggerId: 'p0.open', startedAt: '2026-12-24T18:00:00.000Z' }]);
    answer();
    expect((await Promise.all(taps)).map((r) => r.ok)).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(1000);
    await h.fire('concert', 'p0.open');
    expect(h.gateways.piano.run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    await h.fire('concert', 'p0.open');
    expect(h.gateways.piano.run).toHaveBeenCalledTimes(2);
  });

  it('one command at a time in a room; the newest different tap is the one that waits', async () => {
    const h = await ready('concert');
    const answer = held(h.gateways.piano.run);
    const first = h.fire('concert', 'p0.announce');
    await flush();
    const second = h.fire('concert', 'p0.open');
    await flush();
    const third = h.fire('concert', 'p0.applause');
    expect(await second).toMatchObject({ ok: false, code: 'SUPERSEDED' });
    expect(h.gateways.piano.run).toHaveBeenCalledTimes(1);
    answer();
    expect((await first).ok && (await third).ok).toBe(true);
    expect(h.gateways.piano.run.mock.calls.map(([, trigger]) => trigger.id)).toEqual(['p0.announce', 'p0.applause']);
  });

  it('Stop does not wait for a film that is starting, and the late film changes nothing', async () => {
    const h = await ready('film');
    const answer = held(h.gateways.screen.run);
    const film = h.fire('film', 'play');
    await flush();
    const stop = await h.control('film', 'rest');
    expect(stop).toMatchObject({ ok: true, live: { inFlight: [], rooms: { hall: { now: { kind: 'rest' } } } } });
    expect(await film).toMatchObject({ code: 'SUPERSEDED' });
    expect(h.gateways.screen.run.mock.calls[0][2].signal.cancelled).toBe(true);
    answer();
    await flush();
    expect((await h.service.live()).scenes[3].triggers[0].doneAt).toBeNull();
  });

  it('a newer scene start wins over an older one in another room', async () => {
    const h = await ready('concert');
    const answer = held(h.gateways.screen.rest);
    const dinner = h.scene('dinner');
    await flush();
    await h.scene('songs');
    answer();
    expect(await dinner).toMatchObject({ code: 'SUPERSEDED', live: { sceneId: 'songs' } });
  });

  it('a tap that waited fails when the show has gone to another scene meanwhile', async () => {
    const h = await ready('concert');
    const arrived = held(h.gateways.piano.rest);
    const next = h.scene('songs');
    await flush();
    const waiting = h.fire('concert', 'p0.open'); // the concert is still live, and this waits behind the scene start
    await flush();
    arrived();
    expect((await next).live.sceneId).toBe('songs');
    expect(await waiting).toMatchObject({ ok: false, code: 'NOT_LIVE' });
    expect(h.gateways.piano.run).not.toHaveBeenCalled();
  });

  it('presses run in the order they came, one at a time, and none is dropped', async () => {
    const h = await ready('film');
    const first = held(h.gateways.screen.control);
    const actions = ['up', 'up', 'left', 'select', 'back'];
    const taps = actions.map((action) => h.control('film', action));
    await flush();
    expect(h.gateways.screen.control).toHaveBeenCalledTimes(1);
    first(no);
    expect((await Promise.all(taps)).map((r) => r.ok)).toEqual([false, true, true, true, true]);
    expect(h.gateways.screen.control.mock.calls.map(([, action]) => action)).toEqual(actions);
  });

  it('presses are neither joined nor held up', async () => {
    const h = await ready('film');
    held(h.gateways.screen.run);
    void h.fire('film', 'play');
    await flush();
    await Promise.all([h.control('film', 'left'), h.control('film', 'left')]);
    await h.control('film', 'volume', { value: 30 });
    expect(h.gateways.screen.control.mock.calls.map(([, action, value]) => [action, value])).toEqual([['left', undefined], ['left', undefined], ['volume', 30]]);
  });

  it('refuses what is not in the show', async () => {
    const h = await ready('songs');
    await expect(h.fire('songs', 'play.plex:404')).rejects.toThrow(ShowrunnerNotFound);
    await expect(h.scene('nowhere')).rejects.toThrow(ShowrunnerNotFound);
    expect(await h.control('talk', 'rest')).toMatchObject({ code: 'NO_ROOM' });
  });
});

describe('when an item ends', () => {
  async function playing(sceneId, triggerId, kind, content) {
    const h = home();
    await h.service.open('winter');
    await h.scene(sceneId);
    await h.fire(sceneId, triggerId);
    h.service.start();
    Object.assign(h.gateways[kind].screen, { state: 'playing', content });
    await vi.advanceTimersByTimeAsync(5000);
    return { ...h, screen: h.gateways[kind].screen };
  }

  it('puts up the look for after the film', async () => {
    const h = await playing('film', 'play', 'screen', 'plex:9');
    expect(h.gateways.screen.settle).not.toHaveBeenCalled();
    Object.assign(h.screen, { state: 'idle', content: null });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    expect(h.gateways.screen.settle.mock.calls[0][1]).toMatchObject({ look: 'art:late' });
    expect((await h.service.live()).rooms.hall.now).toMatchObject({ kind: 'rest', triggerId: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    h.service.stop();
  });

  it('only records it for the piano, which rests by itself, and stays on the board', async () => {
    const h = await playing('songs', 'play.plex:11', 'piano', 'plex:11');
    Object.assign(h.screen, { state: 'idle', content: null });
    await vi.advanceTimersByTimeAsync(5000);
    const live = await h.service.live();
    expect(live).toMatchObject({ sceneId: 'songs', rooms: { piano: { now: { kind: 'rest' } } } });
    expect(live.scenes[1].triggers[0].doneAt).toBeTruthy();
    expect(h.gateways.piano.settle).not.toHaveBeenCalled();
    expect(h.gateways.piano.rest).toHaveBeenCalledTimes(1); // the scene start
    h.service.stop();
  });

  it('tries once, and says so when the look does not come up', async () => {
    const h = await playing('film', 'play', 'screen', 'plex:9');
    h.gateways.screen.settle.mockResolvedValue(no);
    Object.assign(h.screen, { state: 'ended' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    expect((await h.service.live()).rooms.hall).toMatchObject({ message: expect.stringMatching('Tap Stop'), now: { triggerId: 'play' } });
    h.service.stop();
  });

  it('puts the look up later when the tap that took its place came to nothing', async () => {
    const h = await playing('film', 'play', 'screen', 'plex:9');
    held(h.gateways.screen.settle);
    Object.assign(h.screen, { state: 'ended' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    h.gateways.screen.run.mockResolvedValueOnce(no);
    expect((await h.fire('film', 'play')).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(2);
    expect((await h.service.live()).rooms.hall.now.kind).toBe('rest');
    h.service.stop();
  });

  it('leaves the screen to whoever put something else on', async () => {
    const h = await playing('film', 'play', 'screen', 'plex:9');
    h.screen.content = 'plex:77';
    await vi.advanceTimersByTimeAsync(5000);
    expect((await h.service.live()).rooms.hall.now).toBeNull();
    expect(h.gateways.screen.settle).not.toHaveBeenCalled();
    h.service.stop();
  });

  it('after a restart, sends nothing until it has seen the film play', async () => {
    const h = await playing('film', 'play', 'screen', 'plex:9');
    h.service.stop();
    Object.assign(h.screen, { state: 'idle', content: null });
    const again = h.make();
    again.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.gateways.screen.settle).not.toHaveBeenCalled();
    Object.assign(h.screen, { state: 'playing', content: 'plex:9' });
    await vi.advanceTimersByTimeAsync(3000);
    Object.assign(h.screen, { state: 'stopped' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    again.stop();
  });

  it('a song that was only sent becomes on when it is seen playing', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('songs');
    h.gateways.piano.run.mockResolvedValueOnce({ ok: true, status: 'sent' });
    expect((await h.fire('songs', 'play.plex:11')).status).toBe('sent');
    Object.assign(h.gateways.piano.screen, { state: 'playing', content: 'plex:11' });
    await h.service.watch();
    expect((await h.service.live()).rooms.piano.now.status).toBe('on');
  });
});

describe('a film that comes on after its tap was answered', () => {
  async function late() {
    const h = home();
    await h.service.open('winter');
    await h.scene('film');
    h.gateways.screen.run.mockResolvedValueOnce({ ok: false, status: 'failed', code: 'NOT_CONFIRMED', reason: 'Still starting.', late: true });
    const result = await h.fire('film', 'play');
    expect(result).toMatchObject({ ok: false, code: 'NOT_CONFIRMED' });
    expect(result).not.toHaveProperty('late');
    const { screen } = h.gateways.screen;
    const starts = async () => { Object.assign(screen, { state: 'playing', content: 'plex:9', seenAt: Date.now() }); await h.service.watch(); return h.service.live(); };
    return { ...h, starts, signal: h.gateways.screen.run.mock.calls[0][2].signal };
  }

  it('is what is on, with its check mark, and ends like any other', async () => {
    const h = await late();
    await h.service.watch();
    expect((await h.service.live()).rooms.hall.now.kind).toBe('rest');
    const live = await h.starts();
    expect(live.rooms.hall.now).toMatchObject({ triggerId: 'play', kind: 'play', status: 'on' });
    expect(live.scenes[3].triggers[0].doneAt).toBeTruthy();
    Object.assign(h.gateways.screen.screen, { state: 'ready' });
    await h.service.watch();
    await vi.advanceTimersByTimeAsync(3000);
    await h.service.watch();
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
  });

  it('is off once something else was asked for', async () => {
    const h = await late();
    await h.control('film', 'rest');
    expect(h.signal.cancelled).toBe(true);
    expect((await h.starts()).rooms.hall.now.kind).toBe('rest');
  });
});

describe('looking content up', () => {
  it('does not hold the page for a slow library, and has the answer next time', async () => {
    const h = home();
    let answer;
    h.catalog.resolvePlayables.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const opening = h.service.open('winter');
    await vi.advanceTimersByTimeAsync(1500);
    expect((await opening).problems).toEqual([{ scene: 'songs', trigger: null, message: 'The songs are still loading.' }]);
    answer([{ id: 'plex:11', title: 'Blue' }]);
    await flush();
    expect((await h.service.live()).problems).toEqual([]);
    expect(h.catalog.resolvePlayables).toHaveBeenCalledTimes(1);
  });

  it('reads a board again after an item failed, and keeps the songs if the library is away', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('songs');
    h.gateways.piano.run.mockResolvedValueOnce(no);
    h.catalog.resolvePlayables.mockResolvedValue([]);
    await h.fire('songs', 'play.plex:11');
    const live = await h.service.live();
    expect(h.catalog.resolvePlayables).toHaveBeenCalledTimes(2);
    expect(live.scenes[1].triggers).toHaveLength(2);
  });

  it('only a certain no is a missing film', async () => {
    const h = home();
    h.catalog.findItem.mockImplementation(async (_r, ref) => ({ item: null, presence: ref === 'plex:9' ? 'missing' : 'unreachable' }));
    expect((await h.service.open('winter')).problems).toEqual([{ scene: 'film', trigger: 'play', message: 'This film was not found.' }]);
  });
});

describe('scenes in several rooms', () => {
  const both = () => {
    const raw = file();
    raw.scenes.push({ id: 'welcome', title: 'Welcome', type: 'ambient', rooms: ['piano', 'hall'], sound: 'hall', look: 'art:opener' });
    return home({ shows: { winter: { raw } } });
  };

  it('shows an opening in both rooms, with the sound in one', async () => {
    const h = both();
    await h.service.open('winter');
    const { live } = await h.scene('welcome');
    expect(live.scenes.at(-1)).toMatchObject({ room: 'hall', rooms: ['piano', 'hall'], roomChoices: ['piano', 'hall'] });
    await flush();
    expect(h.gateways.screen.rest.mock.calls[0][1]).toMatchObject({ look: 'art:opener', silent: false });
    expect(h.gateways.piano.rest.mock.calls[0][1]).toMatchObject({ picture: { ref: 'art:opener' }, silent: true });
    const { rooms } = await h.service.live();
    expect([rooms.piano.now.sceneId, rooms.hall.now.sceneId]).toEqual(['welcome', 'welcome']);
    await h.control('welcome', 'black');
    await flush();
    expect(h.gateways.piano.card).toHaveBeenCalledTimes(1);
  });

  it('contains a rejected authorization for a detached room without losing the main room', async () => {
    const h = both();
    await h.service.open('winter');
    const denied = Promise.withResolvers();
    let primaryReady = false;
    h.gateways.screen.rest.mockImplementationOnce(async () => { primaryReady = true; return on; });
    const guard = { current: () => true, authorized: () => primaryReady ? denied.promise : true };
    expect((await h.scene('welcome', { guard })).ok).toBe(true);
    denied.reject(new Error('IAM unavailable'));
    await flush();
    const { rooms } = await h.service.live();
    expect(rooms.hall.now.sceneId).toBe('welcome');
    expect(rooms.piano.now).toBeNull();
    expect(h.gateways.piano.rest).not.toHaveBeenCalled();
    expect((await h.scene('concert')).ok).toBe(true);
  });

  it('goes on when the second room does not answer, and says so', async () => {
    const h = both();
    await h.service.open('winter');
    h.gateways.piano.rest.mockResolvedValueOnce({ ...no, reason: 'The piano tablet is not answering. Is it on?' });
    expect((await h.scene('welcome')).ok).toBe(true);
    await flush();
    expect((await h.service.live()).rooms.piano.message).toMatch('not answering');
  });

  it('runs a scene in another room on the spot, leaves the first one, and remembers it', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('dinner');
    expect(await h.scene('dinner', { rooms: ['piano'] })).toMatchObject({ ok: true, live: { sceneId: 'dinner' } });
    await flush();
    expect(h.gateways.piano.rest).toHaveBeenCalledTimes(1);
    expect(h.gateways.screen.settle).toHaveBeenCalledTimes(1);
    expect((await h.make().live()).scenes[2].rooms).toEqual(['piano']);
    // Opening it afresh is the file again.
    expect((await h.service.open('winter', { restart: true })).scenes[2].rooms).toEqual(['hall']);
  });

  it('refuses a room that cannot do it, and keeps the scene where it was', async () => {
    const h = home();
    await h.service.open('winter');
    expect(await h.scene('film', { rooms: ['piano'] })).toMatchObject({ ok: false, code: 'BROKEN' });
    expect(await h.scene('film', { rooms: ['attic'] })).toMatchObject({ ok: false, code: 'BROKEN' });
    expect((await h.service.live()).scenes[3].rooms).toEqual(['hall']);
  });
});

describe('what lies under a film and a game', () => {
  it('is on the TV as soon as the film is, and is given to a film that follows another', async () => {
    const h = home();
    await h.service.open('winter');
    await h.scene('film');
    await h.fire('film', 'play');
    expect(h.gateways.screen.run.mock.calls[0][2]).toMatchObject({ under: 'art:late' });
    expect(h.gateways.screen.layUnder).toHaveBeenCalledWith(expect.objectContaining({ id: 'hall' }), 'art:late');
  });

  it('a game is on by the TV’s word, over when the TV no longer has it, and a silent TV decides nothing', async () => {
    const raw = file();
    raw.scenes.push({ id: 'game', title: 'Game', type: 'game', room: 'hall', open: 'party-games/x' });
    const h = home({ shows: { winter: { raw } } });
    h.gateways.screen.run.mockResolvedValue({ ok: true, status: 'sent' });
    await h.service.open('winter');
    await h.scene('game');
    await h.fire('game', 'start');
    const now = async () => (await h.service.live()).rooms.hall.now;
    h.gateways.screen.app.mockReturnValue(null); // still loading
    await h.service.watch();
    expect(await now()).toMatchObject({ kind: 'start', status: 'sent' });
    h.gateways.screen.app.mockReturnValue({ id: 'party-games' });
    await h.service.watch();
    expect(await now()).toMatchObject({ kind: 'start', status: 'on' });
    h.gateways.screen.app.mockReturnValue(undefined);
    vi.setSystemTime(Date.now() + 60_000);
    await h.service.watch();
    expect((await now()).kind).toBe('start');
    h.gateways.screen.app.mockReturnValue(null);
    await h.service.watch();
    vi.setSystemTime(Date.now() + 7000);
    await h.service.watch();
    expect((await now()).kind).toBe('rest');
  });
});

it('ends the show: every room it used is left, and nothing is open', async () => {
  const h = home();
  await h.service.open('winter');
  await h.scene('concert');
  await h.scene('dinner');
  await flush();
  expect(await h.service.end()).toMatchObject({ show: null, sceneId: null });
  await flush();
  expect([h.gateways.piano.leave.mock.calls.length, h.gateways.screen.leave.mock.calls.length]).toEqual([1, 1]);
  expect(h.disk.state).toMatchObject({ showId: null, onNow: {} });
  await h.service.end();
  expect(h.gateways.screen.leave).toHaveBeenCalledTimes(1);
});
