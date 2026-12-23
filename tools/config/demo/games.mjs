/**
 * The demo's games: chess at the piano with a ladder to climb, quiz and charades
 * nights, and a record of arcade play. Chess goes through the app's rules and
 * ladder service, party games through its session runtime, and arcade time through
 * its own session record, so every score is one the app worked out itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { chessArchiveDayDir } from '../../../__app_modules/games/chess/portable/archivePaths.mjs';
import { createLadderProgress, resolveRoster } from '../../../__app_modules/games/chess/portable/ladder.mjs';
import { createChessLadderService } from '../../../__app_modules/games/chess/server/application/ChessLadderService.mjs';
import { buildChessArchiveFilename } from '../../../__app_modules/games/chess/server/adapters/persistence/ChessRecordNames.mjs';
import { chooseGame, playGame } from './chessGames.mjs';
import { ArcadeGameSession } from '../../../__app_modules/games/arcade/server/domain/entities/ArcadeGameSession.mjs';
import { YamlArcadeGameSessionDatastore } from '../../../__app_modules/games/arcade/server/adapters/persistence/YamlArcadeGameSessionDatastore.mjs';
import { GamingApplication } from '../../../__app_modules/games/party-games/server/application/runtime/GamingApplication.mjs';
import { YamlClueHistory } from '../../../__app_modules/games/party-games/server/adapters/persistence/YamlClueHistory.mjs';
import { YamlGamingDefinitionStore } from '../../../__app_modules/games/party-games/server/adapters/persistence/YamlGamingDefinitionStore.mjs';
import { YamlGamingExperienceManifestStore } from '../../../__capabilities/gaming/server/adapters/persistence/YamlGamingExperienceManifestStore.mjs';
import { createGamingSessionRuntime } from '../../../__capabilities/gaming/server/composition/session-runtime.mjs';
import { activityPartyRuleModule } from '../../../__capabilities/gaming/portable/rulesets/activity-party/index.mjs';
import { jeopardyRuleModule } from '../../../__capabilities/gaming/portable/rulesets/jeopardy/index.mjs';
import { loadYamlSafe, saveYaml } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { ARCADE_TITLES, CHARADES_CLUES, GAMES, MANIFESTS, PICTURES } from './gamesTexts.mjs';
import { historyDates } from './script.mjs';
import { demoNow, localStamp, localToIso } from './localTime.mjs';
import { between, makeRandom, pick } from './random.mjs';

// Who plays. A rename is an edit here only.
const PEOPLE = {
  head: 'olive', rider: 'popeye', climber: 'robin-hood', gamer: 'mickey',
  little: 'winnie', chessPlayer: 'sherlock', visitor: 'dorothy',
};
const ARCADE_DEVICE = 'living-room-tv';
const MINUTE = 60_000;
// A games night starts at seven and is written down once it is over.
const PARTY = { starts: 19 * 60, over: 20 * 60 + 40 };

// Chess: chance of a game a day, how often it is won, and where the ladder starts.
const CHESS = {
  climber: { chance: 0.6, win: 0.8, startsAt: 0, from: 960, hints: 0.2, paceMs: [6_000, 16_000] },
  chessPlayer: { chance: 0.35, win: 0.85, startsAt: 9, from: 1260, hints: 0, paceMs: [14_000, 34_000] },
};

// Arcade: chance of a turn a day, favourite titles, and minutes at a time.
const ARCADE = {
  gamer: { chance: 0.5, titles: ['barnacle', 'barnacle', 'whistle', 'turnip'], minutes: [18, 42], from: 975 },
  climber: { chance: 0.14, titles: ['lantern', 'whistle'], minutes: [12, 30], from: 1030 },
  visitor: { chance: 0.12, titles: ['turnip', 'lantern'], minutes: [15, 35], from: 1080 },
  little: { chance: 0.08, titles: ['honey'], minutes: [5, 12], from: 630 },
};

const isoAt = (day, minutes, timeZone) => localToIso(localStamp(day, minutes), timeZone);
const plus = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();
const isFriday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay() === 5;

function writeMissing(file, text) {
  if (fs.existsSync(file)) return 0;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return 1;
}

/** Packs and settings a person may edit later, so an existing file is left alone. */
function writePacks(dataDir) {
  const gaming = path.join(dataDir, 'household/gaming');
  let files = 0;
  for (const manifest of MANIFESTS) files += writeMissing(path.join(gaming, 'manifests', `${manifest.id}.yml`), stringify(manifest));
  for (const { id, module, experience, rules, content } of GAMES) {
    const folder = path.join(gaming, 'games', id);
    files += writeMissing(path.join(folder, 'rules.yml'), stringify({
      artifact: { kind: 'gaming-rules', version: 1, id }, rule_module: { id: module, version: 1 }, experience: { id: experience, version: 1 }, ...rules,
    }));
    files += writeMissing(path.join(folder, 'content.yml'), stringify({ artifact: { kind: 'gaming-content', version: 1, id }, ...content }));
  }
  const charades = path.join(dataDir, 'content/games/charades');
  files += writeMissing(path.join(charades, 'clues.yml'), stringify(CHARADES_CLUES));
  for (const [id, , drawing] of PICTURES) files += writeMissing(path.join(charades, 'images', `${id}.svg`), drawing);
  return files;
}

