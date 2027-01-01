import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import incident from '../../../../games/chess/portable/__fixtures__/incident-74ply.json';
import { useChessAuthority, RESUME_MAX_IDLE_MS } from './useChessAuthority.js';

const USER = 'learner';
const E4 = { from: 'e2', to: 'e4' };
const serverReply = (over = {}) => async () => ({
  window_days: 3,
  game: { game_id: incident.game_id, pinned: false, age_ms: 45776902, record: incident, ...over },
});

beforeEach(() => { window.localStorage.clear(); });

describe('durable resume from the server copy', () => {
  it('rebuilds the exact final position of the real incident game when there is no local checkpoint', async () => {
    const { result } = renderHook(() => useChessAuthority({ userId: USER, seed: 7, fetchResumable: serverReply() }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const history = result.current.session.state.history;
    expect(history).toHaveLength(74);
    expect(history.at(-1)).toMatchObject({ from: 'e4', to: 'd5' });
    expect(result.current.resumeInfo).toMatchObject({ source: 'server', gameId: incident.game_id, plies: 74 });
    // The authority's own board must be the archived one, move for move.
    const { applyMove } = await import('../../../../../__capabilities/gaming/portable/rulesets/chess/engine.mjs');
    let fen = incident.initial_fen;
    for (const m of history) fen = applyMove(fen, { from: m.from, to: m.to, promotion: m.promotion }).fen;
    expect(fen).toBe(incident.final_fen);
  });

  it('the incident: a checkpoint idle 12.7h defers to the server copy', async () => {
    const first = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: async () => null }));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { await first.result.current.move(E4); });
    first.unmount();
    const realNow = Date.now;
    Date.now = () => realNow() + 12.7 * 3600e3;
    try {
      const second = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: serverReply() }));
      await waitFor(() => expect(second.result.current.ready).toBe(true));
      expect(second.result.current.session.state.history).toHaveLength(74);
    } finally { Date.now = realNow; }
  });

  it('a fresh local checkpoint that continues the server game is used, and the server copy is left alone', async () => {
    const first = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: async () => null }));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { await first.result.current.move({ from: incident.moves[0].from, to: incident.moves[0].to }); });
    first.unmount();
    const short = { ...incident, moves: incident.moves.slice(0, 1) };
    const second = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: serverReply({ record: short }) }));
    await waitFor(() => expect(second.result.current.ready).toBe(true));
    expect(second.result.current.session.state.history).toHaveLength(1);
    expect(second.result.current.resumeInfo).toBeNull();
  });

  it('a pinned server game beats even a fresh local checkpoint', async () => {
    const first = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: async () => null }));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { await first.result.current.move(E4); });
    first.unmount();
    const second = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: serverReply({ pinned: true }) }));
    await waitFor(() => expect(second.result.current.ready).toBe(true));
    expect(second.result.current.session.state.history).toHaveLength(74);
    expect(second.result.current.resumeInfo.pinned).toBe(true);
  });

  it('an unusable server copy (wrong player colour) is ignored and starts a new game', async () => {
    const { result } = renderHook(() => useChessAuthority({
      userId: USER, seed: 1, playerColor: 'b', fetchResumable: serverReply(),
    }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.session.state.history).toEqual([]);
  });

  it('a guest never asks the server', async () => {
    const ask = vi.fn(async () => null);
    const { result } = renderHook(() => useChessAuthority({ seed: 1, fetchResumable: ask }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(ask).not.toHaveBeenCalled();
  });

  it('indexes the rebuilt server game so the next start resumes it and reclaim keeps it', async () => {
    const { result } = renderHook(() => useChessAuthority({ userId: USER, seed: 7, fetchResumable: serverReply() }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const id = result.current.session.header.session_id;
    expect(window.localStorage.getItem(`gaming:piano-chess:active:${USER}`)).toBe(id);
    expect(window.localStorage.getItem(`gaming:piano-chess:snapshot:${id}`)).not.toBe(null);
  });

  it('a second player starting chess on the same screen does not sweep the first player\'s rebuilt game', async () => {
    const first = renderHook(() => useChessAuthority({ userId: USER, seed: 7, fetchResumable: serverReply() }));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    const id = first.result.current.session.header.session_id;
    const other = renderHook(() => useChessAuthority({ userId: 'sibling', seed: 1, fetchResumable: async () => null }));
    await waitFor(() => expect(other.result.current.ready).toBe(true));
    expect(window.localStorage.getItem(`gaming:piano-chess:snapshot:${id}`)).not.toBe(null);
    // White to move in the incident's final position; a2-a3 is legal there.
    await act(async () => { await first.result.current.move({ from: 'a2', to: 'a3' }); });
    expect(first.result.current.session.state.history).toHaveLength(75);
  });

  it('play again after a resume gives an empty board', async () => {
    const { result } = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: serverReply() }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.reset(9); });
    expect(result.current.session.state.history).toEqual([]);
    expect(RESUME_MAX_IDLE_MS).toBeGreaterThan(0);
  });
});

