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
 *   game-variety     (played)        every game above finished, win or lose,
 *                                    per study day.
 *
 * Milestones are reported only when their day falls inside the week, and a
 * key is the achievement's identity forever: the same win or rung never
 * reports twice, because only the first-ever occurrence is dated. Each
 * sub-source fails on its own — a broken attempt folder makes piano-practice
 * unavailable, never the board games. Each game's files are read once per call.
 *
 * A contest's `settled` is false while a file of its game and week cannot be
 * read, is cut short, or was there before and has gone, or a folder of the
 * game was first read less than an hour ago (a restart forgets what was there
 * before), for at most `SETTLE_LIMIT_MS` after the week. The economy does not decide it until then.
 *
 * Levels and rungs are in the units the game stores and shows: chess's
 * opponent levels are zero-based (Level 0 … Level 9), the others one-based.
 * The rung log has no history before it shipped (2026-11), so a rung reached
 * before then is never a milestone. The piece log is the same (2026-11-18):
 * it is written only when one saved take finishes the piece, so legacy credit
 * and re-derived certification are never milestones.
 */
export const PIANO_ACHIEVEMENT_ACTIVITIES = Object.freeze(['board-game-level', 'piano-practice', 'piano-rung', 'piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score', 'game-variety']);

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
});

/** The canonical ids of the games this provider reports as `played`. */
export const PIANO_GAMES = Object.freeze([...Object.keys(LEVEL_CONTESTS), ...Object.keys(SCORE_CONTESTS)]);

/** A contest waits this long, at most, for a game file nobody can read. */
export const SETTLE_LIMIT_MS = 6 * 3_600_000;

const PIECE_LEVEL_LABELS = Object.freeze({ silver: 'Silver', gold: 'Gold' });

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
 * @param {{readGames(gameId, userIds, window): Promise<{games: Array, unread: Array, fresh: boolean}>}} deps.gameHistory  DataServicePianoGameRepository
 * @param {Record<string, (game: {userId, level, help, hints}) => boolean>} [deps.practiceRules]  by game: whether a win was a practice match, which leads no level contest
 * @param {{listCreatedBetween(userId, {fromMs, toMs}): Array}} deps.attemptStore  YamlPianoAttemptStore
 * @param {{list(userId): Array<{at, game, ladder, from, to}>}} deps.rungLog  PianoRungLog
 * @param {{list(userId): Array<{at, scoreId, level}>}} [deps.pieceLog]  PianoPieceLog
 * @param {object} [deps.logger]
 * @param {string[]} [deps.games]  board games to read
 * @param {() => number} [deps.now]
 */
