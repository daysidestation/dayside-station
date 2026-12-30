/**
 * The piano's achievement evidence for the household gem economy — one
 * provider of the economy's IAchievementEvidence port (composed by
 * CompositeAchievementEvidence; see
 * __app_modules/money/economy/server/application/ports/IEarningEvidenceSource.mjs).
 *
 *   board-game-level (milestone)     the FIRST EVER win against each opponent
 *                                    level, per game. key `${game}:${level}`.
 *   piano-practice   (activity-days) study days with a PASSED challenge attempt.
 *   piano-rung       (milestone)     the first time a rung was reached, on
 *                                    either ladder, from the dated rung log.
 *                                    key `${ladder}:${game}:${rung}`.
 *   piano-piece      (milestone)     the first time a whole piece became all
 *                                    Silver, and all Gold, from the dated piece
 *                                    log. key `${level}:${scoreId}`.
 *   piano-polish-gem     (milestone) a piece's first Polish gem (a near-perfect
 *   piano-polish-diamond (milestone) whole-piece run at 50%+ / 90%+ tempo once
 *                                    the piece is all Gold), from the same
 *                                    dated piece log. key `${scoreId}`.
 *   piano-whole-piece    (milestone) the first time a whole piece became all
 *                                    Bronze, all Silver, all Gold or a Polish
 *                                    diamond, with its `level`, from the same
 *                                    piece log. key `${level}:${scoreId}`.
 *   medallions-bronze, medallions-silver, medallions-gold (contest)
 *                                    the sheet music medallions of that metal
 *                                    earned in the school week, from the
 *                                    dated medallion log.
 *   chess-level, checkers-level, connect-four-level (contest)
 *                                    the highest opponent level beaten in the
 *                                    school week, in a ranked game: every
 *                                    reply came from the server, and (chess)
 *                                    the help stayed within the ladder's
 *                                    ceilings, so it was no practice match,
 *                                    and (checkers, Connect Four) it took no
 *                                    more than `MAX_GEM_HINTS` hints.
 *   tiles-2048-score (contest)       the week's best score in a finished game
 *                                    (2048 reached, or no move left).
 *   tetris-score (contest)           the week's best score in a finished game
 *                                    (the stack reached the top).
 *   game-variety     (played)        every game above finished, win or lose,
 *                                    per study day. Unknown for a player while
 *                                    a file that may be theirs cannot be read,
 *                                    for as long as a contest waits for it.
 *
 * Milestones are reported only when their day falls inside the week, and a
 * key is the achievement's identity forever: the same win or rung never
 * reports twice, because only the first-ever occurrence is dated. Each
 * sub-source fails on its own — a broken attempt folder makes piano-practice
 * unavailable, never the board games. Each game's files are read once per call.
 *
 * A contest's `settled` is false, for at most `SETTLE_LIMIT_MS` after the week,
 * while a file of its game and week cannot be read, is cut short, or was there
 * before and has gone. It is also false for the hour after a folder of the game
 * is first read, however late that is (a restart forgets what was there
 * before). The economy does not decide it until then.
 *
 * A medallion contest is held the same way while a player's medallion log cannot be read
 * or has gone missing; after that limit the players whose log reads are judged.
 * A player with no log holds it for that first hour. A log started in the week
 * or later counts as one that cannot be read, though its medallions are shown: it may
 * have been started while the real one was missing.
 *
 * Medallions and piece levels with no date (`at: null`) are from before the logs.
 *
 * Levels and rungs are in the units the game stores and shows: chess's
 * opponent levels are zero-based (Level 0 … Level 9), the others one-based.
 * The rung log has no history before it shipped (2026-11), so a rung reached
 * before then is never a milestone. The piece log is the same (2026-11-18):
 * it is written only when one saved take finishes the piece, so legacy credit
 * and re-derived certification are never milestones.
 */
export const PIANO_ACHIEVEMENT_ACTIVITIES = Object.freeze(['board-game-level', 'piano-practice', 'piano-rung', 'piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece', 'medallions-bronze', 'medallions-silver', 'medallions-gold', 'piano-certifications', 'chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score', 'tetris-score', 'game-variety']);

/** The medallion contests, by the metal each counts. */
const MEDALLION_CONTESTS = Object.freeze({ bronze: 'medallions-bronze', silver: 'medallions-silver', gold: 'medallions-gold' });

