import { describe, expect, it, vi } from 'vitest';
import { LiveChessService, LIVE_CHESS_TIMING } from './LiveChessService.mjs';

const HOST = { id: 'kid-a', name: 'Kid A' };
const GUEST = { id: 'kid-b', name: 'Kid B' };

function harness({ budget = null, boardGameDay = undefined } = {}) {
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
    guestBudget: budget,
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

  it('meters the guest on beats, refuses a join with no time left, and ends a game when time runs out', async () => {
    const budget = {
      balance: vi.fn(async ({ learnerId }) => (learnerId === 'kid-c'
        ? { enabled: true, limited: true, secondsLeft: 0 }
        : { enabled: true, limited: true, secondsLeft: 600 })),
      open: vi.fn(async () => ({ enabled: true, sessionId: 's1', cumulativeSeconds: 30 })),
      settle: vi.fn(async ({ cumulativeSeconds }) => ({ depleted: cumulativeSeconds >= 70 })),
      close: vi.fn(async () => ({ ok: true })),
    };
    const h = harness({ budget });
    const offer = await h.service.offer({ host: HOST });
    expect((await code(h.service.join(offer.id, { player: { id: 'kid-c' }, deviceId: 'tablet' }))).code).toBe('out_of_time');
    await h.service.join(offer.id, { player: GUEST, deviceId: 'tablet' });
    expect(budget.open).toHaveBeenCalledWith({ learnerId: 'kid-b', deviceId: 'tablet' });

    h.advance(10_000);
    await h.service.presence(offer.id, { by: 'kid-b' });
    expect(budget.settle).toHaveBeenLastCalledWith({ sessionId: 's1', learnerId: 'kid-b', cumulativeSeconds: 40 });
    // A long gap is credited at most one beat's worth.
    h.advance(300_000);
    await h.service.presence(offer.id, { by: 'kid-b' });
    expect(budget.settle).toHaveBeenLastCalledWith({ sessionId: 's1', learnerId: 'kid-b', cumulativeSeconds: 60 });
    // The host's beats never charge the guest.
    await h.service.presence(offer.id, { by: 'kid-a' });
    expect(budget.settle).toHaveBeenCalledTimes(2);

    h.advance(10_000);
    const ended = await h.service.presence(offer.id, { by: 'kid-b' });
    expect(ended.result.reason).toBe('out_of_time');
    expect(budget.close).toHaveBeenCalledWith({ sessionId: 's1', learnerId: 'kid-b', cumulativeSeconds: 70 });
  });

  it('a guest who joins from no device uses no game time, on any beat', async () => {
    const budget = { balance: vi.fn(async () => ({ enabled: true, limited: true, secondsLeft: 0 })), open: vi.fn(), settle: vi.fn(), close: vi.fn() };
    const h = harness({ budget });
    const offer = await h.service.offer({ host: HOST });
    await h.service.join(offer.id, { player: GUEST });
    h.advance(10_000);
    expect((await h.service.presence(offer.id, { by: 'kid-b' })).state).toBe('playing');
    for (const call of [budget.balance, budget.open, budget.settle]) expect(call).not.toHaveBeenCalled();
  });

  it('a failing budget fails open', async () => {
    const budget = {
      balance: vi.fn(async () => { throw new Error('down'); }),
      open: vi.fn(async () => { throw new Error('down'); }),
      settle: vi.fn(),
      close: vi.fn(),
    };
    const h = harness({ budget });
    const game = await started(h);
    expect(game.state).toBe('playing');
    await h.service.presence(game.id, { by: 'kid-b' });
    expect(budget.settle).not.toHaveBeenCalled();
    expect(h.logger.warn).toHaveBeenCalledWith('chess.live.budget-failed', expect.objectContaining({ step: 'open' }));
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

  it('never overwrites a result that landed while a beat was settling the budget', async () => {
    let release;
    const budget = {
      balance: async () => ({ enabled: true, limited: true, secondsLeft: 600 }),
      open: async () => ({ enabled: true, sessionId: 's1', cumulativeSeconds: 0 }),
      settle: () => new Promise((resolve) => { release = () => resolve({ depleted: true }); }),
      close: async () => ({ ok: true }),
    };
    const h = harness({ budget });
    const game = await started(h);
    const beat = h.service.presence(game.id, { by: 'kid-b' });
    await h.service.resign(game.id, { by: 'kid-a' });
    release();
    await beat;
    expect(h.service.get(game.id).result.reason).toBe('resigned');
  });

  it('a second player cannot take a seat taken while the first join was checking the budget', async () => {
    let release;
    const budget = {
      balance: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ enabled: false }); }))
        .mockResolvedValue({ enabled: false }),
      open: async () => ({ enabled: false }),
    };
    const h = harness({ budget });
    const offer = await h.service.offer({ host: HOST });
    const slow = h.service.join(offer.id, { player: { id: 'kid-c' }, deviceId: 'tablet' });
    await h.service.join(offer.id, { player: GUEST });
    release();
    expect((await code(slow)).code).toBe('not_open');
    expect(h.service.get(offer.id).guest.id).toBe('kid-b');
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

  it("names each seat's screen in the snapshot, so a restore can reopen the guest's time against it", async () => {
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
    const emptyBudget = () => ({
      balance: vi.fn(async () => ({ enabled: true, limited: true, secondsLeft: 0 })),
      open: vi.fn(async () => ({ enabled: true, sessionId: 's1', cumulativeSeconds: 0 })),
      settle: vi.fn(), close: vi.fn(),
    });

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

    it('starts no game clock and is not refused for having no time, even from a device', async () => {
      const budget = emptyBudget();
      const h = harness({ budget });
      const offer = await h.service.offer({ host: HOST });
      await h.service.join(offer.id, { player: VISITOR, deviceId: 'tablet' });
      h.advance(10_000);
      expect((await h.service.presence(offer.id, { by: 'visitor-1' })).state).toBe('playing');
      await h.service.resign(offer.id, { by: 'visitor-1' });
      for (const call of [budget.balance, budget.open, budget.settle, budget.close]) expect(call).not.toHaveBeenCalled();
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

    it('stays a visitor when the game is restored', async () => {
      const budget = emptyBudget();
      const h = harness({ budget });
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
      expect(budget.open).not.toHaveBeenCalled();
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
});
