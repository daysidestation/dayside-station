import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { LiveChessService, LIVE_CHESS_TIMING } from './LiveChessService.mjs';

const HOST = { id: 'kid-a', name: 'Kid A' };
const GUEST = { id: 'kid-b', name: 'Kid B' };

const AT_HOME = ['kid-a', 'kid-b', 'kid-c'];

function harness({ boardGameDay = undefined, isHousehold = (id) => AT_HOME.includes(id) } = {}) {
  let now = Date.parse('2026-12-15T16:00:00Z');
  let n = 0;
  const announced = [];
  const day = boardGameDay === undefined
    ? { record: vi.fn(({ learnerId }) => ({ studyDate: '2026-12-15', completedGames: 1, counted: true, learnerId })) }
    : boardGameDay;
  const logger = { info: vi.fn(), warn: vi.fn() };
  const service = new LiveChessService({
    announcer: { changed: (event, game) => { announced.push({ event, game }); } },
    boardGameDay: day,
    clock: () => now,
    idFactory: () => `g${++n}`,
    seal: (text) => createHmac('sha256', 'the station').update(text).digest('hex').slice(0, 24),
    isHousehold,
    logger,
  });
  return {
    service, announced, day, logger,
    advance: (ms) => { now += ms; },
    now: () => now,
  };
}

async function started(h) {
  const offer = await h.service.offer({ host: HOST, deviceId: 'piano' });
  const game = await h.service.join(offer.id, { player: GUEST, deviceId: 'tablet' });
  return game;
}

/** The piano's own secret: it goes with the offer, and no answer ever carries it. */
const KEY = 'piano-key-0123456789';

/** A visitor who pressed Play and was let in at the piano. */
async function letIn(h, player, { key = KEY, rematch } = {}) {
  const offer = await h.service.offer({ host: HOST, deviceId: 'piano', key, rematch });
  await h.service.join(offer.id, { player });
  return h.service.answer(offer.id, { key, visitor: player.id, yes: true });
}

const code = async (promise) => {
  try { await promise; } catch (error) { return { code: error.code, status: error.status, game: error.game }; }
  throw new Error('expected a refusal');
};