describe('a game with a reply that did not come from the server', () => {
  const open = async (fetchResumable = async () => null) => {
    const view = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable }));
    await waitFor(() => expect(view.result.current.ready).toBe(true));
    return view;
  };

  it('stays unranked through a reload, and the next game is ranked again', async () => {
    const first = await open();
    expect(first.result.current.rankedRef.current).toBe(true);
    await act(async () => { await first.result.current.move(E4); });
    act(() => { first.result.current.markUnranked(); });
    first.unmount();
    const second = await open();
    expect(second.result.current.session.state.history).toHaveLength(1);
    expect(second.result.current.rankedRef.current).toBe(false);
    await act(async () => { await second.result.current.reset(9); });
    expect(second.result.current.rankedRef.current).toBe(true);
    second.unmount();
    expect((await open()).result.current.rankedRef.current).toBe(true);
  });

  it('stays unranked when it is rebuilt from the server copy, and after that copy is reloaded here', async () => {
    const first = await open(serverReply({ record: { ...incident, ranked: false } }));
    expect(first.result.current.session.state.history).toHaveLength(74);
    expect(first.result.current.rankedRef.current).toBe(false);
    first.unmount();
    expect((await open()).result.current.rankedRef.current).toBe(false);
  });

  it('a local copy that continues an unranked server game is unranked too; an old copy without the field is ranked', async () => {
    const first = await open();
    await act(async () => { await first.result.current.move({ from: incident.moves[0].from, to: incident.moves[0].to }); });
    first.unmount();
    const short = { ...incident, moves: incident.moves.slice(0, 1) };
    const old = await open(serverReply({ record: short }));
    expect(old.result.current.rankedRef.current).toBe(true);
    old.unmount();
    expect((await open(serverReply({ record: { ...short, ranked: false } }))).result.current.rankedRef.current).toBe(false);
  });

  const HELP = { hints: 1, bestMoves: 0, takebacks: 2 };
  const serverHelp = (help, record = incident) => serverReply({ record: { ...record, help } });

  it('keeps the help a game took through a reload, and the next game starts at none', async () => {
    const first = await open();
    await act(async () => { await first.result.current.move(E4); });
    act(() => { for (const kind of ['hints', 'takebacks', 'takebacks']) first.result.current.addHelp(kind); });
    expect(first.result.current.helpUsed).toEqual(HELP);
    first.unmount();
    const second = await open();
    expect(second.result.current.helpUsed).toEqual(HELP);
    await act(async () => { await second.result.current.reset(9); });
    expect(second.result.current.helpUsed).toEqual({ hints: 0, bestMoves: 0, takebacks: 0 });
    second.unmount();
    expect((await open()).result.current.helpUsed).toEqual({ hints: 0, bestMoves: 0, takebacks: 0 });
  });

  it('takes the help from the server copy, and the higher count when both copies are the same game', async () => {
    const first = await open(serverHelp({ hints: 3, best_moves: 1, takebacks: 0 }));
    expect(first.result.current.helpUsed).toEqual({ hints: 3, bestMoves: 1, takebacks: 0 });
    act(() => { first.result.current.addHelp('takebacks'); });
    first.unmount();
    // The server has not heard of the takeback; this screen has.
    const second = await open(serverHelp({ hints: 3, best_moves: 1, takebacks: 0 }));
    expect(second.result.current.helpUsed).toEqual({ hints: 3, bestMoves: 1, takebacks: 1 });
  });

  it('a takeback this screen kept is not lost when the longer server copy is the one resumed', async () => {
    const first = await open();
    await act(async () => { await first.result.current.move({ from: incident.moves[0].from, to: incident.moves[0].to }); });
    act(() => { first.result.current.addHelp('takebacks'); });
    first.unmount();
    const second = await open(serverHelp({ hints: 0, best_moves: 0, takebacks: 0 }));
    expect(second.result.current.session.state.history).toHaveLength(74);
    expect(second.result.current.helpUsed.takebacks).toBe(1);
  });

  it('help on another game is not carried into the one resumed from the server', async () => {
    const first = await open();
    await act(async () => { await first.result.current.move({ from: 'a2', to: 'a3' }); });
    act(() => { first.result.current.addHelp('hints'); first.result.current.markUnranked(); });
    first.unmount();
    const second = await open(serverHelp({ hints: 0, best_moves: 0, takebacks: 0 }));
    expect(second.result.current.helpUsed.hints).toBe(0);
    expect(second.result.current.rankedRef.current).toBe(true);
  });

  it('a hint asked for before the saved game is found belongs to that game', async () => {
    let answer;
    const view = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: () => new Promise((resolve) => { answer = resolve; }) }));
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    act(() => { view.result.current.addHelp('hints'); });
    await act(async () => { answer(await serverHelp({ hints: 1, best_moves: 0, takebacks: 0 })()); });
    await waitFor(() => expect(view.result.current.ready).toBe(true));
    expect(view.result.current.helpUsed.hints).toBe(2);
  });

  it.each([
    ['no entry', null], ['one that is not JSON', '{'], ['odd values', JSON.stringify({ help: { hints: 'x', takebacks: -3 } })],
  ])('a checkpoint from before the counts, or with %s, is ranked with no help', async (_name, stored) => {
    const first = await open();
    await act(async () => { await first.result.current.move(E4); });
    first.unmount();
    const key = `gaming:piano-chess:standing:${USER}`;
    const id = JSON.parse(localStorage.getItem(key)).session_id;
    if (stored === null) localStorage.removeItem(key);
    else localStorage.setItem(key, stored.startsWith('{"') ? JSON.stringify({ session_id: id, ...JSON.parse(stored) }) : stored);
    const second = await open();
    expect(second.result.current.session.state.history).toHaveLength(1);
    expect(second.result.current.helpUsed).toEqual({ hints: 0, bestMoves: 0, takebacks: 0 });
    expect(second.result.current.rankedRef.current).toBe(true);
  });
});


