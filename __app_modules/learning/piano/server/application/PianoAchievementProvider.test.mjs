import { describe, expect, it, vi } from 'vitest';
import { createPianoAchievementProvider } from './PianoAchievementProvider.mjs';

const HOUR = 3_600_000;
// UTC household with the 4am boundary, so fixtures read plainly.
const studyDay = (ms) => new Date(ms - 4 * HOUR).toISOString().slice(0, 10);
const at = (iso) => Date.parse(iso);
const week = { from: '2026-11-02', to: '2026-11-08' };
const schoolMs = { fromMs: at('2026-11-02T04:00:00Z'), toMs: at('2026-11-09T04:00:00Z') };
const args = { learnerIds: ['kidB', 'kidC'], week, schoolMs, studyDay };

/** A game history where `read(game)` gives a game's list, and nothing is unseen unless named. */
const history = (read, unread = {}) => ({ readGames: async (game) => ({ games: read(game) ?? [], unread: unread[game] ?? [] }) });

function provider({ games = {}, unread = {}, attempts = {}, rungs = {}, pieces = {}, logger, now, practiceRules } = {}) {
  return createPianoAchievementProvider({
    practiceRules,
    gameHistory: history((game) => games[game], unread),
    attemptStore: { listCreatedBetween: (id) => attempts[id] ?? [] },
    rungLog: { list: (id) => rungs[id] ?? [] },
    pieceLog: { list: (id) => pieces[id] ?? [] },
    medallionLog: { readForWeek: () => ({ entries: [], fresh: false, exists: false, created: null }) },
    logger,
    now,
  });
}

const win = (userId, level, iso, extra = {}) => ({
  userId, level, result: 'win', completed: true, endedBy: 'game_over', atMs: at(iso), playedOn: iso.slice(0, 10), ...extra,
});

