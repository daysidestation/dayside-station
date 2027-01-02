import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createChessActivity } from './ChessActivity.mjs';
import { LiveChessError, LiveChessService } from './LiveChessService.mjs';

const alex = { id: 'a1', person: 'alex', name: 'Alex', visitor: false };
const robin = { id: 'a2', person: null, name: 'Robin', visitor: true };
const sam = { id: 'a3', person: 'sam', name: 'Sam', visitor: false };

// Not one-way like the station's. These tests only need it to be right or wrong.
const seal = text => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7).toString(36);
const KEY = 'gathering-key-0123456789';
/** The first game the gathering makes for Alex. */
const G1 = `live-g1-${seal(`live-g1|alex|${KEY}`)}`;

/** A station with live chess and its activity. `days` is what was credited. */
function station({ tells = true } = {}) {
  const days = [];
  let next = 0;
  let chess = null;
  const announcer = { changed: vi.fn() };
  const service = new LiveChessService({ announcer, idFactory: () => `g${next += 1}`, isHousehold: id => !id.startsWith('visitor-'), seal, boardGameDay: { record: day => days.push(day) } });
  chess = createChessActivity({ liveChess: service, newKey: () => KEY });
  const heard = vi.fn();
  if (tells) announcer.changed.mockImplementation((event, game) => chess.changed(event, game));
  chess.activity.onChange(heard);
  return { service, activity: chess.activity, heard, days };
}

let chess;
beforeEach(() => { chess = station(); });

const open = async (on = chess) => {
  const ref = await on.activity.open({ activityId: 'act-1', setup: null, holders: [], saved: null });
  await on.activity.assign({ ref, part: 'host', attendee: alex, credit: alex });
  return ref;
};
const playing = async (on = chess) => {
  const ref = await open(on);
  await on.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin });
  return ref;
};
const play = (ref, moves, on = chess) => moves.reduce((before, [from, to], ply) => before.then(() => on.activity.act({
  ref, part: ply % 2 ? 'guest' : 'host', attendee: ply % 2 ? robin : alex, action: { type: 'move', ply, from, to } })), Promise.resolve());