describe('identity arrives late and the decision log', () => {
    it('household start then learner: server game resumed, one decision per resolved start', async () => {
    const ask = vi.fn(serverReply());
    const { result, rerender } = renderHook(({ u }) => useChessAuthority({ userId: u, seed: 7, fetchResumable: ask }), { initialProps: { u: 'household' } });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(ask).not.toHaveBeenCalled();
    rerender({ u: 'test-learner' });
    await waitFor(() => expect(result.current.session.state.history).toHaveLength(74));
    expect(ask).toHaveBeenCalledWith('test-learner');
    expect(result.current.resumeInfo).toMatchObject({ source: 'server' });
  });

  it('a board with moves is never replaced by a late identity', async () => {
    const ask = vi.fn(serverReply());
    const { result, rerender } = renderHook(({ u }) => useChessAuthority({ userId: u, seed: 7, fetchResumable: ask }), { initialProps: { u: 'household' } });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.move(E4); });
    rerender({ u: 'test-learner' });
    await new Promise((r) => setTimeout(r, 50));
    expect(ask).not.toHaveBeenCalled();
    expect(result.current.session.state.history).toHaveLength(1);
  });

  it('an unrelated fresh local checkpoint loses to the open server game (2026-10-09 tablet)', async () => {
    const first = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: async () => null }));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { await first.result.current.move({ from: 'd2', to: 'd4' }); });
    first.unmount();
    const second = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: serverReply() }));
    await waitFor(() => expect(second.result.current.ready).toBe(true));
    expect(second.result.current.session.state.history).toHaveLength(74);
  });

  it('a server timeout still starts a game', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { result } = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable: () => new Promise(() => {}) }));
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      await waitFor(() => expect(result.current.ready).toBe(true));
      expect(result.current.session.state.history).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});

