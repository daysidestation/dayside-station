// Checkers and Connect Four, from the keys to the weekly level contest: the
// real board plays the game, the real API files it, the real evidence provider
// reads it back. What is under test is a reload after an offline reply.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const { client } = vi.hoisted(() => {
  const make = () => ({
    readConfig: vi.fn(async () => null),
    readLadder: vi.fn(async () => null),
    requestMove: vi.fn(),
    writeConfig: vi.fn(async () => null),
    saveGame: vi.fn(async () => null),
    archiveGame: vi.fn(async () => null),
  });
  return { client: { checkers: make(), 'connect-four': make() } };
});
vi.mock('../../PianoCheckers/checkersApi.js', () => ({ default: client.checkers }));
vi.mock('../../PianoConnectFour/connectFourApi.js', () => ({ default: client['connect-four'] }));

import request from '../../../../../../tests/_lib/memory-http/request.mjs';
import { saveYaml } from '../../../../../../__backend/src/0_system/utils/FileIO.mjs';
import * as checkersRules from '../../../../../../__capabilities/gaming/portable/rulesets/checkers/engine.mjs';
import { chooseMove } from '../../../../../../__capabilities/gaming/portable/rulesets/checkers/opponent.mjs';
import * as fourRules from '../../../../../../__capabilities/gaming/portable/rulesets/connect-four/engine.mjs';
import { chooseColumn } from '../../../../../../__capabilities/gaming/portable/rulesets/connect-four/opponent.mjs';
import { createPianoAchievementEvidence } from '../../../server/composition/achievements.mjs';
import { createPianoGamesModule } from '../../../server/composition/pianoGames.mjs';
import PianoCheckers from '../../PianoCheckers/PianoCheckers.jsx';
import { DEFAULT_FILE_NOTES, DEFAULT_RANK_NOTES } from '../../PianoCheckers/checkersAddress.js';
import PianoConnectFour from '../../PianoConnectFour/PianoConnectFour.jsx';
import { DEFAULT_CONFIG as FOUR_CONFIG } from '../../PianoConnectFour/pianoConnectFourModel.js';

const H = 3_600_000;
const FROM = Date.parse('2026-11-02T04:00:00Z');