const view = (ref, part = null, shared = false, on = chess) => on.activity.view({ ref, part, shared });
const mate = [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']];
const holders = [{ part: 'host', attendee: alex, credit: alex }, { part: 'guest', attendee: robin, credit: robin }];

describe('chess in a gathering', () => {
  it('starts once both players are there, and a visitor stays a visitor', async () => {
    const ref = await open();
    expect(view(ref, 'host')).toMatchObject({ state: 'waiting', game: null, screen: null });
    expect(chess.service.list()).toEqual([]);
    await chess.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin });
    expect(view(ref)).toMatchObject({ state: 'playing', game: { host: { id: 'alex' }, guest: { id: 'visitor-a2', visitor: true } } });
  });

  it('tells the host alone which game to open, and that it was paid for', async () => {
    const ref = await playing();
    const screen = { open: 'chess-live', gameId: G1, learnerId: 'alex', paid: false, key: KEY };
    expect(view(ref, 'host').screen).toEqual(screen);
    await chess.activity.act({ ref, part: 'host', attendee: alex, action: { type: 'paid' } });
    expect(view(ref, 'host').screen).toEqual({ ...screen, paid: true });
    for (const other of [view(ref, 'guest'), view(ref), view(ref, 'host', true)]) {
      expect(other.screen).toBeNull();
      expect(JSON.stringify(other)).not.toContain('paid');
      expect(JSON.stringify(other)).not.toContain(KEY);
    }
    await expect(chess.activity.act({ ref, part: 'guest', attendee: robin, action: { type: 'paid' } })).rejects.toMatchObject({ code: 'not_the_host' });
  });

  it('plays as the person who holds the part, whoever the action names', async () => {
    const ref = await playing();
    await chess.activity.act({ ref, part: 'host', attendee: alex, action: { type: 'move', by: 'visitor-a2', ply: 0, from: 'e2', to: 'e4' } });
    expect(view(ref).game.moves).toMatchObject([{ by: 'alex', san: 'e4' }]);
  });

  it('refuses in one way, whatever chess calls it', async () => {
    const ref = await playing();
    const act = (part, attendee, action) => chess.activity.act({ ref, part, attendee, action });
    await expect(act('guest', robin, { type: 'move', ply: 0, from: 'e7', to: 'e5' })).rejects.toMatchObject({ code: 'not_your_turn', kind: 'conflict' });
    await expect(act('host', alex, { type: 'move', ply: 'x' })).rejects.toMatchObject({ code: 'invalid_move', kind: 'conflict' });
    await expect(act('host', alex, { type: 'sing' })).rejects.toMatchObject({ code: 'unknown_action', kind: 'conflict' });
    const other = await chess.activity.open({ activityId: 'act-2', setup: null, holders: [], saved: null });
    await expect(chess.activity.assign({ ref: other, part: 'host', attendee: robin, credit: robin })).rejects.toMatchObject({ code: 'host_not_household' });
  });

  it('keeps its two players once the game has begun', async () => {
    const ref = await playing();
    await expect(chess.activity.assign({ ref, part: 'audience', attendee: alex, credit: alex })).rejects.toMatchObject({ code: 'game_started' });
    await expect(chess.activity.assign({ ref, part: 'guest', attendee: sam, credit: sam })).rejects.toMatchObject({ code: 'game_started' });
    await chess.activity.assign({ ref, part: 'audience', attendee: sam, credit: sam });
  });

  it('leaves alone a game its host already plays with somebody else', async () => {
    const { id } = await chess.service.offer({ host: { id: 'alex' } });
    await chess.service.join(id, { player: { id: 'sam' } });
    const ref = await open();
    await expect(chess.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin })).rejects.toMatchObject({ code: 'in_another_game' });
    expect(chess.service.get(id)).toMatchObject({ state: 'playing', guest: { id: 'sam' } });
    expect(view(ref, 'host')).toMatchObject({ state: 'waiting', game: null });
  });

  it('takes the offer that its host already made at the piano, where a visitor then asks', async () => {
    const key = 'piano-key-0123456789';
    const { id } = await chess.service.offer({ host: { id: 'alex' }, key });
    const ref = await playing();
    expect(view(ref)).toMatchObject({ state: 'waiting', game: { id, asking: [{ id: 'visitor-a2' }] } });
    await chess.service.answer(id, { key, visitor: 'visitor-a2', yes: true });
    expect(view(ref)).toMatchObject({ state: 'playing', game: { id, guest: { id: 'visitor-a2' } } });
    // The piano plays it with its own key.
    expect(view(ref, 'host').screen).not.toHaveProperty('key');
  });

  it('lets in the visitor it seats, and nobody else who asks', async () => {
    const ref = await playing();
    expect(chess.service.get(G1)).toMatchObject({ state: 'playing', guest: { id: 'visitor-a2' }, asking: [] });
    const offer = await chess.service.offer({ host: { id: 'sam' } });
    await expect(chess.service.join(offer.id, { player: { id: 'visitor-a9', name: 'Kim' } })).rejects.toMatchObject({ code: 'nobody_to_ask' });
    expect(view(ref).state).toBe('playing');
  });

  it('takes up the offer it is opened with, and no other', async () => {
    const offer = await chess.service.offer({ host: { id: 'alex', name: 'Alex' } });
    const ref = await chess.activity.open({ activityId: 'act-1', setup: { gameId: offer.id }, holders: [], saved: null });
    await chess.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin });
    // Withdrawn between the two seats. No game begins in its place.
    await chess.service.leave(offer.id, { by: 'alex' });
    await expect(chess.activity.assign({ ref, part: 'host', attendee: alex, credit: alex })).rejects.toMatchObject({ code: 'offer_gone', kind: 'conflict' });
    expect(chess.service.list().map(({ state }) => state)).toEqual(['ended']);
  });

  it.each([
    ['withdrawn', 'offer_gone', (service, id) => service.leave(id, { by: 'alex' })],
    ['taken', 'offer_taken', (service, id) => service.join(id, { player: { id: 'sam', name: 'Sam' } })],
    ['unknown', 'offer_gone', null],
  ])('does not open for an offer that is %s', async (_what, code, change) => {
    const { id } = await chess.service.offer({ host: { id: 'alex', name: 'Alex' } });
    await change?.(chess.service, id);
    await expect(chess.activity.open({ activityId: 'act-1', setup: { gameId: change ? id : 'nothing' }, holders: [], saved: null }))
      .rejects.toMatchObject({ code, kind: 'conflict' });
  });

  it('starts no other game after a restart between the two seats', async () => {
    const offer = await chess.service.offer({ host: { id: 'alex', name: 'Alex' } });
    const ref = await chess.activity.open({ activityId: 'act-1', setup: { gameId: offer.id }, holders: [], saved: null });
    await chess.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin });
    const saved = JSON.parse(JSON.stringify(chess.activity.save(ref)));
    const later = station();
    const again = await later.activity.open({ activityId: 'act-1', setup: null, holders: [holders[1]], saved });
    await later.activity.resume(again);
    await expect(later.activity.assign({ ref: again, part: 'host', attendee: alex, credit: alex })).rejects.toMatchObject({ code: 'offer_gone' });
    expect(later.service.list()).toEqual([]);
  });

  it('never has one person in both seats', async () => {
    const ref = await open();
    await chess.activity.assign({ ref, part: 'guest', attendee: alex, credit: alex });
    expect(chess.service.list()).toEqual([]);
    await chess.activity.assign({ ref, part: 'host', attendee: sam, credit: sam });
    expect(view(ref).game).toMatchObject({ host: { id: 'sam' }, guest: { id: 'alex' } });
  });

  it('starts when it resumes, if the second player came while it waited', async () => {
    const ref = await open();
    await chess.activity.pause(ref);
    await chess.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin });
    expect(chess.service.list()).toEqual([]);
    await chess.activity.resume(ref);
    expect(view(ref).state).toBe('playing');
  });

  it('tells of a move made at the piano, as input, and of nothing as input that nobody did', async () => {
    const ref = await playing();
    chess.heard.mockClear();
    await chess.service.move(G1, { by: 'alex', ply: 0, from: 'e2', to: 'e4' });
    expect(chess.heard.mock.calls).toEqual([[{ ref, input: true }]]);
    chess.heard.mockClear();
    await chess.activity.act({ ref, part: 'host', attendee: alex, action: { type: 'presence' } });
    expect(chess.heard).not.toHaveBeenCalled();
    await chess.activity.pause(ref);
    expect(chess.heard.mock.calls).toEqual([[{ ref, input: false }]]);
  });

  it('a finished game leaves no saved copy', async () => {
    const ref = await playing();
    expect(chess.activity.save(ref)).toMatchObject({ over: false, game: { id: G1, moves: [] } });
    const saved = [];
    chess.activity.onChange(change => saved.push(chess.activity.save(change.ref)));
    await play(ref, mate);
    expect(saved.at(-1)).toEqual({ game: null, offerId: null, paid: false, over: true });
    expect(chess.days).toHaveLength(1);
    // Brought back, it is still over: no game starts again and nobody is credited twice.
    const later = station();
    const again = await later.activity.open({ activityId: 'act-1', setup: null, holders, saved: saved.at(-1) });
    await later.activity.resume(again);
    expect(later.activity.view({ ref: again, part: 'host', shared: false })).toMatchObject({ state: 'over', game: null, screen: null });
    expect(later.service.list()).toEqual([]);
    expect(later.days).toEqual([]);
  });

  it('reads the game from live chess, so a change it was not told of is not lost', async () => {
    const deaf = station({ tells: false });
    const ref = await playing(deaf);
    await play(ref, mate, deaf);
    expect(view(ref, 'host', false, deaf)).toMatchObject({ state: 'over', game: { state: 'ended', result: { reason: 'checkmate' } } });
    expect(deaf.activity.save(ref)).toEqual({ game: null, offerId: null, paid: false, over: true });
    await deaf.activity.close(ref);
    expect(deaf.service.get(G1).result.reason).toBe('checkmate');
  });

  it('is over when live chess has forgotten its game', async () => {
    const deaf = station({ tells: false });
    const ref = await playing(deaf);
    deaf.service.get = () => { throw new LiveChessError('not_found', 'No such live game', { status: 404 }); };
    expect(view(ref, 'host', false, deaf)).toEqual({ state: 'over', game: null, screen: null });
    expect(deaf.activity.save(ref)).toEqual({ game: null, offerId: null, paid: false, over: true });
    await deaf.activity.close(ref);
  });

  it('withdraws its offer when the second player cannot join, and no offer of anybody else', async () => {
    for (const already of [false, true]) {
      const on = station();
      if (already) await on.service.offer({ host: { id: 'alex' } });
      const ref = await open(on);
      on.service.join = async () => { throw new LiveChessError('not_open', 'No'); };
      await expect(on.activity.assign({ ref, part: 'guest', attendee: robin, credit: robin })).rejects.toMatchObject({ code: 'not_open' });
      expect(on.service.get(already ? 'live-g1' : G1)).toMatchObject(already ? { state: 'open' } : { state: 'ended', result: { reason: 'withdrawn' } });
      expect(view(ref, 'host', false, on)).toMatchObject({ state: 'waiting', game: null });
    }
  });

  it('lets go of a game without ending it', async () => {
    for (const wait of [false, true]) {
      const on = station();
      const ref = await playing(on);
      if (wait) await on.activity.pause(ref);
      on.heard.mockClear();
      await on.activity.release(ref);
      expect(on.service.get(G1)).toMatchObject({ state: 'playing', result: null });
      expect([on.heard.mock.calls, on.days]).toEqual([[], []]);
    }
  });

  it('closing ends the game with no winner, also while it waits', async () => {
    for (const wait of [false, true]) {
      const on = station();
      const ref = await playing(on);
      if (wait) await on.activity.pause(ref);
      await on.activity.close(ref);
      expect(on.service.get(G1)).toMatchObject({ state: 'ended', result: { reason: 'left', winner: null } });
      expect(on.days).toEqual([]);
    }
  });

  describe('after a restart', () => {
    const waiting = async () => {
      const ref = await playing();
      await play(ref, [['e2', 'e4']]);
      await chess.activity.act({ ref, part: 'host', attendee: alex, action: { type: 'paid' } });
      await chess.activity.pause(ref);
      return JSON.parse(JSON.stringify(chess.activity.save(ref)));
    };
    const handBack = on => on.service.offer({ host: { id: 'alex' }, restore: { id: G1, hostColor: 'w',
      guest: { id: 'visitor-a2', name: 'Robin' }, moves: [{ from: 'e2', to: 'e4' }] } }, { fromRequest: true });
    const bring = async (on, saved) => {
      const ref = await on.activity.open({ activityId: 'act-1', setup: null, holders, saved });
      await on.activity.pause(ref);
      return ref;
    };

    it('a restart where the piano tries to hand its copy back first still leaves the game paused', async () => {
      const saved = await waiting();
      for (const pianoFirst of [true, false]) {
        const later = station();
        // Without the gathering's key the piano cannot bring back a visitor's game. The gathering does.
        if (pianoFirst) await expect(handBack(later)).rejects.toMatchObject({ code: 'approval_required' });
        const ref = await bring(later, saved);
        if (!pianoFirst) await handBack(later);
        expect(later.service.get(G1), String(pianoFirst)).toMatchObject({ state: 'paused', moves: [{ san: 'e4' }] });
        expect(view(ref, 'host', false, later).screen).toMatchObject({ gameId: G1, paid: true });
      }
    });

    it('brings back no game between others than the ones who have the parts', async () => {
      const saved = await waiting();
      const later = station();
      await expect(later.activity.open({ activityId: 'act-1', setup: null, holders: [holders[0]], saved })).rejects.toMatchObject({ code: 'other_game' });
      expect(later.service.list()).toEqual([]);
    });

    it('does not take over a game of that id between other people', async () => {
      const saved = await waiting();
      const later = station();
      await later.service.offer({ host: { id: 'sam' }, restore: { id: G1, guest: { id: 'alex' }, moves: [] } }, { fromRequest: true });
      await expect(later.activity.open({ activityId: 'act-1', setup: null, holders, saved })).rejects.toMatchObject({ code: 'other_game' });
    });
  });
});