describe('one game saved here and on the server', () => {
  const WE = [{ from: 'e2', to: 'e4' }, { from: 'e7', to: 'e5' }, { from: 'g1', to: 'f3' }, { from: 'b8', to: 'c6' }];
  const copy = (moves, over = {}) => ({
    ...incident, game_id: 'g1', final_fen: null, moves: moves.map((m, i) => ({ ply: i + 1, san: 'x', ...m, undone: false })), help: { hints: 0, best_moves: 0, takebacks: 0 }, ...over,
  });
  const serves = (record, over = {}) => serverReply({ game_id: record.game_id, record, ...over });
  const open = async (fetchResumable = async () => null, { sendArchive = async () => null, sendResult = async () => null } = {}) => {
    const view = renderHook(() => useChessAuthority({ userId: USER, seed: 1, fetchResumable, sendArchive, sendResult }));
    await waitFor(() => expect(view.result.current.ready).toBe(true), { timeout: 3500 });
    return view;
  };
  const line = (view) => view.result.current.session.state.history.map((m) => `${m.from}${m.to}`);
  /** Four moves, saved to the server as g1. */
  const played = async () => {
    const view = await open();
    act(() => { view.result.current.noteGameId('g1'); });
    for (const m of WE) await act(async () => { await view.result.current.move(m); });
    return view;
  };

  it('a takeback the server never heard of keeps its game, also overnight and when the game is pinned', async () => {
    const first = await played();
    await act(async () => { await first.result.current.takeback(2); });
    act(() => { first.result.current.addHelp('takebacks'); });
    first.unmount();
    const tolerant = copy(WE, { help: { hints: 2, best_moves: 0, takebacks: 0 }, ranked: false });
    for (const over of [{}, { pinned: true }]) {
      const view = await open(serves(tolerant, over));
      expect(line(view)).toEqual(['e2e4', 'e7e5']);
      expect(view.result.current.helpUsed).toEqual({ hints: 2, bestMoves: 0, takebacks: 1 }); // the stricter of the two
      expect(view.result.current.rankedRef.current).toBe(false);
      view.unmount();
    }
    const realNow = Date.now;
    Date.now = () => realNow() + 12 * 3600e3;
    try { expect(line(await open(serves(tolerant)))).toEqual(['e2e4', 'e7e5']); } finally { Date.now = realNow; }
  });

  it('a server copy that went further is used, whichever line is longer', async () => {
    const first = await played();
    first.unmount();
    // Continued on another screen, under its own id: two moves back, one on.
    const further = copy([...WE.slice(0, 2), { from: 'f1', to: 'c4' }], { game_id: 'g2', resumed_from: ['g1'], steps: 7 });
    const second = await open(serves(further));
    expect(line(second)).toEqual(['e2e4', 'e7e5', 'f1c4']);
    // And this screen goes on counting from there.
    await act(async () => { await second.result.current.takeback(1); });
    expect(second.result.current.lineageRef.current).toMatchObject({ base: 4, gameIds: expect.arrayContaining(['g1', 'g2']) });
    second.unmount();
    expect(line(await open(serves(further)))).toEqual(['e2e4', 'e7e5']);
  });

  it('does not go by the clock: a device an hour ahead does not win', async () => {
    const realNow = Date.now;
    Date.now = () => realNow() + 3600e3;
    try { (await played()).unmount(); } finally { Date.now = realNow; }
    const further = copy([...WE, { from: 'f1', to: 'c4' }], { ended_at: '2020-01-01T00:00:00Z' });
    expect(line(await open(serves(further)))).toHaveLength(5);
  });

  it('a game given up here is not offered again while the server refuses to hear of it', async () => {
    const first = await played();
    await act(async () => {
      first.result.current.closedGames.note(copy(WE, { ended_by: 'resigned' }));
      await first.result.current.abandon();
    });
    first.unmount();
    const sendArchive = vi.fn(async () => null);
    const next = await open(serves(copy(WE.slice(0, 2))), { sendArchive });
    expect(sendArchive).toHaveBeenCalledWith(expect.objectContaining({ game_id: 'g1', ended_by: 'resigned' }));
    expect(line(next)).toEqual([]);
    next.unmount();
    // Played on past that point on another screen, it is a game in progress.
    expect(line(await open(serves(copy([...WE, { from: 'f1', to: 'c4' }]), { sendArchive })))).toHaveLength(5);
  });

  it('an ending that hangs on its way out does not hide the open game, and is still received when it arrives', async () => {
    const first = await played();
    await act(async () => {
      first.result.current.closedGames.note(copy(WE, { ended_by: 'resigned' }));
      first.result.current.closedGames.noteResult({ game_id: 'g1', result: 'win' });
      await first.result.current.abandon();
    });
    first.unmount();
    let arrive;
    const sendArchive = () => new Promise((resolve) => { arrive = resolve; });
    // The server's own answer is slow too: it has all of its three seconds.
    const slow = async () => { await new Promise((resolve) => { setTimeout(resolve, 2200); }); return serves(copy([{ from: 'd2', to: 'd4' }], { game_id: 'other' }))(); };
    const next = await open(slow, { sendArchive, sendResult: () => new Promise(() => {}) });
    expect(line(next)).toEqual(['d2d4']);
    await act(async () => { arrive({ archived: true }); });
    expect(next.result.current.closedGames.unsent()).toEqual([{ archive: null, result: { game_id: 'g1', result: 'win' } }]);
  });

  it('waiting results go oldest first, one at a time, up to the first that fails, and the open game does not wait', async () => {
    const first = await open();
    act(() => { for (const id of ['r1', 'r2', 'r3', 'r4']) first.result.current.closedGames.noteResult({ game_id: id, result: 'win' }); });
    first.unmount();
    const answers = [];
    const sendResult = vi.fn(() => new Promise((resolve) => { answers.push(resolve); }));
    const sent = () => sendResult.mock.calls.map(([, result]) => result.game_id);
    const next = await open(serves(copy([{ from: 'd2', to: 'd4' }], { game_id: 'other' })), { sendResult });
    expect(line(next)).toEqual(['d2d4']); // open, with the first result still unanswered
    expect(sent()).toEqual(['r1']);
    await act(async () => { answers[0]({ ladder: {} }); });
    expect(sent()).toEqual(['r1', 'r2']);
    await act(async () => { answers[1](null); });
    expect(sent()).toEqual(['r1', 'r2']);
    const waiting = () => next.result.current.closedGames.unsent().map(({ result }) => result.game_id);
    expect(waiting()).toEqual(['r2', 'r3', 'r4']);
    next.unmount();
    // The next launch takes up where that one stopped.
    const again = vi.fn(async () => ({ ladder: {} }));
    const last = await open(undefined, { sendResult: again });
    await waitFor(() => expect(last.result.current.closedGames.unsent()).toEqual([]));
    expect(again.mock.calls.map(([, result]) => result.game_id)).toEqual(['r2', 'r3', 'r4']);
  });

  it('a new game with the same opening, begun on another screen, is not the one finished or left here', async () => {
    const first = await played();
    first.unmount();
    const theirs = serves(copy(WE.slice(0, 2), { game_id: 'theirs' }));
    const next = await open(theirs);
    expect(line(next)).toEqual(['e2e4', 'e7e5']);
    expect(next.result.current.lineageRef.current.gameIds).toEqual(['theirs']);
    next.unmount();
    window.localStorage.clear();

    // Fool's mate, finished here under an id of its own.
    const MATE = [{ from: 'f2', to: 'f3' }, { from: 'e7', to: 'e5' }, { from: 'g2', to: 'g4' }, { from: 'd8', to: 'h4' }];
    const finish = async (id) => {
      const view = await open();
      if (id) act(() => { view.result.current.noteGameId(id); });
      for (const m of MATE) await act(async () => { await view.result.current.move(m); });
      view.unmount();
    };
    await finish('lost');
    expect(line(await open(serves(copy(MATE.slice(0, 2), { game_id: 'theirs' }))))).toEqual(['f2f3', 'e7e5']);
    window.localStorage.clear();
    // A checkpoint from before the ids were kept still goes by its moves.
    await finish(null);
    expect(line(await open(serves(copy(MATE.slice(0, 2), { game_id: 'theirs' }))))).toEqual([]);
  });

  it('another game on the server still beats an unrelated one here', async () => {
    (await played()).unmount();
    expect(line(await open(serves(copy([{ from: 'd2', to: 'd4' }], { game_id: 'other' }))))).toEqual(['d2d4']);
  });
});