/** What the player presses, what a feeble server answers, and the rules, for each game. */
const squareKeys = (square) => {
  const { row, column } = checkersRules.indexToCoord(square);
  return [DEFAULT_FILE_NOTES[column], DEFAULT_RANK_NOTES[7 - row]];
};
const GAMES = {
  checkers: {
    Board: PianoCheckers,
    replay: checkersRules.replayGame,
    best: (game) => chooseMove(game, { level: 4 }),
    // The move that leaves the player with the most material against the least.
    feeble: (game) => {
      const count = (board, side) => board.filter((p) => p && checkersRules.ownerOf(p) === side).length;
      return checkersRules.legalMoves(game.board, 2, game.forcedFrom)
        .map((move) => {
          const next = checkersRules.applyMove(game, move);
          const reply = next.turn === 1 && !next.status.gameOver ? checkersRules.applyMove(next, chooseMove(next, { level: 1 })) : next;
          return { move, score: count(reply.board, 1) - count(reply.board, 2) };
        })
        .sort((a, b) => b.score - a.score)[0].move;
    },
    presses: (move, game) => (game.forcedFrom === null ? [squareKeys(move.from), squareKeys(move.to)] : [squareKeys(move.to)]),
  },
  'connect-four': {
    Board: PianoConnectFour,
    replay: fourRules.replayGame,
    best: (game) => chooseColumn(game.board, { player: 1, level: 5 }),
    feeble: (game) => {
      const legal = fourRules.legalColumns(game.board);
      return { column: legal.find((c) => c !== chooseColumn(game.board, { player: 1, level: 5 }) && c !== chooseColumn(game.board, { player: 2, level: 5 })) ?? legal[0] };
    },
    presses: (column) => [[FOUR_CONFIG.column_notes[column]]],
  },
};

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-ranked-'));
  localStorage.clear();
  vi.useFakeTimers({ now: new Date('2026-11-04T18:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });

/** One player at one board. `offline` is how many replies the server misses. */
function seat(gameId, user, level) {
  const { Board, replay, best, feeble, presses } = GAMES[gameId];
  const api = client[gameId];
  api.saveGame.mockClear();
  api.archiveGame.mockClear();
  api.readLadder.mockResolvedValue({ unlocked_through: level, current: { id: `l${level}`, name: 'Rival' } });
  const player = { id: user };
  let moves = [];
  let offline = 0;
  api.requestMove.mockImplementation(async ({ transcript }) => {
    moves = transcript.moves;
    if (offline > 0) { offline -= 1; return null; }
    const move = feeble(replay({ moves }));
    return { move };
  });
  const tree = (held = []) => <Board activeNotes={new Map(held.map((note) => [note, { velocity: 80 }]))} currentUser={player} />;
  let view = render(tree());
  const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  /** The transcript as this screen has it saved, which is what a reload would find. */
  const saved = () => {
    const id = localStorage.getItem(`gaming:piano-${gameId}:active:${user}`);
    return JSON.parse(localStorage.getItem(`gaming:piano-${gameId}:snapshot:${id}`) ?? 'null');
  };
  return {
    api, pass, saved,
    view: () => view,
    missReplies: (count) => { offline = count; },
    async reload() { view.unmount(); view = render(tree()); await pass(100); },
    /** Plays from the board as it stands: one player move, and whatever the opponent answers. */
    async turn() {
      const before = replay({ moves: transcriptOf(saved()) });
      for (const keys of presses(best(before), before)) {
        view.rerender(tree(keys)); await pass(30);
        view.rerender(tree()); await pass(30);
      }
      await pass(12_000);
      return replay({ moves: transcriptOf(saved()) });
    },
    async win() {
      for (let i = 0; i < 90; i += 1) {
        const game = await this.turn();
        if (api.saveGame.mock.calls.length) {
          const [, record] = api.saveGame.mock.calls.at(-1);
          expect(record.result).toBe('win');
          const archived = api.archiveGame.mock.calls.at(-1)[0];
          api.saveGame.mockClear();
          api.archiveGame.mockClear();
          return { gameId, user, record, archived };
        }
        if (game.status.gameOver) await pass(100);
      }
      throw new Error('the game never ended');
    },
  };
}
const transcriptOf = (snapshot) => snapshot?.state?.moves ?? snapshot?.snapshot?.state?.moves ?? [];

/** Files each win through the piano games API and returns who leads the week. */
async function contestAfter(gameId, wins) {
  // Only the clock stays set: the API stamps each file with the time it is saved.
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-04T19:00:00Z') });
  const write = (base) => (rel, data, id) => {
    const file = path.join(root, base, ...(base === 'users' ? [id] : []), rel.endsWith('.yml') ? rel : `${rel}.yml`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    saveYaml(file, data);
    return true;
  };
  const dataService = {
    user: { resolveDir: (rel, id) => path.join(root, 'users', id, rel), read: () => null, write: write('users') },
    household: { resolveDir: (rel) => path.join(root, 'household', rel), read: () => null, write: write('household') },
  };
  const configService = { getDataDir: () => root, getHouseholdAppConfig: () => ({}) };
  const { router, container } = createPianoGamesModule({ dataService, configService, logger: null });
  const app = express();
  app.use(express.json());
  app.use('/games', router);
  for (const { user, record, archived } of wins) {
    vi.setSystemTime(Date.now() + 60_000);
    expect((await request(app).post(`/games/${gameId}/games?user=${user}`).send(record)).status).toBe(201);
    expect((await request(app).post(`/games/${gameId}/history`).send(archived)).status).toBeLessThan(300);
  }
  container.dispose();
  const evidence = await createPianoAchievementEvidence({ configService, dataService }).week({
    learnerIds: ['kid-a', 'kid-b'], week: { from: '2026-11-02', to: '2026-11-08' }, today: '2026-11-09',
    schoolMs: { fromMs: FROM, toMs: FROM + 168 * H }, studyDay: (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10),
  });
  return evidence.contests[`${gameId}-level`].standings.map((s) => [s.learnerId, s.value]);
}

describe.each(['checkers', 'connect-four'])('%s: an offline reply, a reload, and the weekly level gem', (gameId) => {
  it('the reloaded game is still unranked, says so, and loses to a lower ranked win', async () => {
    const a = seat(gameId, 'kid-a', 5);
    await a.pass(100);
    a.missReplies(1);
    await a.turn();
    expect(screen.getByText(/Local practice/)).toBeTruthy();
    await a.reload();
    expect(screen.getByText(/Local practice/)).toBeTruthy();
    const offline = await a.win();
    a.view().unmount();

    const b = seat(gameId, 'kid-b', 3);
    await b.pass(100);
    await b.turn();
    await b.reload(); // a reload alone costs nothing
    const ranked = await b.win();
    b.view().unmount();

    expect([offline, ranked].map(({ record }) => [record.level, record.ranked])).toEqual([[5, false], [3, true]]);
    expect(await contestAfter(gameId, [offline, ranked])).toEqual([['kid-b', 3]]);
  }, 60_000);

  it('the rematch after it is ranked, also when that one is reloaded', async () => {
    const a = seat(gameId, 'kid-a', 5);
    await a.pass(100);
    a.missReplies(1);
    await a.turn();
    await a.reload();
    const offline = await a.win();
    await act(async () => { fireEvent.click(screen.getByText('Play again')); });
    await a.pass(200);
    expect(screen.queryByText(/Local practice/)).toBeNull();
    await a.turn();
    await a.reload();
    const rematch = await a.win();
    expect([offline, rematch].map(({ record }) => record.ranked)).toEqual([false, true]);
    expect(await contestAfter(gameId, [offline, rematch])).toEqual([['kid-a', 5]]);
  }, 60_000);
});