describe('piano achievement provider', () => {
  it('names itself and its activities', () => {
    const p = provider();
    expect(p.name).toBe('piano');
    expect(p.activities).toEqual(['board-game-level', 'piano-practice', 'piano-rung', 'piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece', 'medallions-bronze', 'medallions-silver', 'medallions-gold', 'piano-certifications', 'chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score', 'tetris-score', 'game-variety']);
  });

  it('reports a first-ever win per level only when that first win is in the week', async () => {
    const out = await provider({ games: {
      checkers: [
        win('kidB', 3, '2026-10-20T18:00:00Z'), // first win at 3 was weeks ago
        win('kidB', 3, '2026-11-03T18:00:00Z'),
        win('kidB', 4, '2026-11-04T18:00:00Z'),
        win('kidB', 4, '2026-11-03T18:00:00Z'), // earlier, listed later
        win('kidB', 5, '2026-11-05T18:00:00Z', { endedBy: 'left' }),
        win('kidB', 6, '2026-11-05T18:00:00Z', { completed: false }),
        { ...win('kidB', 7, '2026-11-05T18:00:00Z'), result: 'loss' },
        win('guest', 2, '2026-11-05T18:00:00Z'),
      ],
      chess: [win('kidC', 0, '2026-11-06T02:00:00Z')], // 2am counts for the day before
    } }).week(args);
    expect(out.learners.kidB.milestones['board-game-level']).toEqual([
      { key: 'checkers:4', day: '2026-11-03', label: 'Checkers level 4' },
    ]);
    expect(out.learners.kidC.milestones['board-game-level']).toEqual([
      { key: 'chess:0', day: '2026-11-05', label: 'Chess level 0' },
    ]);
    expect(out.unavailable).toEqual([]);
  });

  it('falls back to played_on when a record has no timestamp', async () => {
    const out = await provider({ games: {
      'connect-four': [{ ...win('kidB', 2, '2026-11-07T12:00:00Z'), atMs: null }],
    } }).week(args);
    expect(out.learners.kidB.milestones['board-game-level']).toEqual([
      { key: 'connect-four:2', day: '2026-11-07', label: 'Connect Four level 2' },
    ]);
  });

  it('counts distinct study days with a passed challenge attempt', async () => {
    const attempt = (iso, extra = {}) => ({ created_at: iso, purpose: 'challenge', verdict: { passed: true }, ...extra });
    const out = await provider({ attempts: { kidB: [
      attempt('2026-11-02T15:00:00Z'),
      attempt('2026-11-02T20:00:00Z'),
      attempt('2026-11-04T01:00:00Z'), // before 4am: still Nov 3
      attempt('2026-11-05T15:00:00Z', { verdict: { passed: false } }),
      attempt('2026-11-06T15:00:00Z', { purpose: 'practice' }),
      { created_at: '2026-11-07T15:00:00Z', challenge_id: 'c1', verdict: { passed: true } }, // legacy, no purpose
    ] } }).week(args);
    expect(out.learners.kidB.days['piano-practice']).toEqual(['2026-11-02', '2026-11-03', '2026-11-07']);
    expect(out.learners.kidC.days['piano-practice']).toEqual([]);
  });

  it('dates each rung by its first reach, including rungs a jump skipped', async () => {
    const out = await provider({ rungs: { kidB: [
      { at: '2026-10-28T18:00:00Z', game: 'checkers', ladder: 'match', from: 2, to: 3 },
      { at: '2026-11-03T18:00:00Z', game: 'checkers', ladder: 'match', from: 3, to: 4 },
      { at: '2026-11-04T18:00:00Z', game: 'checkers', ladder: 'match', from: 2, to: 3 }, // re-reach after a reset
      { at: '2026-11-05T18:00:00Z', game: 'chess', ladder: 'addressing', from: 1, to: 3 },
      { at: 'garbage', game: 'chess', ladder: 'match', from: 0, to: 1 },
    ] } }).week(args);
    expect(out.learners.kidB.milestones['piano-rung']).toEqual([
      { key: 'match:checkers:4', day: '2026-11-03', label: 'Checkers rung 4' },
      { key: 'addressing:chess:2', day: '2026-11-05', label: 'Chess reading rung 2' },
      { key: 'addressing:chess:3', day: '2026-11-05', label: 'Chess reading rung 3' },
    ]);
  });

  it('a failing sub-source makes only its own activity unavailable', async () => {
    const logger = { warn: vi.fn(), debug: vi.fn() };
    const p = createPianoAchievementProvider({
      gameHistory: history((game) => { if (game === 'checkers') throw new Error('EACCES'); return []; }),
      attemptStore: { listCreatedBetween: () => [{ created_at: '2026-11-02T15:00:00Z', purpose: 'challenge', verdict: { passed: true } }] },
      rungLog: { list: () => [] },
      pieceLog: { list: () => [] },
      medallionLog: { readForWeek: () => ({ entries: [], fresh: false, exists: false, created: null }) },
      logger,
    });
    const out = await p.week(args);
    expect(out.unavailable).toEqual(['board-game-level', 'checkers-level', 'game-variety']);
    expect(out.learners.kidB.milestones['board-game-level']).toBeUndefined();
    expect(out.learners.kidB.days['piano-practice']).toEqual(['2026-11-02']);
    expect(out.learners.kidB.milestones['piano-rung']).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('piano.achievements.source-unavailable', expect.objectContaining({ activity: 'board-game-level', error: 'EACCES' }));
  });

  it('reports a whole piece once per level, dated by its first finish', async () => {
    const out = await provider({ pieces: { kidB: [
      { at: '2026-10-28T18:00:00Z', scoreId: 'files:old/minuet.mxl', level: 'silver' }, // weeks ago
      { at: '2026-11-03T18:00:00Z', scoreId: 'files:sheets/fur-elise-easy.mxl', level: 'silver' },
      { at: '2026-11-05T18:00:00Z', scoreId: 'files:sheets/fur-elise-easy.mxl', level: 'silver' }, // earned again after the file changed
      { at: '2026-11-06T02:00:00Z', scoreId: 'files:sheets/fur-elise-easy.mxl', level: 'gold' }, // 2am counts for the day before
      { at: '2026-11-04T18:00:00Z', scoreId: 'files:old/minuet.mxl', level: 'silver' }, // already finished in October
      { at: 'garbage', scoreId: 'files:x.mxl', level: 'silver' },
      { at: '2026-11-04T18:00:00Z', scoreId: 'files:x.mxl', level: 'bronze' },
      { at: null, scoreId: 'files:y.mxl', level: 'silver' }, // held before the dates began
    ] } }).week(args);
    expect(out.learners.kidB.milestones['piano-piece']).toEqual([
      { key: 'silver:files:sheets/fur-elise-easy.mxl', day: '2026-11-03', label: 'Fur Elise Easy all Silver' },
      { key: 'gold:files:sheets/fur-elise-easy.mxl', day: '2026-11-05', label: 'Fur Elise Easy all Gold' },
    ]);
    expect(out.learners.kidC.milestones['piano-piece']).toEqual([]);
    expect(out.unavailable).toEqual([]);
  });

  it('an unreadable piece log makes only its own milestones unavailable, and no logs at all the medallion contests too', async () => {
    const unreadable = await provider({ pieces: new Proxy({}, { get() { throw new Error('bad yaml'); } }) }).week(args);
    const four = ['piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece'];
    expect(unreadable.unavailable).toEqual([]);
    for (const kid of ['kidB', 'kidC']) {
      expect(unreadable.learners[kid].unavailable).toEqual(four);
      for (const activity of four) expect(unreadable.learners[kid].milestones).not.toHaveProperty(activity);
    }
    expect(unreadable.learners.kidB.milestones['piano-rung']).toEqual([]);
    const missing = await createPianoAchievementProvider({
      gameHistory: history(() => []), attemptStore: { listCreatedBetween: () => [] }, rungLog: { list: () => [] },
    }).week(args);
    expect(missing.unavailable).toEqual(['piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece', 'medallions-bronze', 'medallions-silver', 'medallions-gold', 'piano-certifications']);
  });

  it('one child\'s unreadable piece log says nothing about another child', async () => {
    const warn = vi.fn();
    const pieces = { kidC: [{ at: '2026-11-04T18:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'silver' }, { at: '2026-11-05T18:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'polish-diamond' }] };
    Object.defineProperty(pieces, 'kidB', { get() { throw new Error('bad yaml'); } });
    const out = await provider({ pieces, logger: { warn } }).week(args);
    expect(out.unavailable).toEqual([]);
    expect(out.learners.kidB.unavailable).toEqual(['piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece']);
    expect(out.learners.kidC).not.toHaveProperty('unavailable');
    expect(out.learners.kidC.milestones['piano-piece']).toHaveLength(1);
    expect(out.learners.kidC.milestones['piano-polish-diamond']).toHaveLength(1);
    expect(out.learners.kidC.milestones['piano-whole-piece']).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith('piano.achievements.source-unavailable', expect.objectContaining({ activity: 'piano-whole-piece', userId: 'kidB', error: 'bad yaml' }));
  });

  it('reports a piece Polish gem and diamond once each, dated by the first, apart from piano-piece', async () => {
    const out = await provider({ pieces: { kidB: [
      { at: '2026-11-01T18:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'gold' },
      { at: '2026-10-30T18:00:00Z', scoreId: 'files:old/march.mxl', level: 'polish-gem' }, // before the week
      { at: '2026-11-04T18:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'polish-gem', tempoPercent: 60, score: 96 },
      { at: '2026-11-06T18:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'polish-gem' }, // a later duplicate never counts
      { at: '2026-11-07T02:00:00Z', scoreId: 'files:sheets/minuet.mxl', level: 'polish-diamond', tempoPercent: 100, score: 97 },
    ] } }).week(args);
    expect(out.learners.kidB.milestones['piano-polish-gem']).toEqual([
      { key: 'files:sheets/minuet.mxl', day: '2026-11-04', label: 'Minuet Polish gem' },
    ]);
    expect(out.learners.kidB.milestones['piano-polish-diamond']).toEqual([
      { key: 'files:sheets/minuet.mxl', day: '2026-11-06', label: 'Minuet Polish diamond' },
    ]);
    expect(out.learners.kidB.milestones['piano-piece']).toEqual([]); // Gold was the week before; Polish entries never pay as piano-piece
    expect(out.learners.kidC.milestones['piano-polish-gem']).toEqual([]);
  });
});

const tiles = (userId, score, iso, extra = {}) => ({ userId, score, level: null, result: 'loss', completed: true, endedBy: null, atMs: at(iso), playedOn: iso.slice(0, 10), ...extra });

describe('piano game contests', () => {
  it('takes the highest level beaten in the week; chess level 0 leads with value 0; ties stay tied', async () => {
    const { contests } = await provider({ games: {
      chess: [win('kidB', 0, '2026-11-03T18:00:00Z')],
      checkers: [
        win('kidB', 3, '2026-11-03T18:00:00Z'), win('kidB', 5, '2026-11-04T18:00:00Z'), win('kidB', 5, '2026-11-04T18:00:01Z'), win('kidB', 4, '2026-11-05T18:00:00Z'),
        win('kidC', 5, '2026-11-05T18:00:00Z'), win('guest', 9, '2026-11-05T18:00:00Z'),
      ],
      'connect-four': [
        win('kidB', 2, '2026-11-02T03:59:59Z'), // Sunday's study day
        win('kidB', 1, '2026-11-02T04:00:00Z'),
        win('kidC', 6, '2026-11-09T04:00:00Z'), // next Monday
        win('kidC', 3, '2026-11-09T03:59:59Z'),
        win('kidC', 7, '2026-11-05T18:00:00Z', { endedBy: 'left' }), win('kidC', 8, '2026-11-05T18:00:00Z', { completed: false }),
        win('kidC', 9, '2026-11-05T18:00:00Z', { result: 'loss' }), win('kidC', null, '2026-11-05T18:00:00Z'),
      ],
    } }).week({ ...args, today: '2026-11-06' });
    const row = (learnerId, level, score = level) => ({ learnerId, score, value: level, unit: 'level' });
    expect(contests['chess-level']).toEqual({ standings: [row('kidB', 0, 1)], closed: false, settled: true });
    expect(contests['checkers-level'].standings).toEqual([row('kidB', 5), row('kidC', 5)]);
    expect(contests['connect-four-level'].standings).toEqual([row('kidB', 1), row('kidC', 3)]);
  });

  it('tiles-2048-score: the best finished game; one ended early or without a score never counts', async () => {
    const p = provider({ games: { 'tiles-2048': [
      tiles('kidB', 1200, '2026-11-03T18:00:00Z'), tiles('kidB', 3400, '2026-11-04T18:00:00Z', { result: 'win' }), tiles('kidB', 900, '2026-11-05T18:00:00Z'),
      tiles('kidB', 9000, '2026-11-05T18:00:00Z', { completed: false, endedBy: 'resigned', result: null }),
      tiles('kidC', null, '2026-11-05T18:00:00Z'), tiles('kidC', 0, '2026-11-05T18:00:00Z'), tiles('kidC', 5000, '2026-10-30T18:00:00Z'),
    ] } });
    expect((await p.week({ ...args, today: '2026-11-08' })).contests['tiles-2048-score']).toEqual({
      standings: [{ learnerId: 'kidB', score: 3400, value: 3400, unit: 'points' }], closed: false, settled: true });
    expect((await p.week({ ...args, today: '2026-11-09' })).contests['tiles-2048-score'].closed).toBe(true);
  });

  it('tetris-score: the best finished game of the week, apart from 2048', async () => {
    const out = await provider({ games: {
      tetris: [tiles('kidB', 1200, '2026-11-03T18:00:00Z'), tiles('kidB', 4800, '2026-11-04T18:00:00Z'), tiles('kidC', 300, '2026-11-04T18:00:00Z'), tiles('kidC', 9000, '2026-10-30T18:00:00Z')],
      'tiles-2048': [tiles('kidC', 7000, '2026-11-04T18:00:00Z')],
    } }).week({ ...args, today: '2026-11-08' });
    expect(out.contests['tetris-score'].standings.map((s) => [s.learnerId, s.value, s.unit])).toEqual([['kidB', 4800, 'points'], ['kidC', 300, 'points']]);
    expect(out.learners.kidB.played.map((p) => p.game)).toEqual(['tetris', 'tetris']);
  });

  it('is not settled while a game file of its own game and week cannot be read, for six hours after the week', async () => {
    const settled = async (now) => {
      const { contests } = await provider({ unread: { checkers: ['torn'] }, now: () => now }).week({ ...args, today: '2026-11-09' });
      return [contests['chess-level'].settled, contests['checkers-level'].settled, contests['tiles-2048-score'].settled];
    };
    expect(await settled(schoolMs.toMs)).toEqual([true, false, true]);
    expect(await settled(schoolMs.toMs + 6 * HOUR)).toEqual([true, true, true]);
  });

  it('is not settled while its games, or a player without a medallion log, were first looked for under an hour ago, however long ago the week ended', async () => {
    const settled = async (now) => {
      const { contests } = await createPianoAchievementProvider({
        gameHistory: { readGames: async (game) => ({ games: [], unread: [], fresh: game === 'chess' }) },
        attemptStore: { listCreatedBetween: () => [] }, rungLog: { list: () => [] }, pieceLog: { list: () => [] },
        medallionLog: { readForWeek: (id) => ({ entries: [], fresh: id === 'kidB' }) }, now: () => now,
      }).week({ ...args, today: '2026-11-09' });
      return ['chess-level', 'checkers-level', 'medallions-bronze'].map((activity) => contests[activity].settled);
    };
    expect(await settled(schoolMs.toMs + HOUR)).toEqual([false, true, false]);
    expect(await settled(schoolMs.toMs + 60 * HOUR)).toEqual([false, true, false]);
  });

  it('names each finished game played, win or lose, once a day', async () => {
    const out = await provider({ games: {
      chess: [win('kidB', 2, '2026-11-03T18:00:00Z', { result: 'loss' }), win('kidB', 2, '2026-11-03T18:00:01Z', { result: 'loss' }), win('kidB', 2, '2026-11-05T02:00:00Z', { result: 'draw' })],
      checkers: [win('kidB', 2, '2026-11-03T18:00:00Z', { completed: false }), win('kidC', 2, '2026-11-03T18:00:00Z', { endedBy: 'left' }), win('kidC', 2, '2026-10-30T18:00:00Z')],
      'tiles-2048': [tiles('kidC', 0, '2026-11-06T18:00:00Z')],
    } }).week(args);
    expect(out.learners.kidB.played).toEqual([{ game: 'chess', day: '2026-11-03' }, { game: 'chess', day: '2026-11-04' }]);
    expect(out.learners.kidC.played).toEqual([{ game: 'tiles-2048', day: '2026-11-06' }]);
  });

  it('a failing game leaves the other contests and the games played readable', async () => {
    const out = await createPianoAchievementProvider({
      gameHistory: history((game) => { if (game === 'tiles-2048') throw new Error('EACCES'); return game === 'chess' ? [win('kidB', 1, '2026-11-03T18:00:00Z')] : []; }),
      attemptStore: { listCreatedBetween: () => [] }, rungLog: { list: () => [] }, pieceLog: { list: () => [] }, medallionLog: { readForWeek: () => ({ entries: [], fresh: false, exists: false, created: null }) },
    }).week(args);
    expect(out.unavailable).toEqual(['tiles-2048-score', 'game-variety']);
    expect(out.contests['tiles-2048-score']).toBeUndefined();
    expect(out.contests['chess-level'].standings).toHaveLength(1);
    expect(out.learners.kidB.played).toEqual([{ game: 'chess', day: '2026-11-03' }]);
  });

  it('an unranked win, or a practice match, leads no level contest; it still counts as played and as a first win', async () => {
    const asked = [];
    const out = await provider({
      games: {
        chess: [win('kidB', 6, '2026-11-03T18:00:00Z', { help: { hints: 5 } }), win('kidB', 5, '2026-11-03T19:00:00Z', { ranked: false }), win('kidB', 2, '2026-11-04T18:00:00Z', { ranked: true, help: { hints: 1 } })],
        checkers: [win('kidB', 5, '2026-11-03T18:00:00Z', { ranked: false }), win('kidC', 4, '2026-11-03T18:00:00Z', { ranked: true })],
        'connect-four': [win('kidB', 5, '2026-11-03T18:00:00Z', { ranked: false })],
        'tiles-2048': [tiles('kidB', 1200, '2026-11-03T18:00:00Z', { ranked: false })],
      },
      practiceRules: { chess: (g) => { asked.push([g.userId, g.level]); return g.help?.hints > 1; } },
    }).week({ ...args, today: '2026-11-09' });
    const leaders = (activity) => out.contests[activity].standings.map((s) => [s.learnerId, s.value]);
    expect(leaders('chess-level')).toEqual([['kidB', 2]]);
    expect(leaders('checkers-level')).toEqual([['kidC', 4]]);
    expect(leaders('connect-four-level')).toEqual([]);
    expect(leaders('tiles-2048-score')).toEqual([['kidB', 1200]]);
    expect(asked).toEqual([['kidB', 6], ['kidB', 2]]);
    expect(out.learners.kidB.played.map((p) => p.game)).toEqual(['chess', 'chess', 'checkers', 'connect-four', 'tiles-2048']);
    expect(out.learners.kidB.milestones['board-game-level'].map((m) => m.key)).toEqual(['checkers:5', 'chess:5', 'chess:6', 'connect-four:5', 'chess:2']);
  });

  it('reads each game\'s files once', async () => {
    const calls = [];
    await createPianoAchievementProvider({
      gameHistory: { readGames: async (game, ids, window) => { calls.push(game); expect([ids, window]).toEqual([['kidB', 'kidC'], schoolMs]); return { games: [], unread: [] }; } },
      attemptStore: { listCreatedBetween: () => [] }, rungLog: { list: () => [] }, now: () => schoolMs.fromMs,
    }).week(args);
    expect(calls).toEqual(['chess', 'checkers', 'connect-four', 'tiles-2048', 'tetris']);
  });
});
