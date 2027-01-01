import { describe, expect, it, vi } from 'vitest';
import { LiveChessService, LIVE_CHESS_TIMING } from './LiveChessService.mjs';

const HOST = { id: 'kid-a', name: 'Kid A' };
const GUEST = { id: 'kid-b', name: 'Kid B' };

function harness({ boardGameDay = undefined } = {}) {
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
    expect(stranger).toMatchObject({ code: 'not_a_player', status: 403 });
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
      const offer = await h.service.offer({ host: HOST });
      const joined = await h.service.join(offer.id, { player: VISITOR });
      expect(joined.host.visitor).toBe(false);
      expect(joined.guest.visitor).toBe(true);
      const ended = await playFools(h, offer.id, 'visitor-1');
      expect(ended.result.reason).toBe('checkmate');
      expect(h.day.record.mock.calls.map(([r]) => [r.learnerId, r.result])).toEqual([['kid-a', 'loss']]);
      expect(Object.keys(ended.boardGameDay)).toEqual(['kid-a']);
    });

    it('is a visitor by the id prefix alone', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST });
      const joined = await h.service.join(offer.id, { player: { id: 'visitor-2' } });
      expect(joined.guest.visitor).toBe(true);
      await playFools(h, offer.id, 'visitor-2');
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
      const h = harness();
      const restored = await h.service.offer({
        host: HOST,
        restore: {
          id: 'live-x1', guest: VISITOR, guestDeviceId: 'tablet',
          moves: FOOLS.slice(0, 3).map(([from, to]) => ({ from, to })),
        },
      });
      expect(restored.guest.visitor).toBe(true);
      expect(restored.host.visitor).toBe(false);
      await h.service.move('live-x1', { by: 'visitor-1', ply: 3, from: 'd8', to: 'h4' });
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

    it('an exported paused game is restored paused', async () => {
      const h = harness();
      const offer = await h.service.offer({ host: HOST, deviceId: 'piano' });
      await h.service.join(offer.id, { player: { id: 'visitor-1', name: 'Teacher' }, deviceId: 'laptop' });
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
      const restored = await after.service.offer({ restore: saved });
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
      const restoring = (h, over) => h.service.offer({
        host: HOST, restore: { id: 'live-x1', guest: GUEST, hostColor: 'w', moves: E4_E5, ...over },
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
        for (const [guest, credited] of [[GUEST, ['kid-a', 'kid-b']], [{ id: 'visitor-1', name: 'Teacher' }, ['kid-a']]]) {
          const h = harness();
          await restoring(h, { guest, moves: moves.slice(0, 2), paused: true });
          const over = await restoring(h, { guest, moves });
          expect(over).toMatchObject({ state: 'ended', result: { reason: 'checkmate', winner: 'b' } });
          expect(await restoring(h, { guest, moves })).toEqual(over);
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
});