function planChess(days, seed, timeZone, until) {
  const games = [];
  for (const [role, habit] of Object.entries(CHESS)) {
    for (const day of days) {
      const random = makeRandom(`${seed}:games:chess:${role}:${day}`);
      if (random() >= habit.chance) continue;
      const wanted = random() < habit.win ? 'win' : 'loss';
      const chosen = chooseGame(wanted, random);
      const startedAt = isoAt(day, Math.floor(habit.from + random() * 45), timeZone);
      const durationMs = Math.round(between(random, ...habit.paceMs) * chosen.sans.length);
      const hints = random() < habit.hints ? 2 : 0;
      if (Date.parse(startedAt) + durationMs > until) continue;
      games.push({ userId: PEOPLE[role], day, startsAt: habit.startsAt, chosen, startedAt, durationMs, hints });
    }
  }
  return games.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

async function writeChess(games, dataDir) {
  const household = path.join(dataDir, 'household');
  const readConfig = async () => loadYamlSafe(path.join(household, 'gaming/chess')) || {};
  const ladderFile = (userId) => path.join(dataDir, 'users', userId, 'apps/chess/ladder');
  let startsAt = 0;
  const ladder = createChessLadderService({
    readConfig,
    readProgress: (userId) => loadYamlSafe(ladderFile(userId)) || { ...createLadderProgress(), unlocked_through: startsAt },
    writeProgress: (userId, progress) => { saveYaml(ladderFile(userId), progress); return true; },
  });
  const roster = resolveRoster(await readConfig());
  let written = 0;
  for (const plan of games) {
    const { userId, day, durationMs } = plan;
    const folder = path.join(household, chessArchiveDayDir(day));
    const ending = `-demo-${userId}`;
    // Already played on an earlier run: its result is in the ladder too.
    if (fs.existsSync(folder) && fs.readdirSync(folder).some((name) => name.endsWith(`${ending}.yml`))) continue;
    const game = playGame(plan.chosen);
    startsAt = plan.startsAt;
    const level = (await ladder.read(userId)).unlocked_through;
    const endedAt = plus(plan.startedAt, durationMs);
    const help = { hints: plan.hints, best_moves: 0, takebacks: 0 };
    const record = {
      game_id: `chess-demo-${userId}-${day}`, user_id: userId, played_on: day, started_at: plan.startedAt, ended_at: endedAt,
      duration_ms: durationMs, completed: true, ended_by: 'game_over', result: game.result, outcome: game.outcome,
      player_color: 'w', rung: null, opponent: { level, name: roster[level]?.name ?? null }, addressing: 'staff', scheme: null,
      initial_fen: game.initialFen, final_fen: game.finalFen, move_count: game.moves.length, moves: game.moves,
      timing: { mode: 'off', quality: 'off', initial_ms: null, increment_ms: null, spent_ms: { w: 0, b: 0 }, timed_moves: 0 }, help,
    };
    const name = buildChessArchiveFilename(record, userId, new Date(endedAt)).replace(/-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, ending);
    saveYaml(path.join(folder, name), { ...record, archived_at: endedAt });
    await ladder.recordGame(userId, { completed: true, result: game.result, outcome: game.outcome, level, help, ended_at: endedAt });
    written += 1;
  }
  return written;
}

const TEAMS = [
  { id: 'team-1', name: 'The Grown-ups', color: '#3b82f6', members: ['head', 'rider', 'chessPlayer'] },
  { id: 'team-2', name: 'The Kids', color: '#f59e0b', members: ['climber', 'gamer', 'visitor'] },
];
const CHARADES_PLAYERS = ['rider', 'gamer', 'climber', 'little', 'visitor'];

/** Every Friday, quiz night and charades by turns. */
const planParties = (days, timeZone, until) => days.filter((day) => isFriday(day) && Date.parse(isoAt(day, PARTY.over, timeZone)) <= until).map((day) => {
  const week = Math.floor(Date.parse(`${day}T00:00:00Z`) / (7 * 86_400_000));
  return { day, sessionId: `game:demo-${day}`, kind: week % 2 ? 'charades' : 'quiz', definitionId: week % 2 ? 'charades:family-night' : GAMES[week % 4 ? 1 : 0].id };
});

/** One quiz to the end: every clue picked, answered and judged, then the final. */
async function playQuiz(send, first, random) {
  let view = await send({ type: 'jeopardy.start_round' }, first);
  while (view.state.phase !== 'done') {
    const { state } = view;
    if (state.phase === 'board') {
      const { categories } = state.set.rounds[state.roundIndex];
      const open = categories.flatMap((entry, cat) => entry.clues.map((_, row) => ({ cat, row })))
        .filter(({ cat, row }) => !state.used[`${state.roundIndex}:${cat}:${row}`]);
      view = await send({ type: 'jeopardy.select_at', ...pick(random, open) }, view);
    } else if (state.phase === 'wager') view = await send({ type: 'jeopardy.set_wager', amount: pick(random, [50, 100, 200]) }, view);
    else if (state.phase === 'clue') view = await send({ type: 'jeopardy.reveal' }, view);
    else if (state.phase === 'judging') view = await send({ type: 'jeopardy.judge', correct: random() < 0.68 }, view);
    else if (state.phase === 'answer-review') view = await send({ type: 'jeopardy.return_to_board' }, view);
    else if (state.phase === 'round-decision') view = await send({ type: 'jeopardy.continue_round' }, view);
    else if (state.phase === 'round-intro' || state.phase === 'final-category') view = await send({ type: 'jeopardy.start_round' }, view);
    else if (state.phase === 'final-wager') {
      const teamId = state.teamIds.find((id) => state.finalWagers[id] == null);
      view = await send({ type: 'jeopardy.set_final_wager', teamId, amount: pick(random, [100, 200, 300]) }, view);
    } else if (state.phase === 'final-clue') view = await send({ type: 'jeopardy.reveal' }, view);
    else if (state.phase === 'final-judging') {
      const teamId = state.teamIds.find((id) => state.finalJudged[id] == null);
      view = await send({ type: 'jeopardy.judge_final', teamId, correct: random() < 0.6 }, view);
    } else throw new Error(`The demo quiz stopped at ${state.phase}`);
  }
}

async function playCharades(send, first) {
  const next = {
    'performer-ready': 'performer.ready', 'challenge-ready': 'challenge.start', performing: 'challenge.finish', 'challenge-complete': 'challenge.next',
  };
  let view = first;
  while (view.state.phase !== 'complete') view = await send({ type: next[view.state.phase] }, view);
}

async function writeParties(planned, { dataDir, seed, timeZone, named }) {
  const gaming = path.join(dataDir, 'household/gaming');
  const journalsDir = path.join(gaming, 'journals');
  const parties = planned.filter(({ sessionId }) => !fs.existsSync(path.join(journalsDir, `${sessionId}.jsonl`)));
  if (!parties.length) return 0;
  let current = null;
  let now = 0;
  const ids = { session: () => current.sessionId, command: () => `cmd:demo-${current.day}-${current.step += 1}`, seed: () => 7 };
  const definitions = new YamlGamingDefinitionStore({
    definitionsDir: path.join(gaming, 'games'), archiveDir: path.join(gaming, 'definitions'), contentGamesDir: path.join(dataDir, 'content/games'),
  });
  const rulesets = [jeopardyRuleModule, activityPartyRuleModule];
  const { coordinator } = createGamingSessionRuntime({
    definitions, snapshotsDir: path.join(gaming, 'snapshots'), journalsDir, rulesets, createIds: () => ids, clock: { now: () => new Date(now) },
  });
  const application = new GamingApplication({
    coordinator, definitions, ruleModules: rulesets,
    manifestStore: new YamlGamingExperienceManifestStore({ manifestsDir: path.join(gaming, 'manifests') }),
    clueHistory: new YamlClueHistory({ historyDir: path.join(gaming, 'history') }),
  });
  let written = 0;
  for (const party of parties) {
    current = { ...party, step: 0 };
    now = Date.parse(isoAt(party.day, PARTY.starts, timeZone));
    const random = makeRandom(`${seed}:games:party:${party.day}`);
    const viewer = { role: 'host' };
    const seats = party.kind === 'quiz'
      ? TEAMS.map((team) => ({ ...team, members: team.members.map(named) }))
      : CHARADES_PLAYERS.map((role) => ({ ...named(role), members: [named(role)] }));
    const setup = party.kind === 'quiz' ? { seats, teams: seats } : {
      seats,
      charades_presentation: {
        schema: 'charades-presentation/v1',
        by_participant: Object.fromEntries(CHARADES_PLAYERS.map((role) => [PEOPLE[role], role === 'little' ? 'image' : 'text'])),
      },
    };
    const first = await application.createSession({
      definitionId: party.definitionId, surfaceId: 'party-games', participants: seats.flatMap((seat) => seat.members), seats, setup,
      seed: Math.floor(random() * 0xffffffff), viewer,
    });
    const send = (command, view) => {
      now += Math.round(between(random, 6, 28)) * 1000;
      return application.dispatch(party.sessionId, {
        command_id: ids.command(), actor_id: 'host', expected_revision: view.header.revision, logical_time: now, command,
      }, viewer);
    };
    if (party.kind === 'quiz') await playQuiz(send, first, random); else await playCharades(send, first);
    written += 1;
  }
  return written;
}

function planArcade(days, seed, timeZone, until) {
  const turns = [];
  for (const [role, habit] of Object.entries(ARCADE)) {
    for (const day of days) {
      const random = makeRandom(`${seed}:games:arcade:${role}:${day}`);
      if (random() >= habit.chance) continue;
      const joined = role !== 'little' && random() < 0.2 ? [PEOPLE[role === 'visitor' ? 'gamer' : 'visitor']] : [];
      turns.push({
        id: `demo-${day}-${PEOPLE[role]}`, userId: PEOPLE[role], participants: [PEOPLE[role], ...joined],
        content: { ...ARCADE_TITLES[pick(random, habit.titles)], console: 'homebrew', consoleLabel: 'Homebrew' },
        startedAt: isoAt(day, Math.floor(habit.from + random() * 30), timeZone), minutes: Math.round(between(random, ...habit.minutes)),
      });
    }
  }
  return turns.filter((turn) => Date.parse(turn.startedAt) + turn.minutes * MINUTE <= until).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

async function writeArcade(turns, dataDir) {
  const store = new YamlArcadeGameSessionDatastore({ configService: { getHouseholdPath: (relative) => path.join(dataDir, 'household', relative) } });
  const latest = await store.findCurrentForDevice(ARCADE_DEVICE);
  let written = 0;
  for (const turn of turns) {
    const endedAt = plus(turn.startedAt, turn.minutes * MINUTE);
    if (await store.findById(turn.id, { on: endedAt })) continue;
    const session = ArcadeGameSession.open({
      id: turn.id, deviceId: ARCADE_DEVICE, surface: 'browser', userId: turn.userId, content: turn.content, participants: turn.participants, trustedGapMs: 2 * MINUTE,
    });
    for (let minute = 0; minute <= turn.minutes; minute += 1) {
      session.observe({ state: 'playing', observedAt: plus(turn.startedAt, minute * MINUTE), controllers: turn.participants.length });
    }
    await store.save(session.end({ endedAt, reason: 'quit' }));
    written += 1;
  }
  // The screen's latest game stays the latest one, whoever recorded it.
  const now = written && latest ? await store.findCurrentForDevice(ARCADE_DEVICE) : null;
  if (now && String(latest.startedAt) > String(now.startedAt)) {
    saveYaml(path.join(dataDir, 'household/gaming/arcade-game-sessions/current', ARCADE_DEVICE), latest.toSnapshot());
  }
  return written;
}

/** Everything that had been played by `now`. A game still going on is written down on a later run. */
export async function seedGames({ dataDir, today, now, seed, timeZone, users = [], dryRun = false }) {
  const until = demoNow({ now, today, timeZone }).getTime();
  const days = historyDates(today);
  const chess = planChess(days, seed, timeZone, until);
  const parties = planParties(days, timeZone, until);
  const arcade = planArcade(days, seed, timeZone, until);
  if (!dryRun) {
    writePacks(dataDir);
    const names = new Map(users.map(({ id, name }) => [id, name]));
    const named = (role) => ({ id: PEOPLE[role], name: names.get(PEOPLE[role]) || PEOPLE[role] });
    await writeChess(chess, dataDir);
    await writeParties(parties, { dataDir, seed, timeZone, named });
    await writeArcade(arcade, dataDir);
  }
  return { packs: GAMES.length, chessGames: chess.length, partyNights: parties.length, arcadeSessions: arcade.length };
}
