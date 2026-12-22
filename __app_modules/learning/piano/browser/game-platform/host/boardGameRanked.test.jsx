// Checkers and Connect Four, from the keys to the weekly level contest: the
// real board plays the game, the real API files it, the real evidence provider
// reads it back. What is under test is a reload after an offline reply, and how
// many hints a win may take.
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
import { MAX_GEM_HINTS } from '../../../portable/game-opponents/gemHints.mjs';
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
    const id = localStorage.getItem(`gaming:piano-${gameId}:active:${user ?? 'household'}`);
    return JSON.parse(localStorage.getItem(`gaming:piano-${gameId}:snapshot:${id}`) ?? 'null');
  };
  return {
    api, pass, saved,
    view: () => view,
    missReplies: (count) => { offline = count; },
    async reload() { view.unmount(); view = render(tree()); await pass(100); },
    /** The seven-note cluster: held long enough to be read, then let go unless `hold`. */
    async hint({ hold = false } = {}) {
      view.rerender(tree([60, 61, 62, 63, 64, 65, 66])); await pass(30);
      if (hold) return;
      view.rerender(tree()); await pass(30);
    },
    async release() { view.rerender(tree()); await pass(30); },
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

/** Files each win through the piano games API and returns the week's evidence. */
async function weekAfter(gameId, wins) {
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
  return createPianoAchievementEvidence({ configService, dataService }).week({
    learnerIds: ['kid-a', 'kid-b'], week: { from: '2026-11-02', to: '2026-11-08' }, today: '2026-11-09',
    schoolMs: { fromMs: FROM, toMs: FROM + 168 * H }, studyDay: (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10),
  });
}
const leaders = (evidence, gameId) => evidence.contests[`${gameId}-level`].standings.map((s) => [s.learnerId, s.value]);
/** Who leads the week. */
const contestAfter = async (gameId, wins) => leaders(await weekAfter(gameId, wins), gameId);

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

describe.each(['checkers', 'connect-four'])('%s: hints and the weekly level gem', (gameId) => {
  const LOST = 'Suggested move is glowing. This game no longer counts for the weekly gem.';
  const glowing = () => document.querySelectorAll('.is-hint').length > 0;
  /** A hint in each of `count` positions, with a turn between them. */
  const hintAndPlay = async (player, count) => {
    for (let i = 0; i < count; i += 1) {
      if (i) await player.turn();
      await player.hint();
    }
  };
  const start = async (user, level) => {
    const player = seat(gameId, user, level);
    await player.pass(100);
    return player;
  };

  it('three hints still win the week, and nothing is said about it', async () => {
    const a = await start('kid-a', 5);
    for (let i = 0; i < MAX_GEM_HINTS; i += 1) {
      if (i) await a.turn();
      await a.hint({ hold: true });
      expect(glowing()).toBe(true);
      expect(screen.queryByText(/weekly gem/)).toBeNull();
      await a.release();
      await a.hint(); // again in the same position
    }
    await a.reload();
    await a.hint(); // and again after a reload
    const hinted = await a.win();
    a.view().unmount();
    const b = await start('kid-b', 3);
    const clean = await b.win();
    b.view().unmount();
    expect([hinted, clean].map(({ record, archived }) => [record.hints, archived.hints])).toEqual([[3, 3], [0, 0]]);
    expect(await contestAfter(gameId, [hinted, clean])).toEqual([['kid-a', 5], ['kid-b', 3]]);
  }, 60_000);

  it('the fourth says so once, still glows, and the win loses to a lower one; a reload keeps the count', async () => {
    const a = await start('kid-a', 5);
    await hintAndPlay(a, 2);
    await a.reload();
    await a.turn();
    await a.hint();
    expect(screen.queryByText(/weekly gem/)).toBeNull();
    await a.turn();
    await a.hint({ hold: true });
    expect(screen.getByText(LOST)).toBeTruthy();
    expect(glowing()).toBe(true);
    await a.release();
    await a.hint({ hold: true }); // the usual words from here on
    expect(screen.queryByText(LOST)).toBeNull();
    expect(screen.getByText(/^Suggested (move|column) is glowing\.$/)).toBeTruthy();
    await a.release();
    await a.reload();
    await a.hint({ hold: true });
    expect(screen.queryByText(LOST)).toBeNull();
    await a.release();
    const hinted = await a.win();
    a.view().unmount();
    const b = await start('kid-b', 3);
    const clean = await b.win();
    b.view().unmount();
    expect([hinted.record.hints, hinted.record.ranked]).toEqual([4, true]);
    const evidence = await weekAfter(gameId, [hinted, clean]);
    expect(leaders(evidence, gameId)).toEqual([['kid-b', 3]]);
    // It was played, and it was a first win at that level.
    expect(evidence.learners['kid-a'].played).toEqual([{ game: gameId, day: '2026-11-04' }]);
    expect(evidence.learners['kid-a'].milestones['board-game-level'].map((m) => m.key)).toEqual([`${gameId}:5`]);
  }, 60_000);

  it.each([['a guest', null], ['a player in local practice', 'kid-a']])('%s has no weekly gem to lose: the fourth hint says the usual words', async (_who, user) => {
    const a = await start(user, 5);
    if (user) a.missReplies(1);
    await hintAndPlay(a, 3);
    await a.turn();
    if (user) expect(screen.getByText(/Local practice/)).toBeTruthy();
    await a.hint({ hold: true });
    expect(screen.queryByText(/weekly gem/)).toBeNull();
    expect(screen.getByText(/^Suggested (move|column) is glowing\.$/)).toBeTruthy();
    expect(glowing()).toBe(true);
  }, 60_000);

  it('an offline reply and the hints are both kept, and the rematch starts with neither', async () => {
    const a = await start('kid-a', 5);
    a.missReplies(1);
    await hintAndPlay(a, 4);
    await a.reload();
    expect(screen.getByText(/Local practice/)).toBeTruthy();
    const first = await a.win();
    await act(async () => { fireEvent.click(screen.getByText('Play again')); });
    await a.pass(200);
    await a.hint();
    await a.turn();
    await a.reload();
    const rematch = await a.win();
    a.view().unmount();
    expect([first, rematch].map(({ record }) => [record.ranked, record.hints])).toEqual([[false, 4], [true, 1]]);
    expect(await contestAfter(gameId, [first, rematch])).toEqual([['kid-a', 5]]);
  }, 60_000);
});