export const BOARD_GAME_LABELS = Object.freeze({
  chess: 'Chess',
  checkers: 'Checkers',
  'connect-four': 'Connect Four',
});

/** Contests for the highest level beaten. `lift` makes a zero-based first level score above 0, which a leader needs. */
const LEVEL_CONTESTS = Object.freeze({
  chess: Object.freeze({ activity: 'chess-level', lift: 1 }),
  checkers: Object.freeze({ activity: 'checkers-level', lift: 0 }),
  'connect-four': Object.freeze({ activity: 'connect-four-level', lift: 0 }),
});

/** Contests for the best score of a finished game: a game is one line (and its activity above). */
const SCORE_CONTESTS = Object.freeze({
  'tiles-2048': 'tiles-2048-score',
  tetris: 'tetris-score',
});

/** The canonical ids of the games this provider reports as `played`. */
export const PIANO_GAMES = Object.freeze([...Object.keys(LEVEL_CONTESTS), ...Object.keys(SCORE_CONTESTS)]);

/** A contest waits this long, at most, for a game file nobody can read. */
export const SETTLE_LIMIT_MS = 6 * 3_600_000;

const PIECE_LEVEL_LABELS = Object.freeze({ silver: 'Silver', gold: 'Gold' });
/** Whole Piece: each piece-log level that counts, as the child knows it. */
const WHOLE_PIECE_LEVELS = Object.freeze({
  bronze: Object.freeze({ level: 'bronze', words: 'all Bronze' }),
  silver: Object.freeze({ level: 'silver', words: 'all Silver' }),
  gold: Object.freeze({ level: 'gold', words: 'all Gold' }),
  'polish-diamond': Object.freeze({ level: 'diamond', words: 'Polish diamond' }),
});