export function createPianoAchievementProvider({
  gameHistory, practiceRules = {}, attemptStore, rungLog, pieceLog = null, logger = null, games = Object.keys(BOARD_GAME_LABELS),
  now = () => Date.now(),
} = {}) {
  /** One game's files, read once per call however many sources ask. */
  function gameReader({ learnerIds, schoolMs }) {
    const reads = new Map();
    const read = async (game) => {
      const { games: list, unread, fresh } = await gameHistory.readGames(game, learnerIds, schoolMs);
      return { settled: (unread.length === 0 && !fresh) || now() >= schoolMs.toMs + SETTLE_LIMIT_MS, list };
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

  /** Every finished game, once per study day. A game that cannot be read is left out and makes the list `partial`. */
  async function gamesPlayed({ learnerIds, week, studyDay, readGame }) {
    const played = Object.fromEntries(learnerIds.map((id) => [id, []]));
    let partial = false;
    for (const game of PIANO_GAMES) {
      let list;
      try { ({ list } = await readGame(game)); } catch { partial = true; continue; } // its contest logs why
      for (const g of list) {
        const day = playedDay(g, studyDay);
        if (!played[g.userId] || !isFinished(g) || !inWeek(day, week)) continue;
        if (!played[g.userId].some((p) => p.game === game && p.day === day)) played[g.userId].push({ game, day });
      }
    }
    return { played, partial };
  }

  function practiceDays({ learnerIds, week, schoolMs, studyDay }) {
    const out = {};
    for (const id of learnerIds) {
      const days = new Set();
      for (const attempt of attemptStore.listCreatedBetween(id, schoolMs)) {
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

  function piecesFinished({ learnerIds, week, studyDay }) {
    if (!pieceLog) throw new Error('piece log unavailable');
    const out = {};
    for (const id of learnerIds) {
      const first = new Map(); // key -> the earliest dated finish, which is the only one that counts
      for (const entry of pieceLog.list(id)) {
        const atMs = Date.parse(entry?.at ?? '');
        if (!Number.isFinite(atMs) || !entry.scoreId || !PIECE_LEVEL_LABELS[entry.level]) continue;
        const key = `${entry.level}:${entry.scoreId}`;
        const candidate = { day: studyDay(atMs), atMs, key, scoreId: entry.scoreId, level: entry.level };
        if (earlier(candidate, first.get(key))) first.set(key, candidate);
      }
      out[id] = [...first.values()]
        .filter((piece) => inWeek(piece.day, week))
        .sort((a, b) => a.day.localeCompare(b.day) || a.atMs - b.atMs || a.key.localeCompare(b.key))
        .map((piece) => ({ key: piece.key, day: piece.day, label: `${pieceTitle(piece.scoreId)} all ${PIECE_LEVEL_LABELS[piece.level]}` }));
    }
    return out;
  }

  /** One piece-log level as a milestone keyed by the piece: Polish gem or diamond. */
  const polishAwards = (level, noun) => ({ learnerIds, week, studyDay }) => {
    if (!pieceLog) throw new Error('piece log unavailable');
    const out = {};
    for (const id of learnerIds) {
      const first = new Map();
      for (const entry of pieceLog.list(id)) {
        const atMs = Date.parse(entry?.at ?? '');
        if (!Number.isFinite(atMs) || !entry.scoreId || entry.level !== level) continue;
        const candidate = { day: studyDay(atMs), atMs, key: entry.scoreId };
        if (earlier(candidate, first.get(candidate.key))) first.set(candidate.key, candidate);
      }
      out[id] = [...first.values()]
        .filter((award) => inWeek(award.day, week))
        .sort((a, b) => a.day.localeCompare(b.day) || a.atMs - b.atMs || a.key.localeCompare(b.key))
        .map((award) => ({ key: award.key, day: award.day, label: `${pieceTitle(award.key)} Polish ${noun}` }));
    }
    return out;
  };

  const sources = [
    { activity: 'board-game-level', part: 'milestones', read: boardGameLevels },
    { activity: 'piano-practice', part: 'days', read: practiceDays },
    { activity: 'piano-rung', part: 'milestones', read: rungsReached },
    { activity: 'piano-piece', part: 'milestones', read: piecesFinished },
    { activity: 'piano-polish-gem', part: 'milestones', read: polishAwards('polish-gem', 'gem') },
    { activity: 'piano-polish-diamond', part: 'milestones', read: polishAwards('polish-diamond', 'diamond') },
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
      const ctx = { ...args, learnerIds, readGame: gameReader({ ...args, learnerIds }) };
      const t0 = Date.now();
      for (const source of sources) {
        try {
          const got = await source.read(ctx);
          if (source.part === 'contest') {
            contests[source.activity] = got;
          } else if (source.part === 'played') {
            for (const id of learnerIds) learners[id].played = got.played[id];
            if (got.partial) unavailable.push(source.activity);
          } else {
            for (const id of learnerIds) learners[id][source.part][source.activity] = got[id] ?? [];
          }
        } catch (error) {
          logger?.warn?.('piano.achievements.source-unavailable', {
            activity: source.activity, week: args.week?.from ?? null, error: error?.message ?? String(error),
          });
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