describe('LiveChessService', () => {
  it('offers a game the host gets back on asking again, and announces it', async () => {
    const h = harness();
    const first = await h.service.offer({ host: HOST, deviceId: 'piano' });
    const again = await h.service.offer({ host: HOST, deviceId: 'piano' });
    expect(first.state).toBe('open');
    expect(again.id).toBe(first.id);
    expect(h.service.list()).toHaveLength(1);
    expect(h.announced.map((a) => a.event)).toEqual(['offered']);
  });

  it('a guest joins; the host plays White in the first game of a pair', async () => {
    const h = harness();
    const game = await started(h);
    expect(game.state).toBe('playing');
    expect(game.host.color).toBe('w');
    expect(game.guest).toMatchObject({ id: 'kid-b', color: 'b' });
    expect(h.announced.at(-1).event).toBe('joined');
  });

  it('refuses the host joining their own game, and a join of a game already taken', async () => {
    const h = harness();
    const offer = await h.service.offer({ host: HOST });
    expect((await code(h.service.join(offer.id, { player: HOST }))).code).toBe('own_game');
    await h.service.join(offer.id, { player: GUEST });
    expect((await code(h.service.join(offer.id, { player: { id: 'kid-c' } }))).code).toBe('not_open');
    // The guest coming back to the same game is not a refusal.
    expect((await h.service.join(offer.id, { player: GUEST })).guest.id).toBe('kid-b');
  });

  it('plays legal moves in turn and refuses the rest without changing the board', async () => {
    const h = harness();
    const game = await started(h);
    const after = await h.service.move(game.id, { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    expect(after.moves.map((m) => m.san)).toEqual(['e4']);
    expect(after.turn).toBe('b');

    const outOfTurn = await code(h.service.move(game.id, { by: 'kid-a', ply: 1, from: 'd2', to: 'd4' }));
    expect(outOfTurn.code).toBe('not_your_turn');
    const illegal = await code(h.service.move(game.id, { by: 'kid-b', ply: 1, from: 'e7', to: 'e4' }));
    expect(illegal.code).toBe('illegal_move');
    const stale = await code(h.service.move(game.id, { by: 'kid-b', ply: 0, from: 'e7', to: 'e5' }));
    expect(stale.code).toBe('stale_ply');
    const stranger = await code(h.service.move(game.id, { by: 'kid-c', ply: 1, from: 'e7', to: 'e5' }));
    expect(stranger).toMatchObject({ code: 'not_a_player', status: 409 });
    expect(h.service.get(game.id).moves).toHaveLength(1);
    // Every refusal carries the board as it is, so the screen can catch up.
    expect(illegal.game.moves).toHaveLength(1);
  });

  it('accepts the same move sent twice once', async () => {
    const h = harness();
    const game = await started(h);
    await h.service.move(game.id, { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    const retry = await h.service.move(game.id, { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    expect(retry.moves).toHaveLength(1);
  });

  it('ends on checkmate and records a completed game for both players (never the ladder)', async () => {
    const h = harness();
    const game = await started(h);
    const fools = [['kid-a', 'f2', 'f3'], ['kid-b', 'e7', 'e5'], ['kid-a', 'g2', 'g4'], ['kid-b', 'd8', 'h4']];
    let last;
    for (const [ply, [by, from, to]] of fools.entries()) last = await h.service.move(game.id, { by, ply, from, to });
    expect(last.state).toBe('ended');
    expect(last.result).toEqual({ reason: 'checkmate', winner: 'b', by: null });
    expect(h.day.record).toHaveBeenCalledTimes(2);
    expect(h.day.record).toHaveBeenCalledWith(expect.objectContaining({
      learnerId: 'kid-a', gameId: 'chess', gameSessionId: game.id, completed: true, result: 'loss',
    }));
    expect(h.day.record).toHaveBeenCalledWith(expect.objectContaining({ learnerId: 'kid-b', result: 'win' }));
    expect(last.boardGameDay['kid-a']).toMatchObject({ completedGames: 1 });
  });

  it('a resignation is a result; leaving is not', async () => {
    const h = harness();
    const game = await started(h);
    await h.service.move(game.id, { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    await h.service.move(game.id, { by: 'kid-b', ply: 1, from: 'e7', to: 'e5' });
    const resigned = await h.service.resign(game.id, { by: 'kid-b' });
    expect(resigned.result).toMatchObject({ reason: 'resigned', winner: 'w', by: 'kid-b' });
    expect(h.day.record).toHaveBeenCalledTimes(2);

    const h2 = harness();
    const g2 = await started(h2);
    const left = await h2.service.leave(g2.id, { by: 'kid-a' });
    expect(left.result).toMatchObject({ reason: 'left', winner: null });
    expect(h2.day.record).not.toHaveBeenCalled();
  });

  it('leaving an offer nobody took withdraws it', async () => {
    const h = harness();
    const offer = await h.service.offer({ host: HOST });
    const gone = await h.service.leave(offer.id, { by: 'kid-a' });
    expect(gone.result.reason).toBe('withdrawn');
    // A new offer is a new game.
    const next = await h.service.offer({ host: HOST });
    expect(next.id).not.toBe(offer.id);
  });

  it('swaps colours for the same pair\'s next game, and not after the rematch window', async () => {
    const h = harness();
    const g1 = await started(h);
    await h.service.resign(g1.id, { by: 'kid-a' });
    const g2 = await started(h);
    expect(g2.host.color).toBe('b');
    await h.service.resign(g2.id, { by: 'kid-a' });
    h.advance(LIVE_CHESS_TIMING.rematchWindowMs + 1);
    const g3 = await started(h);
    expect(g3.host.color).toBe('w');
  });

  it('marks a quiet seat away, clears it on a beat, and lets the other end the game only after a while', async () => {
    const h = harness();
    const game = await started(h);
    h.advance(LIVE_CHESS_TIMING.awayAfterMs);
    await h.service.presence(game.id, { by: 'kid-a' });
    await h.service.sweep();
    const swept = h.service.get(game.id);
    expect(swept.guest.away).toBe(true);
    expect(swept.host.away).toBe(false);
    expect(h.announced.at(-1).event).toBe('away');

    expect((await code(h.service.end(game.id, { by: 'kid-a' }))).code).toBe('partner_present');
    const back = await h.service.presence(game.id, { by: 'kid-b' });
    expect(back.guest.away).toBe(false);
    expect(h.announced.at(-1).event).toBe('back');

    h.advance(LIVE_CHESS_TIMING.endOfferAfterMs);
    await h.service.presence(game.id, { by: 'kid-a' });
    const ended = await h.service.end(game.id, { by: 'kid-a' });
    expect(ended.result).toMatchObject({ reason: 'abandoned', winner: null, by: 'kid-a' });
    expect(h.day.record).not.toHaveBeenCalled();
  });

  it('the sweep expires an offer nobody joins, abandons a game nobody returns to, then forgets it', async () => {
    const h = harness();
    const offer = await h.service.offer({ host: HOST });
    h.advance(LIVE_CHESS_TIMING.offerExpiresAfterMs);
    await h.service.sweep();
    expect(h.service.get(offer.id).result.reason).toBe('expired');

    const game = await started(h);
    h.advance(LIVE_CHESS_TIMING.abandonAfterMs);
    await h.service.sweep();
    expect(h.service.get(game.id).result.reason).toBe('abandoned');

    h.advance(LIVE_CHESS_TIMING.forgetEndedAfterMs);
    await h.service.sweep();
    expect(h.service.list()).toEqual([]);
    expect((await code(h.service.move(game.id, { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' }))).status).toBe(404);
  });

  it('restores a lost game from the host\'s move list, and refuses one that does not replay', async () => {
    const h = harness();
    const restored = await h.service.offer({
      host: HOST,
      restore: { id: 'live-x1', guest: GUEST, hostColor: 'b', moves: [{ from: 'e2', to: 'e4' }, { from: 'e7', to: 'e5' }] },
    });
    expect(restored).toMatchObject({ id: 'live-x1', state: 'playing' });
    expect(restored.host.color).toBe('b');
    expect(restored.moves.map((m) => [m.by, m.san])).toEqual([['kid-b', 'e4'], ['kid-a', 'e5']]);
    const bad = await code(h.service.offer({
      host: HOST, restore: { id: 'live-x2', guest: GUEST, moves: [{ from: 'e2', to: 'e5' }] },
    }));
    expect(bad.code).toBe('invalid_restore');
  });

  it('promotes to a queen unless told otherwise', async () => {
    const h = harness();
    const restored = await h.service.offer({
      host: HOST,
      restore: {
        id: 'live-p',
        guest: GUEST,
        moves: [['a2', 'a4'], ['b7', 'b5'], ['a4', 'b5'], ['a7', 'a6'], ['b5', 'a6'], ['c8', 'b7'], ['a6', 'b7'], ['h7', 'h6']]
          .map(([from, to]) => ({ from, to })),
      },
    });
    const promoted = await h.service.move(restored.id, { by: 'kid-a', ply: 8, from: 'b7', to: 'a8' });
    expect(promoted.moves.at(-1).san).toMatch(/=Q/);
  });

  it('a resignation before both players have moved is not a completed game', async () => {
    const h = harness();
    const game = await started(h);
    await h.service.resign(game.id, { by: 'kid-a' });
    expect(h.day.record).not.toHaveBeenCalled();
  });

  it('a stale offer\'s host is away at once, and the guest may end the game without waiting again', async () => {
    const h = harness();
    const offer = await h.service.offer({ host: HOST });
    h.advance(LIVE_CHESS_TIMING.endOfferAfterMs + 1000);
    await h.service.join(offer.id, { player: GUEST });
    await h.service.sweep();
    expect(h.service.get(offer.id).host.away).toBe(true);
    expect(h.announced.at(-1).event).toBe('end-offered');
    expect((await h.service.end(offer.id, { by: 'kid-b' })).result.reason).toBe('abandoned');
  });

  it('says once more when the one still there may end the game', async () => {
    const h = harness();
    const game = await started(h);
    h.advance(LIVE_CHESS_TIMING.awayAfterMs);
    await h.service.presence(game.id, { by: 'kid-a' });
    await h.service.sweep();
    expect(h.announced.at(-1).event).toBe('away');
    h.advance(LIVE_CHESS_TIMING.endOfferAfterMs - LIVE_CHESS_TIMING.awayAfterMs);
    await h.service.presence(game.id, { by: 'kid-a' });
    await h.service.sweep();
    expect(h.announced.at(-1).event).toBe('end-offered');
    const count = h.announced.length;
    await h.service.sweep();
    expect(h.announced.length).toBe(count);
  });

  it("names each seat's screen in the snapshot", async () => {
    const { service } = harness();
    const offered = await service.offer({ host: { id: 'kid-a', name: 'A' }, deviceId: 'piano' });
    const joined = await service.join(offered.id, { player: { id: 'kid-b', name: 'B' }, deviceId: 'tablet' });
    expect(joined.host.deviceId).toBe('piano');
    expect(joined.guest.deviceId).toBe('tablet');
  });

  describe('a visitor, who is not one of the household', () => {
    const VISITOR = { id: 'visitor-1', name: 'Teacher', visitor: true };
    const FOOLS = [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']];
    const playFools = async (h, id, guestId) => {
      let last;
      for (const [ply, [from, to]] of FOOLS.entries()) last = await h.service.move(id, { by: ply % 2 ? guestId : 'kid-a', ply, from, to });
      return last;
    };

    it('is not recorded when the game finishes; the other player is', async () => {
      const h = harness();
      const joined = await letIn(h, VISITOR);
      expect(joined.host.visitor).toBe(false);
      expect(joined.guest.visitor).toBe(true);
      const ended = await playFools(h, joined.id, 'visitor-1');
      expect(ended.result.reason).toBe('checkmate');
      expect(h.day.record.mock.calls.map(([r]) => [r.learnerId, r.result])).toEqual([['kid-a', 'loss']]);
      expect(Object.keys(ended.boardGameDay)).toEqual(['kid-a']);
    });

    it('is a visitor by the id prefix alone', async () => {
      const h = harness();
      const joined = await letIn(h, { id: 'visitor-2' });
      expect(joined.guest.visitor).toBe(true);
      await playFools(h, joined.id, 'visitor-2');
      expect(h.day.record.mock.calls.map(([r]) => r.learnerId)).toEqual(['kid-a']);
    });

    it('cannot borrow an id without the prefix, and cannot host', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST });
      const borrowed = await code(h.service.join(offer.id, { player: { ...GUEST, visitor: true } }));
      expect(borrowed).toMatchObject({ code: 'invalid_visitor', status: 400 });
      expect(h.service.get(offer.id).guest).toBeNull();
      for (const host of [VISITOR, { id: 'visitor-3' }, { ...HOST, visitor: true }]) {
        expect(await code(h.service.offer({ host }))).toMatchObject({ code: 'invalid_visitor', status: 400 });
      }
      expect(await code(h.service.offer({ host: HOST, restore: { id: 'live-x1', guest: { ...GUEST, visitor: true } } })))
        .toMatchObject({ code: 'invalid_visitor', status: 400 });
      expect(h.service.list()).toHaveLength(1);
    });

    it.each(['true', 1, {}, 'false', 0, null])('takes only true or false for the flag, on any seat: %j', async (visitor) => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST });
      for (const player of [{ ...GUEST, visitor }, { ...VISITOR, visitor }]) {
        expect(await code(h.service.join(offer.id, { player }))).toMatchObject({ code: 'invalid_visitor', status: 400 });
      }
      expect(await code(h.service.offer({ host: { id: 'kim', visitor } }))).toMatchObject({ code: 'invalid_visitor', status: 400 });
      expect((await h.service.join(offer.id, { player: { ...GUEST, visitor: false } })).guest.visitor).toBe(false);
    });

    it('stays a visitor when the game is restored', async () => {
      const { id } = await letIn(harness(), VISITOR);
      const h = harness();
      const restored = await h.service.offer({
        host: HOST, key: KEY,
        restore: { id, guest: VISITOR, guestDeviceId: 'tablet', moves: FOOLS.slice(0, 3).map(([from, to]) => ({ from, to })) },
      });
      expect(restored).toMatchObject({ id, state: 'playing' });
      expect(restored.guest.visitor).toBe(true);
      expect(restored.host.visitor).toBe(false);
      await h.service.move(id, { by: 'visitor-1', ply: 3, from: 'd8', to: 'h4' });
      expect(h.day.record.mock.calls.map(([r]) => r.learnerId)).toEqual(['kid-a']);
    });

    it('leaves an ordinary guest as before', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST });
      const joined = await h.service.join(offer.id, { player: GUEST });
      expect(joined.guest.visitor).toBe(false);
      await playFools(h, offer.id, 'kid-b');
      expect(h.day.record.mock.calls.map(([r]) => [r.learnerId, r.result])).toEqual([['kid-a', 'loss'], ['kid-b', 'win']]);
    });
  });

  describe('a game that waits', () => {
    const HOUR = 3_600_000;
    const E4_E5 = [{ from: 'e2', to: 'e4' }, { from: 'e7', to: 'e5' }];
    const NF3 = { from: 'g1', to: 'f3' };
    const sans = (game) => game.moves.map((m) => m.san);
    const events = (h) => h.announced.map((a) => a.event);
    async function paused(h) {
      const { id } = await started(h);
      await h.service.move(id, { by: 'kid-a', ply: 0, ...E4_E5[0] });
      await h.service.pause(id);
      return id;
    }

    it('a game paused for an hour survives the sweep', async () => {
      const h = harness();
      const id = await paused(h);
      const before = h.announced.length;
      for (let i = 0; i < 60; i += 1) { h.advance(HOUR / 60); await h.service.sweep(); }
      expect(h.service.get(id)).toMatchObject({ state: 'paused', host: { away: false }, guest: { away: false }, endedAt: null });
      expect(h.announced).toHaveLength(before);

      // Both players have their full time to come back, counted from the resume.
      const resumed = await h.service.resume(id);
      expect(resumed).toMatchObject({ state: 'playing', host: { away: false }, guest: { away: false } });
      h.advance(LIVE_CHESS_TIMING.awayAfterMs - 1);
      await h.service.sweep();
      expect(h.service.get(id)).toMatchObject({ host: { away: false }, guest: { away: false } });
      h.advance(1);
      await h.service.sweep();
      expect(h.service.get(id)).toMatchObject({ host: { away: true }, guest: { away: true } });
    });

    it('a player who was away when it paused is not away when it resumes', async () => {
      const h = harness();
      const { id } = await started(h);
      h.advance(LIVE_CHESS_TIMING.endOfferAfterMs);
      await h.service.presence(id, { by: 'kid-a' });
      await h.service.sweep();
      expect(h.service.get(id).guest.away).toBe(true);
      expect((await h.service.pause(id)).guest.away).toBe(false);
      expect((await h.service.resume(id)).guest.away).toBe(false);
      expect((await code(h.service.end(id, { by: 'kid-a' }))).code).toBe('partner_present');
    });

    it('tells everybody once when it pauses and once when it resumes', async () => {
      const h = harness();
      const id = await paused(h);
      await h.service.pause(id);
      await h.service.resume(id);
      await h.service.resume(id);
      expect(events(h)).toEqual(['offered', 'joined', 'moved', 'paused', 'resumed']);
      expect((await h.service.move(id, { by: 'kid-b', ply: 1, ...E4_E5[1] })).state).toBe('playing');
    });

    it('only a game being played can pause, and only a paused one resumes', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST });
      expect((await code(h.service.pause(offer.id))).code).toBe('not_playing');
      expect((await code(h.service.resume(offer.id))).code).toBe('not_paused');
      await h.service.leave(offer.id, { by: 'kid-a' });
      expect((await code(h.service.pause(offer.id))).code).toBe('not_playing');
      expect((await code(h.service.resume(offer.id))).code).toBe('not_paused');
      expect((await code(h.service.pause('live-none'))).status).toBe(404);
    });

    it('leave on a paused game does nothing', async () => {
      const h = harness();
      const id = await paused(h);
      const before = h.service.get(id);
      expect(await h.service.leave(id, { by: 'kid-a' })).toEqual(before);
      expect(await h.service.leave(id, { by: 'kid-b' })).toEqual(before);
      expect(events(h).at(-1)).toBe('paused');
    });

    it('a move on a paused game is refused', async () => {
      const h = harness();
      const id = await paused(h);
      const refused = await code(h.service.move(id, { by: 'kid-b', ply: 1, ...E4_E5[1] }));
      expect(refused).toMatchObject({ code: 'not_playing', status: 409, game: { state: 'paused' } });
      for (const ending of ['resign', 'end']) {
        expect((await code(h.service[ending](id, { by: 'kid-b' }))).code).toBe('not_playing');
      }
      expect(sans(h.service.get(id))).toEqual(['e4']);
    });

    it('a beat on a paused game changes nothing', async () => {
      const h = harness();
      const id = await paused(h);
      const before = h.service.get(id);
      h.advance(HOUR);
      expect(await h.service.presence(id, { by: 'kid-b' })).toEqual(before);
    });

    it('both players can rejoin a paused game', async () => {
      const h = harness();
      const id = await paused(h);
      for (const player of [HOST, GUEST]) {
        expect(await h.service.join(id, { player })).toMatchObject({ id, state: 'paused', guest: { id: 'kid-b' } });
      }
      expect((await h.service.offer({ host: HOST })).id).toBe(id);
      expect((await code(h.service.join(id, { player: { id: 'kid-c' } }))).code).toBe('not_open');
      expect(events(h).at(-1)).toBe('paused');
    });

    it('another piano offering for the host leaves a visitor\'s game that waits as it is', async () => {
      const h = harness();
      const { id } = await letIn(h, { id: 'visitor-1', name: 'Teacher' });
      await h.service.pause(id);
      h.advance(LIVE_CHESS_TIMING.awayAfterMs);
      expect(await h.service.offer({ host: HOST, key: 'another-key-0123456789' })).toMatchObject({ id, state: 'paused' });
      expect(events(h).at(-1)).toBe('paused');
    });

    it('an exported paused game is restored paused', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST, deviceId: 'piano', key: KEY });
      await h.service.join(offer.id, { player: { id: 'visitor-1', name: 'Teacher' }, deviceId: 'laptop' });
      await h.service.answer(offer.id, { key: KEY, visitor: 'visitor-1', yes: true });
      await h.service.move(offer.id, { by: 'kid-a', ply: 0, ...E4_E5[0] });
      await h.service.pause(offer.id);
      const saved = JSON.parse(JSON.stringify(h.service.exportGame(offer.id)));
      expect(saved).toEqual({
        id: offer.id,
        host: { id: 'kid-a', name: 'Kid A', visitor: false, deviceId: 'piano' },
        guest: { id: 'visitor-1', name: 'Teacher', visitor: true, deviceId: 'laptop' },
        hostColor: 'w', moves: [E4_E5[0]], paused: true,
      });

      const after = harness();
      // A visitor's game comes back only with the key it was offered with.
      expect((await code(after.service.offer({ restore: saved }))).code).toBe('approval_required');
      const restored = await after.service.offer({ restore: saved, key: KEY });
      expect(restored).toMatchObject({
        id: offer.id, state: 'paused',
        host: { id: 'kid-a', color: 'w', deviceId: 'piano' },
        guest: { id: 'visitor-1', color: 'b', visitor: true, deviceId: 'laptop' },
      });
      expect(after.service.exportGame(offer.id)).toEqual(saved);
      after.advance(HOUR);
      await after.service.sweep();
      await after.service.resume(offer.id);
      expect((await after.service.move(offer.id, { by: 'visitor-1', ply: 1, ...E4_E5[1] })).moves).toHaveLength(2);
    });

    it('exports a game being played as not paused, with what a pawn became, and nothing that has no two players or is over', async () => {
      const h = harness();
      const moves = [['a2', 'a4'], ['b7', 'b5'], ['a4', 'b5'], ['a7', 'a6'], ['b5', 'a6'], ['c8', 'b7'], ['a6', 'b7'], ['h7', 'h6']]
        .map(([from, to]) => ({ from, to })).concat({ from: 'b7', to: 'a8', promotion: 'n' });
      await h.service.offer({ host: HOST, restore: { id: 'live-p', guest: GUEST, hostColor: 'b', moves } });
      const saved = h.service.exportGame('live-p');
      expect(saved).toMatchObject({ hostColor: 'b', moves, paused: false });
      expect((await harness().service.offer({ host: HOST, restore: saved })).state).toBe('playing');
      await h.service.leave('live-p', { by: 'kid-a' });
      expect(() => h.service.exportGame('live-p')).toThrow(expect.objectContaining({ code: 'not_playing' }));
      const offer = await h.service.offer({ host: HOST });
      expect(() => h.service.exportGame(offer.id)).toThrow(expect.objectContaining({ code: 'not_playing' }));
    });

    it('a restore without a host anywhere is refused', async () => {
      expect((await code(harness().service.offer({ restore: { id: 'live-x1', guest: GUEST } }))).code).toBe('player_required');
    });

    describe('restoring a game that is already there', () => {
      const restoring = (h, over, key = null) => h.service.offer({
        host: HOST, key, restore: { id: 'live-x1', guest: GUEST, hostColor: 'w', moves: E4_E5, ...over },
      });

      it('the longer of two restored move lists wins', async () => {
        const h = harness();
        const first = await restoring(h, {});
        h.advance(1000);
        const longer = await restoring(h, { moves: [...E4_E5, NF3] });
        expect(sans(longer)).toEqual(['e4', 'e5', 'Nf3']);
        expect(longer).toMatchObject({ turn: 'b', createdAt: first.createdAt });
        // Everybody watching is told, with a board their screens take as the newer one.
        expect(events(h)).toEqual(['restored', 'restored']);
        expect(h.announced.at(-1).game).toEqual(longer);
        expect(longer.revision).toBeGreaterThan(first.revision);

        for (const moves of [E4_E5, [...E4_E5, NF3]]) expect(await restoring(h, { moves })).toEqual(longer);
        expect(h.announced).toHaveLength(2);
        expect(h.logger.warn).not.toHaveBeenCalled();
      });

      it.each([
        ['another move in the middle', { moves: [E4_E5[0], { from: 'c7', to: 'c5' }, NF3] }],
        ['another move in an equal list', { moves: [E4_E5[0], { from: 'c7', to: 'c5' }] }],
        ['another guest', { guest: { id: 'kid-c' }, moves: [...E4_E5, NF3] }],
        ['the other colours', { hostColor: 'b', moves: [...E4_E5, NF3] }],
        ['a move that does not replay', { moves: [...E4_E5, { from: 'a1', to: 'a8' }] }],
      ])('keeps the game that is there, and logs it, when the list has %s', async (_what, over) => {
        const h = harness();
        const first = await restoring(h, {});
        expect(await restoring(h, over)).toEqual(first);
        expect(events(h)).toEqual(['restored']);
        expect(h.logger.warn).toHaveBeenCalledWith('chess.live.restore-refused', expect.objectContaining({ gameId: 'live-x1' }));
      });

      it('a longer list that says nothing of a pause leaves a paused game paused', async () => {
        const h = harness();
        await restoring(h, { paused: true });
        expect(await restoring(h, { moves: [...E4_E5, NF3] })).toMatchObject({ state: 'paused', turn: 'b' });
        expect((await restoring(h, {})).state).toBe('paused');
      });

      it('a longer list brings its own pause or play', async () => {
        const h = harness();
        await restoring(h, {});
        const more = [...E4_E5, NF3];
        expect((await restoring(h, { moves: more, paused: true })).state).toBe('paused');
        h.advance(HOUR);
        const playing = await restoring(h, { moves: [...more, { from: 'b8', to: 'c6' }], paused: false });
        expect(playing).toMatchObject({ state: 'playing', host: { away: false }, guest: { away: false } });
        await h.service.sweep();
        expect(h.service.get('live-x1').state).toBe('playing');
      });

      it('a longer list that ends in checkmate records one day for each household player, once', async () => {
        const moves = [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']].map(([from, to]) => ({ from, to }));
        // A visitor's game is handed back by the piano that let them in, under the id it made.
        const sealed = `live-x1-${createHmac('sha256', 'the station').update(`live-x1|kid-a|${KEY}`).digest('hex').slice(0, 24)}`;
        for (const [guest, credited, id, key] of [[GUEST, ['kid-a', 'kid-b'], 'live-x1', null], [{ id: 'visitor-1', name: 'Teacher' }, ['kid-a'], sealed, KEY]]) {
          const h = harness();
          await restoring(h, { id, guest, moves: moves.slice(0, 2), paused: true }, key);
          const over = await restoring(h, { id, guest, moves }, key);
          expect(over).toMatchObject({ state: 'ended', result: { reason: 'checkmate', winner: 'b' } });
          expect(await restoring(h, { id, guest, moves }, key)).toEqual(over);
          expect(h.day.record.mock.calls.map(([r]) => r.learnerId)).toEqual(credited);
          expect(events(h)).toEqual(['restored', 'restored']);
        }
      });

      it('a game that is over stays over', async () => {
        const h = harness();
        await restoring(h, {});
        const over = await h.service.resign('live-x1', { by: 'kid-a' });
        expect(await restoring(h, { moves: [...E4_E5, NF3] })).toEqual(over);
      });
    });

    it('records no day for a pause, and one when the game is finished after it', async () => {
      const h = harness();
      const id = await paused(h);
      h.advance(HOUR);
      await h.service.sweep();
      await h.service.resume(id);
      expect(h.day.record).not.toHaveBeenCalled();
      await h.service.move(id, { by: 'kid-b', ply: 1, ...E4_E5[1] });
      await h.service.resign(id, { by: 'kid-b' });
      expect(h.day.record).toHaveBeenCalledTimes(2);
    });
  });

  describe('somebody at the piano says yes to a visitor first', () => {
    const SAM = { id: 'visitor-1', name: 'Sam', visitor: true };
    const PAT = { id: 'visitor-2', name: 'Pat', visitor: true };
    const offered = async (h) => h.service.offer({ host: HOST, deviceId: 'piano', key: KEY });
    const ask = (h, id, player) => h.service.join(id, { player, deviceId: 'laptop' });
    const answer = (h, id, visitor, yes, key = KEY) => h.service.answer(id, { key, visitor, yes });

    it('a visitor who joins is asking, and has no seat', async () => {
      const h = harness();
      const { id } = await offered(h);
      const asked = await ask(h, id, SAM);
      expect(asked).toMatchObject({ state: 'open', guest: null, asking: [{ id: 'visitor-1', name: 'Sam' }], refused: [] });
      expect(h.announced.at(-1)).toMatchObject({ event: 'asked', game: { asking: [{ id: 'visitor-1' }] } });
      // A second press is the same request.
      const count = h.announced.length;
      expect((await ask(h, id, SAM)).asking).toHaveLength(1);
      expect(h.announced).toHaveLength(count);
      expect((await code(h.service.move(id, { by: 'visitor-1', ply: 0, from: 'e2', to: 'e4' }))).code).toBe('not_a_player');
    });

    it('Yes starts the game with them, and nobody is asking any more', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      await ask(h, id, PAT);
      const started = await answer(h, id, 'visitor-1', true);
      expect(started).toMatchObject({
        state: 'playing', asking: [], guest: { id: 'visitor-1', name: 'Sam', visitor: true, deviceId: 'laptop' },
      });
      expect(h.announced.at(-1).event).toBe('joined');
      expect((await ask(h, id, SAM)).guest.id).toBe('visitor-1');
      expect(await code(ask(h, id, PAT))).toMatchObject({ code: 'not_open', status: 409 });
      // The same Yes sent twice is one game.
      expect((await answer(h, id, 'visitor-1', true)).state).toBe('playing');
      expect(await code(answer(h, id, 'visitor-2', true))).toMatchObject({ code: 'not_open', status: 409 });
    });

    it('No leaves the offer open for somebody else, and that visitor cannot ask for it again', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      const refused = await answer(h, id, 'visitor-1', false);
      expect(refused).toMatchObject({ state: 'open', guest: null, asking: [], refused: ['visitor-1'] });
      expect((await answer(h, id, 'visitor-1', false)).refused).toEqual(['visitor-1']);
      expect(await code(ask(h, id, SAM))).toMatchObject({ code: 'visitor_refused', status: 409 });
      expect(await code(answer(h, id, 'visitor-1', true))).toMatchObject({ code: 'not_asking', status: 409 });
      await ask(h, id, PAT);
      expect((await answer(h, id, 'visitor-2', true)).guest.id).toBe('visitor-2');
    });

    it('a No counts for that offer only', async () => {
      const h = harness();
      const first = await offered(h);
      await ask(h, first.id, SAM);
      await answer(h, first.id, 'visitor-1', false);
      await h.service.leave(first.id, { by: 'kid-a' });
      const next = await offered(h);
      expect((await ask(h, next.id, SAM)).asking).toHaveLength(1);
    });

    it('only the piano that made the offer answers, and only about somebody who is asking', async () => {
      const h = harness();
      const { id } = await offered(h);
      expect(await code(answer(h, id, 'visitor-1', true))).toMatchObject({ code: 'not_asking', status: 409 });
      await ask(h, id, SAM);
      for (const key of [undefined, null, '', 'another-key-0123456789', { length: 20 }]) {
        expect(await code(h.service.answer(id, { key, visitor: 'visitor-1', yes: true, by: 'kid-a' })))
          .toMatchObject({ code: 'not_the_piano', status: 409 });
      }
      for (const yes of [undefined, 'true', 1, null]) {
        expect(await code(h.service.answer(id, { key: KEY, visitor: 'visitor-1', yes }))).toMatchObject({ code: 'invalid_answer', status: 400 });
      }
      expect(await code(h.service.answer('live-nope', { key: KEY, visitor: 'visitor-1', yes: true }))).toMatchObject({ status: 404 });
      expect(h.service.get(id)).toMatchObject({ state: 'open', guest: null });
    });

    it('never says the key', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      await answer(h, id, 'visitor-1', true);
      await code(answer(h, id, 'visitor-1', true, 'another-key-0123456789'));
      expect(JSON.stringify([h.announced, h.service.list(), h.logger.info.mock.calls])).not.toContain(KEY);
    });

    it('refuses a key that is not one', async () => {
      const h = harness();
      for (const key of ['short', 7, 'x'.repeat(65), 'with a space 0123456789']) {
        expect(await code(h.service.offer({ host: HOST, key }))).toMatchObject({ code: 'invalid_key', status: 400 });
      }
    });

    it('a request goes away after 30 s of silence, and stays while they are there', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      h.advance(20_000);
      await h.service.presence(id, { by: 'visitor-1' });
      h.advance(20_000);
      await h.service.sweep();
      expect(h.service.get(id).asking).toHaveLength(1);
      h.advance(10_000);
      // Gone at once, also before the next sweep tells the screens.
      expect(h.service.get(id).asking).toEqual([]);
      expect(await code(answer(h, id, 'visitor-1', true))).toMatchObject({ code: 'not_asking' });
      const count = h.announced.length;
      await h.service.sweep();
      expect(h.announced.slice(count).map(({ event }) => event)).toEqual(['stopped-asking']);
      // A late beat does not ask again. A press does.
      expect((await h.service.presence(id, { by: 'visitor-1' })).asking).toEqual([]);
      expect((await ask(h, id, SAM)).asking).toHaveLength(1);
    });

    it('a visitor can stop asking, also when it is too late to matter', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      expect(await h.service.leave(id, { by: 'visitor-1' })).toMatchObject({ state: 'open', asking: [], refused: [] });
      expect(h.announced.at(-1).event).toBe('stopped-asking');
      await h.service.join(id, { player: GUEST });
      expect((await h.service.leave(id, { by: 'visitor-1' })).state).toBe('playing');
      expect((await h.service.presence(id, { by: 'visitor-1' })).state).toBe('playing');
    });

    it('keeps the order of asking, and only so many at a time', async () => {
      const h = harness();
      const { id } = await offered(h);
      const names = ['a', 'b', 'c', 'd'];
      for (const name of names) await ask(h, id, { id: `visitor-${name}` });
      await h.service.presence(id, { by: 'visitor-a' });
      expect(h.service.get(id).asking.map((each) => each.id)).toEqual(names.map((name) => `visitor-${name}`));
      expect(await code(ask(h, id, { id: 'visitor-e' }))).toMatchObject({ code: 'too_many_asking', status: 409 });
      await answer(h, id, 'visitor-a', false);
      expect((await ask(h, id, { id: 'visitor-e' })).asking.map((each) => each.id)).toEqual(['visitor-b', 'visitor-c', 'visitor-d', 'visitor-e']);
    });

    it('a household member still joins at once, past whoever is asking', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      expect(await h.service.join(id, { player: GUEST })).toMatchObject({ state: 'playing', guest: { id: 'kid-b' }, asking: [] });
    });

    it('requests end with the offer', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      expect(await h.service.leave(id, { by: 'kid-a' })).toMatchObject({ state: 'ended', asking: [] });
      expect(await code(answer(h, id, 'visitor-1', true))).toMatchObject({ code: 'not_open' });
    });

    it('an offer without a key has nobody to ask, so no visitor gets in', async () => {
      const h = harness();
      const { id } = await h.service.offer({ host: HOST });
      expect(await code(ask(h, id, SAM))).toMatchObject({ code: 'nobody_to_ask', status: 409 });
      expect(await code(h.service.answer(id, { visitor: 'visitor-1', yes: true }))).toMatchObject({ code: 'not_the_piano' });
    });

    describe('a rematch', () => {
      const SECRET = 'visitor-secret-0123456789';
      const WITH = { ...SAM, secret: SECRET };
      const NEXT = 'next-key-0123456789';
      const over = async (h, end = (id) => h.service.resign(id, { by: 'visitor-1' })) => {
        const game = await letIn(h, WITH);
        await end(game.id);
        return game;
      };
      const again = (h, id, rematch = {}) => h.service.offer({ host: HOST, key: NEXT, rematch: { id, key: KEY, ...rematch } });

      it('that the piano asks for needs no second yes, for that visitor only', async () => {
        const h = harness();
        const first = await over(h);
        const { id } = await again(h, first.id);
        // The id is in every list of games. The secret is not.
        expect(await ask(h, id, SAM)).toMatchObject({ state: 'open', guest: null });
        await h.service.leave(id, { by: 'visitor-1' });
        expect((await ask(h, id, { ...SAM, secret: 'somebody-elses-0123456789' })).state).toBe('open');
        expect(JSON.stringify([h.announced, h.service.list(), h.logger.info.mock.calls])).not.toContain(SECRET);
        expect(await ask(h, id, WITH)).toMatchObject({ state: 'playing', guest: { id: 'visitor-1' }, host: { color: 'b' } });
      });

      it('is not what an ordinary new offer is', async () => {
        const h = harness();
        await over(h);
        const { id } = await offered(h);
        expect((await ask(h, id, WITH)).state).toBe('open');
      });

      it.each([
        ['after the host left the game', (h) => (id) => h.service.leave(id, { by: 'kid-a' }), {}],
        ['after the host stayed away', (h) => async () => { h.advance(LIVE_CHESS_TIMING.abandonAfterMs); await h.service.sweep(); }, {}],
        ['with the key of another piano', () => null, { key: 'another-key-0123456789' }],
        ['of a game that is not there', () => null, { id: 'live-nope' }],
      ])('gives no pass %s', async (_what, end, rematch) => {
        const h = harness();
        const first = await over(h, end(h) ?? undefined);
        const { id } = await again(h, first.id, rematch);
        expect((await ask(h, id, WITH)).state).toBe('open');
      });

      it('ends when the host goes silent without leaving, also once they are back', async () => {
        const h = harness();
        const first = await over(h);
        const next = await again(h, first.id);
        h.advance(LIVE_CHESS_TIMING.awayAfterMs);
        expect(await ask(h, next.id, WITH)).toMatchObject({ state: 'open', guest: null, asking: [{ id: 'visitor-1' }] });
        await h.service.leave(next.id, { by: 'visitor-1', secret: SECRET });
        // The app starts again and is handed its own offer.
        expect((await h.service.offer({ host: HOST, key: NEXT })).id).toBe(next.id);
        await h.service.presence(next.id, { by: 'kid-a' });
        expect((await ask(h, next.id, WITH)).state).toBe('open');
      });

      it('lasts while the host is there', async () => {
        const h = harness();
        const first = await over(h);
        const next = await again(h, first.id);
        for (let beat = 0; beat < 9; beat += 1) { h.advance(20_000); await h.service.presence(next.id, { by: 'kid-a' }); }
        expect((await ask(h, next.id, WITH)).state).toBe('playing');
      });

      it('ends when the host leaves the next offer', async () => {
        const h = harness();
        const first = await over(h);
        const next = await again(h, first.id);
        await h.service.leave(next.id, { by: 'kid-a' });
        const { id } = await offered(h);
        expect((await ask(h, id, WITH)).state).toBe('open');
      });
    });

    it('nobody else can take a request back or keep it up, for a visitor who sent a secret', async () => {
      const h = harness();
      const { id } = await offered(h);
      const secret = 'visitor-secret-0123456789';
      await ask(h, id, { ...SAM, secret });
      expect((await h.service.leave(id, { by: 'visitor-1' })).asking).toHaveLength(1);
      h.advance(20_000);
      await h.service.presence(id, { by: 'visitor-1' });
      h.advance(10_000);
      expect(h.service.get(id).asking).toEqual([]);
      await ask(h, id, { ...SAM, secret });
      expect((await h.service.leave(id, { by: 'visitor-1', secret })).asking).toEqual([]);
    });

    it('a game with a visitor is handed back only by the piano that offered it', async () => {
      const { id } = await letIn(harness(), SAM);
      const open = await offered(harness());
      const h = harness();
      const restore = { id, guest: SAM, hostColor: 'w', moves: [] };
      for (const [by, facts] of [
        [{ host: HOST }, restore],
        [{ host: HOST, key: 'another-key-0123456789' }, restore],
        [{ host: GUEST, key: KEY }, restore],
        [{ host: HOST, key: KEY }, { ...restore, id: 'live-x1' }],
        // The offer a piano was waiting on when the station restarted.
        [{ host: HOST }, { ...restore, id: open.id }],
      ]) {
        expect(await code(h.service.offer({ ...by, restore: facts }))).toMatchObject({ code: 'approval_required', status: 409 });
      }
      expect(h.service.list()).toEqual([]);
      expect(await h.service.offer({ host: HOST, key: KEY, restore })).toMatchObject({ id, state: 'playing' });
    });

    it('a restore of an offer still open seats nobody', async () => {
      const h = harness();
      const { id } = await offered(h);
      expect(await h.service.offer({ host: HOST, key: KEY, restore: { id, guest: SAM } })).toMatchObject({ state: 'open', guest: null });
    });

    it('a second piano neither takes nor ends what is open on the first while the child is there', async () => {
      const other = { host: HOST, key: 'another-key-0123456789' };
      const h = harness();
      const { id } = await offered(h);
      const refusal = await code(h.service.offer(other));
      expect(refusal).toMatchObject({ code: 'open_elsewhere', status: 409 });
      expect(h.service.get(id).state).toBe('open');
      await ask(h, id, SAM);
      await answer(h, id, 'visitor-1', true);
      expect(await code(h.service.offer(other))).toMatchObject({ code: 'open_elsewhere' });
      expect(h.service.get(id).state).toBe('playing');
      // A piano that went away does not hold the child back, and never hands over the visitor it let in.
      h.advance(LIVE_CHESS_TIMING.awayAfterMs);
      const mine = await h.service.offer(other);
      expect(mine).toMatchObject({ state: 'open', guest: null });
      expect(h.service.get(id).state).toBe('ended');
    });

    it('an offer without a key gives way to one with a key, so an old page is cured by a reload', async () => {
      const h = harness();
      const old = await h.service.offer({ host: HOST });
      const next = await offered(h);
      expect(next.id).not.toBe(old.id);
      expect(h.service.get(old.id).result.reason).toBe('withdrawn');
      expect((await ask(h, next.id, SAM)).asking).toHaveLength(1);
    });

    it.each([
      ['an account of somebody else', { id: 'stranger', name: 'Sam' }],
      ['another spelling of the prefix', { id: 'Visitor-1', name: 'Sam' }],
      ['one that says it is no visitor', { id: 'stranger', name: 'Sam', visitor: false }],
    ])('asks whoever is not on the household list: %s', async (_what, player) => {
      const h = harness();
      const { id } = await offered(h);
      expect(await ask(h, id, player)).toMatchObject({ state: 'open', guest: null, asking: [{ id: player.id }] });
      expect((await h.service.leave(id, { by: player.id })).asking).toEqual([]);
      await ask(h, id, player);
      expect((await answer(h, id, player.id, true)).guest).toMatchObject({ id: player.id, visitor: true });
      // Handing their game back needs the key as well.
      const h2 = harness();
      expect(await code(h2.service.offer({ host: HOST, restore: { id, guest: player } }))).toMatchObject({ code: 'approval_required', status: 409 });
      expect((await h2.service.offer({ host: HOST, key: KEY, restore: { id, guest: { ...player, visitor: true } } })).guest.visitor).toBe(true);
    });

    it.each([
      ['fails', () => { throw new Error('unreadable'); }],
      ['is not there', undefined],
    ])('asks everybody when the household list %s', async (_what, isHousehold) => {
      let readable = true;
      const h = harness({ isHousehold: (id) => (readable ? AT_HOME.includes(id) : isHousehold?.(id)) });
      const { id } = await offered(h);
      readable = false;
      expect(await ask(h, id, GUEST)).toMatchObject({ state: 'open', guest: null });
      // Nobody is known to live here, so nobody can host either.
      expect(await code(h.service.offer({ host: { id: 'kid-b' }, key: KEY }))).toMatchObject({ code: 'invalid_visitor', status: 400 });
    });

    it.each([
      ['hands back a game with a child', { restore: { id: 'live-x', guest: GUEST } }],
      ['hands back a game with a child, with a key', { key: KEY, restore: { id: 'live-x', guest: GUEST } }],
      ['offers a game', { key: KEY }],
    ])('nobody from outside the household hosts: a stranger who %s', async (_what, body) => {
      const h = harness();
      const mine = await h.service.offer({ host: { id: GUEST.id, name: GUEST.name }, key: 'another-key-0123456789' });
      for (const id of ['stranger', 'Visitor-1']) {
        expect(await code(h.service.offer({ host: { id, name: 'Sam' }, ...body }))).toMatchObject({ code: 'invalid_visitor', status: 400 });
      }
      expect(h.service.list().map(({ id }) => id)).toEqual([mine.id]);
    });

    it('a Cancel that comes just after the Yes ends the game, and nothing is counted', async () => {
      const h = harness();
      const game = await letIn(h, SAM);
      expect(await h.service.leave(game.id, { by: 'visitor-1' })).toMatchObject({ state: 'ended', result: { reason: 'left', by: 'visitor-1' } });
      expect(h.day.record).not.toHaveBeenCalled();
    });

    it('an offer does not run out under a request, for at most 30 seconds', async () => {
      const h = harness();
      const { id } = await offered(h);
      h.advance(LIVE_CHESS_TIMING.offerExpiresAfterMs - 5_000);
      await ask(h, id, SAM);
      h.advance(5_000);
      await h.service.sweep();
      expect(h.service.get(id).state).toBe('open');
      h.advance(20_000);
      await ask(h, id, SAM);
      h.advance(10_000);
      await h.service.sweep();
      expect(h.service.get(id).result.reason).toBe('expired');
    });

    it('tells a visitor without a seat that they are not playing, without a 403', async () => {
      const h = harness();
      const { id } = await offered(h);
      await ask(h, id, SAM);
      for (const action of ['move', 'resign', 'end']) {
        expect(await code(h.service[action](id, { by: 'visitor-1' }))).toMatchObject({ code: 'not_a_player', status: 409 });
      }
    });

    it('hands the same offer back to the same piano, and to a call', async () => {
      const h = harness();
      const { id } = await offered(h);
      expect((await offered(h)).id).toBe(id);
      expect((await h.service.offer({ host: HOST })).id).toBe(id);
      await h.service.join(id, { player: GUEST });
      expect((await h.service.offer({ host: HOST, key: 'another-key-0123456789' })).id).toBe(id);
    });
  });
});