/** "files:a/b/fur-elise.mxl" reads "Fur Elise". Display only. */
function pieceTitle(scoreId) {
  const base = String(scoreId ?? '').split('/').pop().replace(/^[a-z]+:/i, '').replace(/\.[a-z0-9]+$/i, '');
  const words = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return 'A piece';
  return /\s/.test(base) || base !== base.toLowerCase() ? words : words.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

const LADDER_LABELS = Object.freeze({ match: 'rung', addressing: 'reading rung' });

const inWeek = (day, week) => typeof day === 'string' && day >= week.from && day <= week.to;

const isFinished = (g) => g.completed && g.endedBy !== 'left';
const isLevelWin = (g) => g.result === 'win' && isFinished(g) && Number.isFinite(g.level);
const playedDay = (g, studyDay) => (Number.isFinite(g.atMs) ? studyDay(g.atMs) : g.playedOn);

/** The earlier of two dated occurrences: by study day, then by instant. */
const earlier = (a, b) => (!b || a.day < b.day || (a.day === b.day && (a.atMs ?? Infinity) < (b.atMs ?? Infinity)));

function attemptPurpose(attempt) {
  return attempt?.purpose ?? (attempt?.challenge_id ? 'challenge' : 'practice');
}

/**
 * @param {object} deps
 * @param {{readGames(gameId, userIds, window): Promise<{games: Array, unread: Array, unreadOf?: string[], fresh: boolean}>}} deps.gameHistory  DataServicePianoGameRepository
 * @param {Record<string, (game: {userId, level, help, hints}) => boolean>} [deps.practiceRules]  by game: whether a win was a practice match, which leads no level contest
 * @param {{listCreatedBetween(userId, {fromMs, toMs}): Array}} deps.attemptStore  YamlPianoAttemptStore
 * @param {{list(userId): Array<{at, game, ladder, from, to}>}} deps.rungLog  PianoRungLog
 * @param {{list(userId): Array<{at, scoreId, level}>}} [deps.pieceLog]  PianoPieceLog
 * @param {{readForWeek(userId, week): {entries: Array<{at, scoreId, unitId, metal, start, end}>, fresh: boolean, exists: boolean, created: string|null}}} [deps.medallionLog]  PianoMedallionLog
 * @param {object} [deps.logger]
 * @param {string[]} [deps.games]  board games to read
 * @param {() => Promise<void>} [deps.yieldToLoop] Give other requests a turn between attempt histories.
 * @param {() => number} [deps.now]
 */
export function createPianoAchievementProvider({
  gameHistory, practiceRules = {}, attemptStore, rungLog, pieceLog = null, medallionLog = null, logger = null, games = Object.keys(BOARD_GAME_LABELS),
  now = () => Date.now(), yieldToLoop,
} = {}) {
  const badMedallions = new Set(); // each unusable medallion entry is reported once, not on every board read

  /** Every player's medallion log, read once per call however many metals ask. */
  function medallionReader({ learnerIds, week, schoolMs, studyDay }) {
    let read = null;
    const usable = (entry) => typeof entry?.at === 'string' && Number.isFinite(Date.parse(entry.at))
      && Boolean(entry.scoreId) && Boolean(entry.unitId) && Object.hasOwn(MEDALLION_CONTESTS, entry.metal);
    const readAll = () => {
      if (!medallionLog) throw new Error('medallion log unavailable');
      const medallions = new Map(); // learnerId -> the week's medallions; a player whose log cannot be read has no row
      let complete = true;
      let fresh = false;
      for (const id of learnerIds) {
        let log;
        try { log = medallionLog.readForWeek(id, week); } catch (error) {
          complete = false;
          logger?.warn?.('piano.achievements.medallion-log-unreadable', { userId: id, week: week.from, error: error?.message ?? String(error) });
          continue;
        }
        if (log.fresh) fresh = true;
        const createdMs = Date.parse(log.created ?? '');
        const older = Number.isFinite(createdMs) && studyDay(createdMs) < week.from;
        if (log.exists && !older) complete = false;
        const first = new Map(); // a medallion is earned once, on its earliest date
        for (const entry of log.entries) {
          if (entry?.at === null) continue; // from before medallions were dated
          if (!usable(entry)) {
            const seen = `${id}\u0000${JSON.stringify(entry)}`;
            if (!badMedallions.has(seen)) logger?.warn?.('piano.achievements.medallion-ignored', { userId: id, at: entry?.at ?? null, metal: entry?.metal ?? null, unitId: entry?.unitId ?? null });
            badMedallions.add(seen);
            continue;
          }
          const atMs = Date.parse(entry.at);
          const candidate = { day: studyDay(atMs), atMs, metal: entry.metal };
          const key = JSON.stringify([entry.scoreId, entry.unitId, entry.metal, entry.start, entry.end]);
          if (earlier(candidate, first.get(key))) first.set(key, { ...candidate, key });
        }
        medallions.set(id, [...first.values()].filter((medallion) => inWeek(medallion.day, week)));
      }
      return { medallions, settled: !fresh && (complete || now() >= schoolMs.toMs + SETTLE_LIMIT_MS) };
    };
    return () => { read ??= readAll(); return read; };
  }

  /** How many medallions of one metal each player earned in the week, as a contest. */
  const medallionsOf = (metal) => ({ week, today, readMedallions }) => {
    const { medallions, settled } = readMedallions();
    const standings = [...medallions].map(([learnerId, list]) => {
      const count = list.filter((medallion) => medallion.metal === metal).length;
      return { learnerId, score: count, value: count, unit: 'medallions' };
    });
    return { standings, closed: today != null && today > week.to, settled };
  };

  // Share the contest reader so all tiers use the same study days and IDs.
  function certificates({ learnerIds, readMedallions, unknownFor }) {
    const { medallions } = readMedallions();
    const out = {};
    for (const id of learnerIds) {
      if (!medallions.has(id)) unknownFor(id);
      else out[id] = medallions.get(id).map(({ key, day, metal }) => ({ key, day, level: metal }));
    }
    return out;
  }

  /** One game's files, read once per call however many sources ask. */
  function gameReader({ learnerIds, schoolMs }) {
    const reads = new Map();
    const read = async (game) => {
      const { games: list, unread, unreadOf = [], fresh } = await gameHistory.readGames(game, learnerIds, schoolMs);
      const waited = now() >= schoolMs.toMs + SETTLE_LIMIT_MS;
      return { settled: !fresh && (unread.length === 0 || waited), list, unreadOf: waited ? [] : unreadOf };
    };
    return (game) => {
      if (!reads.has(game)) reads.set(game, read(game));
      return reads.get(game);
    };
  }

  async function boardGameLevels({ learnerIds, week, studyDay, readGame }) {
    const out = Object.fromEntries(learnerIds.map((id) => [id, []]));
    const wanted = new Set(learnerIds);
    for (const game of games) {
      const first = new Map(); // `${userId}\u0000${level}` -> {day, atMs}
      for (const g of (await readGame(game)).list) {
        if (!wanted.has(g.userId) || !isLevelWin(g)) continue;
        const day = playedDay(g, studyDay);
        if (!day) continue;
        const key = `${g.userId}\u0000${g.level}`;
        const candidate = { day, atMs: g.atMs, userId: g.userId, level: g.level };
        if (earlier(candidate, first.get(key))) first.set(key, candidate);
      }
      for (const win of first.values()) {
        if (!inWeek(win.day, week)) continue;
        out[win.userId].push({ key: `${game}:${win.level}`, day: win.day, label: `${BOARD_GAME_LABELS[game] ?? game} level ${win.level}` });
      }
    }
    for (const list of Object.values(out)) list.sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key));
    return out;
  }

  /** A win that says the learner can beat that level: against the real opponent all game, and no practice match. */
  const isRankedLevelWin = (game, g) => isLevelWin(g) && g.ranked !== false && !practiceRules[game]?.(g);

  /** Each learner's best `valueOf` among the week's games that `counts` accepts, as a contest. */
  const weeklyBest = ({ game, unit, counts, valueOf, lift = 0 }) => async ({ learnerIds, week, today, studyDay, readGame }) => {
    const { settled, list } = await readGame(game);
    const standings = [];
    for (const learnerId of learnerIds) {
      const values = list.filter((g) => g.userId === learnerId && inWeek(playedDay(g, studyDay), week) && counts(g)).map(valueOf);
      if (values.length) standings.push({ learnerId, score: Math.max(...values) + lift, value: Math.max(...values), unit });
    }
    return { standings, closed: today != null && today > week.to, settled };
  };

  /**
   * Every finished game, once per study day. A game that cannot be read is left out and makes the list `partial`. One
   * damaged file may be a game of its player, so that player is unknown until the wait for it is over.
   */
  async function gamesPlayed({ learnerIds, week, studyDay, readGame, unknownFor }) {
    const played = Object.fromEntries(learnerIds.map((id) => [id, []]));
    const damaged = new Map(); // player -> the games with a file of theirs that cannot be read
    let partial = false;
    for (const game of PIANO_GAMES) {
      let list;
      let unreadOf;
      try { ({ list, unreadOf } = await readGame(game)); } catch { partial = true; continue; } // its contest logs why
      for (const id of unreadOf) damaged.set(id, [...(damaged.get(id) ?? []), game]);
      for (const g of list) {
        const day = playedDay(g, studyDay);
        if (!played[g.userId] || !isFinished(g) || !inWeek(day, week)) continue;
        if (!played[g.userId].some((p) => p.game === game && p.day === day)) played[g.userId].push({ game, day });
      }
    }
    for (const [id, names] of damaged) unknownFor(id, new Error(`unread game files: ${names.join(', ')}`));
    return { played, partial };
  }

  async function practiceDays({ learnerIds, week, schoolMs, studyDay }) {
    const out = {};
    for (const [index, id] of learnerIds.entries()) {
      if (index > 0 && yieldToLoop) await yieldToLoop();
      const days = new Set();
      for (const attempt of attemptStore.listCreatedBetween(id, { ...schoolMs, shared: true })) {
        if (attemptPurpose(attempt) !== 'challenge' || attempt?.verdict?.passed !== true) continue;
        const day = studyDay(Date.parse(attempt.created_at));
        if (inWeek(day, week)) days.add(day);
      }
      out[id] = [...days].sort();
    }
    return out;
  }

  function rungsReached({ learnerIds, week, studyDay }) {
    const out = {};
    for (const id of learnerIds) {
      const first = new Map(); // key -> {day, atMs, ...}
      for (const entry of rungLog.list(id)) {
        const atMs = Date.parse(entry?.at ?? '');
        const from = Number(entry?.from);
        const to = Number(entry?.to);
        if (!Number.isFinite(atMs) || !Number.isFinite(to) || !entry.game || !LADDER_LABELS[entry.ladder]) continue;
        const day = studyDay(atMs);
        // A jump of more than one rung reaches every rung in between.
        const lowest = Number.isFinite(from) && from < to ? from + 1 : to;
        for (let rung = lowest; rung <= to; rung += 1) {
          const key = `${entry.ladder}:${entry.game}:${rung}`;
          const candidate = { day, atMs, key, game: entry.game, ladder: entry.ladder, rung };
          if (earlier(candidate, first.get(key))) first.set(key, candidate);
        }
      }
      out[id] = [...first.values()]
        .filter((r) => inWeek(r.day, week))
        .sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key))
        .map((r) => ({ key: r.key, day: r.day, label: `${BOARD_GAME_LABELS[r.game] ?? r.game} ${LADDER_LABELS[r.ladder]} ${r.rung}` }));
    }
    return out;
  }

  /**
   * Each player's milestones from their own piece log. A log that cannot be read says nothing about the other players,
   * so it is unknown for its owner alone; no piece log at all is unknown for everybody.
   */
  const fromPieceLogs = (milestonesOf, { requireComplete = false } = {}) => (ctx) => {
    if (!pieceLog) throw new Error('piece log unavailable');
    const out = {};
    for (const id of ctx.learnerIds) {
      try {
        // An outstanding level holds up the piece awards, but Polish can still be read.
        if (requireComplete) pieceLog.checkComplete?.(id);
        if (!ctx.pieceLists.has(id)) ctx.pieceLists.set(id, pieceLog.list(id));
      } catch (error) { ctx.unknownFor(id, error); continue; }
      out[id] = milestonesOf(ctx.pieceLists.get(id), ctx);
    }
    return out;
  };

  function piecesFinished(entries, { week, studyDay }) {
    const first = new Map(); // key -> the earliest dated finish, which is the only one that counts
    for (const entry of entries) {
      const atMs = Date.parse(entry?.at ?? '');
      if (!Number.isFinite(atMs) || !entry.scoreId || !PIECE_LEVEL_LABELS[entry.level]) continue;
      const key = `${entry.level}:${entry.scoreId}`;
      const candidate = { day: studyDay(atMs), atMs, key, scoreId: entry.scoreId, level: entry.level };
      if (earlier(candidate, first.get(key))) first.set(key, candidate);
    }
    return [...first.values()]
      .filter((piece) => inWeek(piece.day, week))
      .sort((a, b) => a.day.localeCompare(b.day) || a.atMs - b.atMs || a.key.localeCompare(b.key))
      .map((piece) => ({ key: piece.key, day: piece.day, label: `${pieceTitle(piece.scoreId)} all ${PIECE_LEVEL_LABELS[piece.level]}` }));
  }

  /** One piece-log level as a milestone keyed by the piece: Polish gem or diamond. */
  const polishAwards = (level, noun) => (entries, { week, studyDay }) => {
    const first = new Map();
    for (const entry of entries) {
      const atMs = Date.parse(entry?.at ?? '');
      if (!Number.isFinite(atMs) || !entry.scoreId || entry.level !== level) continue;
      const candidate = { day: studyDay(atMs), atMs, key: entry.scoreId };
      if (earlier(candidate, first.get(candidate.key))) first.set(candidate.key, candidate);
    }
    return [...first.values()]
      .filter((award) => inWeek(award.day, week))
      .sort((a, b) => a.day.localeCompare(b.day) || a.atMs - b.atMs || a.key.localeCompare(b.key))
      .map((award) => ({ key: award.key, day: award.day, label: `${pieceTitle(award.key)} Polish ${noun}` }));
  };

  /** Each piece's first time at each level, with the level. How many of them pay is the rule's cap. */
  function wholePieces(entries, { week, studyDay }) {
    const first = new Map();
    for (const entry of entries) {
      const atMs = Date.parse(entry?.at ?? '');
      if (!Number.isFinite(atMs) || !entry.scoreId || !Object.hasOwn(WHOLE_PIECE_LEVELS, entry.level)) continue;
      const { level, words } = WHOLE_PIECE_LEVELS[entry.level];
      const candidate = { day: studyDay(atMs), atMs, key: `${level}:${entry.scoreId}`, scoreId: entry.scoreId, level, words };
      if (earlier(candidate, first.get(candidate.key))) first.set(candidate.key, candidate);
    }
    // A piece all Gold before is not newly all Bronze: its passages were cut again and replayed. Silver says nothing:
    // the final join can be played before every passage has its medallion.
    const replayed = (piece) => piece.level === 'bronze'
      && [...first.values()].some((other) => other.scoreId === piece.scoreId && (other.level === 'gold' || other.level === 'diamond') && other.atMs < piece.atMs);
    return [...first.values()]
      .filter((piece) => inWeek(piece.day, week) && !replayed(piece))
      .sort((a, b) => a.day.localeCompare(b.day) || a.atMs - b.atMs || a.key.localeCompare(b.key))
      .map((piece) => ({ key: piece.key, day: piece.day, label: `${pieceTitle(piece.scoreId)} ${piece.words}`, level: piece.level }));
  }

  const sources = [
    { activity: 'board-game-level', part: 'milestones', read: boardGameLevels },
    { activity: 'piano-practice', part: 'days', read: practiceDays },
    { activity: 'piano-rung', part: 'milestones', read: rungsReached },
    { activity: 'piano-piece', part: 'milestones', read: fromPieceLogs(piecesFinished, { requireComplete: true }) },
    { activity: 'piano-polish-gem', part: 'milestones', read: fromPieceLogs(polishAwards('polish-gem', 'gem')) },
    { activity: 'piano-polish-diamond', part: 'milestones', read: fromPieceLogs(polishAwards('polish-diamond', 'diamond')) },
    { activity: 'piano-whole-piece', part: 'milestones', read: fromPieceLogs(wholePieces, { requireComplete: true }) },
    ...Object.entries(MEDALLION_CONTESTS).map(([metal, activity]) => ({ activity, part: 'contest', read: medallionsOf(metal) })),
    { activity: 'piano-certifications', part: 'milestones', read: certificates },
    ...Object.entries(LEVEL_CONTESTS).map(([game, { activity, lift }]) => ({
      activity, part: 'contest', read: weeklyBest({ game, unit: 'level', counts: (g) => isRankedLevelWin(game, g), valueOf: (g) => g.level, lift }),
    })),
    ...Object.entries(SCORE_CONTESTS).map(([game, activity]) => ({
      activity, part: 'contest', read: weeklyBest({ game, unit: 'points', counts: (g) => isFinished(g) && g.score > 0, valueOf: (g) => g.score }),
    })),
    { activity: 'game-variety', part: 'played', read: gamesPlayed },
  ];

  return {
    name: 'piano',
    activities: [...PIANO_ACHIEVEMENT_ACTIVITIES],
    async week(args = {}) {
      const learnerIds = (args.learnerIds ?? []).map(String);
      const learners = Object.fromEntries(learnerIds.map((id) => [id, { days: {}, milestones: {} }]));
      const contests = {};
      const unavailable = [];
      const ctx = { ...args, learnerIds, pieceLists: new Map(),
        readGame: gameReader({ ...args, learnerIds }), readMedallions: medallionReader({ ...args, learnerIds }) };
      const warn = (activity, error, who = {}) => logger?.warn?.('piano.achievements.source-unavailable', {
        activity, ...who, week: args.week?.from ?? null, error: error?.message ?? String(error),
      });
      const t0 = Date.now();
      for (const source of sources) {
        const unknown = new Set(); // the players this source could not be read for
        const unknownFor = (id, error) => { unknown.add(id); warn(source.activity, error, { userId: id }); };
        try {
          const got = await source.read({ ...ctx, unknownFor });
          if (source.part === 'contest') {
            contests[source.activity] = got;
          } else if (source.part === 'played') {
            for (const id of learnerIds) learners[id].played = got.played[id];
            for (const id of unknown) (learners[id].unavailable ??= []).push(source.activity);
            if (got.partial) unavailable.push(source.activity);
          } else {
            for (const id of learnerIds) {
              // Left out rather than empty: an empty list would say they earned nothing.
              if (unknown.has(id)) (learners[id].unavailable ??= []).push(source.activity);
              else learners[id][source.part][source.activity] = got[id] ?? [];
            }
          }
        } catch (error) {
          warn(source.activity, error);
          unavailable.push(source.activity);
        }
      }
      logger?.debug?.('piano.achievements.week', {
        week: args.week?.from ?? null, learners: learnerIds.length, unavailable, ms: Date.now() - t0,
      });
      return { learners, contests, unavailable };
    },
  };
}

export default createPianoAchievementProvider;
