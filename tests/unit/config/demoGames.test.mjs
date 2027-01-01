import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { TIME_ZONE, TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { chooseGame, playGame } from '../../../tools/config/demo/chessGames.mjs';
import { seedGames } from '../../../tools/config/demo/games.mjs';
import { createChessLadderService } from '../../../__app_modules/games/chess/server/application/ChessLadderService.mjs';
import { describePosition } from '../../../__capabilities/gaming/portable/rulesets/chess/engine.mjs';
import { YamlArcadeGameSessionDatastore } from '../../../__app_modules/games/arcade/server/adapters/persistence/YamlArcadeGameSessionDatastore.mjs';
import { SummariseArcadeGameUsage } from '../../../__app_modules/games/arcade/server/application/usecases/SummariseArcadeGameUsage.mjs';
import { PartyGamesConfigProjection } from '../../../__app_modules/games/party-games/server/adapters/config/PartyGamesConfigProjection.mjs';
import { YamlGamingDefinitionStore } from '../../../__app_modules/games/party-games/server/adapters/persistence/YamlGamingDefinitionStore.mjs';
import { PartyGamesCatalog } from '../../../__app_modules/games/party-games/server/application/usecases/PartyGamesCatalog.mjs';
import { YamlGamingExperienceManifestStore } from '../../../__capabilities/gaming/server/adapters/persistence/YamlGamingExperienceManifestStore.mjs';
import { createGamingSessionRuntime } from '../../../__capabilities/gaming/server/composition/session-runtime.mjs';
import { activityPartyRuleModule } from '../../../__capabilities/gaming/portable/rulesets/activity-party/index.mjs';
import { jeopardyRuleModule } from '../../../__capabilities/gaming/portable/rulesets/jeopardy/index.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
let home;
let configService;
const seed = (options = {}) => seedGames({ ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE, ...options });
const at = (relative) => path.join(home.dataDir, relative);
const load = (relative) => parse(fs.readFileSync(at(relative), 'utf8'));
const definitionStore = () => new YamlGamingDefinitionStore({
  definitionsDir: at('household/gaming/games'), archiveDir: at('household/gaming/definitions'), contentGamesDir: at('content/games'), logger,
});
const ladder = createChessLadderService({
  readConfig: async () => load('household/gaming/chess.yml'),
  readProgress: (id) => load(`users/${id}/apps/chess/ladder.yml`), writeProgress: () => true,
});
const chessFiles = () => fs.readdirSync(at('household/gaming/log/chess'), { recursive: true }).filter((name) => name.endsWith('.yml'));

let counts;
beforeAll(async () => {
  home = renderDemoHousehold();
  expect(await seed({ dryRun: true })).toMatchObject({ packs: 6 });
  expect(fs.existsSync(at('household/gaming/games'))).toBe(false);
  counts = await seed();
  configService = await home.config();
}, 120000);
afterAll(() => home?.dispose());

describe('demo chess', () => {
  it('stops when a ladder on file cannot be used, and leaves it and the game log as they were', async () => {
    const damaged = renderDemoHousehold();
    try {
      const file = path.join(damaged.dataDir, 'users/robin/apps/chess/ladder.yml');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'results: [unclosed\n');
      await expect(seedGames({ ...damaged, today: TODAY, seed: 'test', timeZone: TIME_ZONE })).rejects.toThrow(/ladder of robin was not saved/);
      expect(fs.readFileSync(file, 'utf8')).toBe('results: [unclosed\n');
      const log = path.join(damaged.dataDir, 'household/gaming/log/chess');
      const names = fs.existsSync(log) ? fs.readdirSync(log, { recursive: true }) : [];
      expect(names.filter((name) => name.endsWith('robin.yml'))).toEqual([]);
    } finally { damaged.dispose(); }
  }, 120000);

  it('keeps whole games that end in the checkmate they claim', () => {
    for (const wanted of ['win', 'loss']) {
      const game = playGame(chooseGame(wanted, () => 0));
      expect(describePosition(game.finalFen)).toMatchObject({ outcome: 'checkmate', winner: wanted === 'win' ? 'w' : 'b' });
    }
  });

  it('shows a climber part-way up the ladder and a strong guest above', async () => {
    expect(chessFiles()).toHaveLength(counts.chessGames);
    const climber = await ladder.read('robin');
    const guest = await ladder.read('sherlock');
    expect(climber.unlocked_through).toBeGreaterThan(0);
    expect(guest.unlocked_through).toBeGreaterThan(climber.unlocked_through);
    const played = chessFiles().map((name) => load(`household/gaming/log/chess/${name}`));
    expect(new Set(played.map((game) => game.user_id))).toEqual(new Set(['robin', 'sherlock']));
    expect(new Set(played.map((game) => game.result))).toEqual(new Set(['win', 'loss']));
    expect(played.every((game) => game.ended_at <= `${TODAY}T21:00:00-05:00`)).toBe(true);
  });
});

describe('demo party games', () => {
  it('lists every pack as ready to play, with the family to choose from', async () => {
    const catalog = new PartyGamesCatalog({
      configProjection: new PartyGamesConfigProjection({ configService }),
      userService: { getProfile: (id) => configService.getUserProfile(id) },
      definitionStore: definitionStore(),
      manifestStore: new YamlGamingExperienceManifestStore({ manifestsDir: at('household/gaming/manifests'), logger }),
      resourcePresenter: () => null, logger,
    });
    const sets = catalog.listCatalog();
    expect(sets.map((set) => set.id).sort()).toEqual([
      'charades:family-night', 'dice:table-dice', 'draw-and-act:rainy-day', 'jeopardy:clues-and-puzzles', 'jeopardy:house-favorites', 'who-goes-first:household',
    ]);
    expect(sets.filter((set) => !set.valid)).toEqual([]);
    expect(catalog.getConfig().team_presets.length).toBeGreaterThan(0);
  });

  it('reopens a finished quiz with its scores and a finished charades night', async () => {
    const { coordinator } = createGamingSessionRuntime({
      definitions: definitionStore(), snapshotsDir: at('household/gaming/snapshots'), journalsDir: at('household/gaming/journals'),
      rulesets: [jeopardyRuleModule, activityPartyRuleModule], createIds: () => ({ session: () => 's', command: () => 'c', seed: () => 1 }), clock: { now: () => new Date() },
    });
    const ids = fs.readdirSync(at('household/gaming/journals')).map((name) => name.replace('.jsonl', ''));
    expect(ids).toHaveLength(counts.partyNights);
    const phases = [];
    for (const id of ids) phases.push((await coordinator.resume(id, { role: 'host' })).state.phase);
    expect(new Set(phases)).toEqual(new Set(['done', 'complete']));
  });
});

describe('demo arcade', () => {
  it('adds up who played what, with the family gamer on top', async () => {
    const sessions = new YamlArcadeGameSessionDatastore({ configService });
    const usage = await new SummariseArcadeGameUsage({ sessions, logger }).execute({ since: '2026-09-01T00:00:00Z', until: `${TODAY}T23:59:59Z` });
    expect(usage.totalPlayedMs).toBeGreaterThan(4 * 3_600_000);
    const found = await sessions.listSince('2026-09-01T00:00:00Z', `${TODAY}T23:59:59Z`);
    const turns = {};
    for (const { userId } of found) turns[userId] = (turns[userId] ?? 0) + 1;
    expect(Object.keys(turns).sort()).toEqual(['dorothy', 'mickey', 'robin', 'winnie']);
    expect(Object.entries(turns).sort((a, b) => b[1] - a[1])[0][0]).toBe('mickey');
  });
});

describe('games as the clock runs', () => {
  it('records only what is over by then, and adds the rest without changing it', async () => {
    const other = renderDemoHousehold();
    const friday = '2026-12-18';
    const root = path.join(other.dataDir, 'household/gaming');
    const run = (hour, day = friday) => seedGames({ ...other, today: day, now: new Date(`${day}T${hour}:00:00-05:00`), seed: 'test', timeZone: TIME_ZONE });
    // The time a chess game, an arcade turn or a games night ended, by file.
    const endings = () => Object.fromEntries(Object.entries({ ...snapshotTree(path.join(root, 'log')), ...snapshotTree(path.join(root, 'arcade-game-sessions/history')), ...snapshotTree(path.join(root, 'journals')) })
      .map(([name, body]) => [name, [...Buffer.from(body, 'base64').toString().matchAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g)].map(([at]) => at).sort().at(-1)]));
    try {
      let earlier = null;
      for (const hour of ['07', '13', '21']) {
        await run(hour);
        const now = endings();
        for (const [name, at] of Object.entries(now)) expect(Date.parse(at), name).toBeLessThanOrEqual(Date.parse(`${friday}T${hour}:00:00-05:00`));
        if (earlier) expect(now).toMatchObject(earlier);
        earlier = now;
      }
      expect(Object.keys(earlier)).toContain(`game:demo-${friday}.jsonl`);
      await run('21', '2026-12-20');
      expect(endings()).toMatchObject(earlier);
      // Going hour by hour ends in the same files as arriving late.
      const once = renderDemoHousehold();
      try {
        await seedGames({ ...once, today: friday, now: new Date(`${friday}T21:00:00-05:00`), seed: 'test', timeZone: TIME_ZONE });
        await seedGames({ ...once, today: '2026-12-20', now: new Date('2026-12-20T21:00:00-05:00'), seed: 'test', timeZone: TIME_ZONE });
        expect(snapshotTree(root)).toEqual(snapshotTree(path.join(once.dataDir, 'household/gaming')));
      } finally { once.dispose(); }
    } finally { other.dispose(); }
  }, 180000);
});

describe('running the games seeder again', () => {
  it('changes nothing on the same day', async () => {
    const before = snapshotTree(home.dataDir);
    await seed();
    expect(snapshotTree(home.dataDir)).toEqual(before);
  }, 60000);

  it('adds the days since, once, and keeps what people did themselves', async () => {
    const own = at('household/gaming/log/chess/2026-12-21/mine.yml');
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, stringify({ game_id: 'mine', user_id: 'dorothy' }));
    const rules = at('household/gaming/games/dice:table-dice/rules.yml');
    fs.appendFileSync(rules, '# ours now\n');
    const nights = fs.readdirSync(at('household/gaming/journals'));
    const before = chessFiles();
    await seed({ today: '2027-01-05' });
    expect(fs.existsSync(own)).toBe(true);
    expect(fs.readFileSync(rules, 'utf8')).toContain('# ours now');
    expect(fs.readdirSync(at('household/gaming/journals')).length).toBe(nights.length + 2);
    expect(chessFiles()).toEqual(expect.arrayContaining(before));
    const after = snapshotTree(home.dataDir);
    await seed({ today: '2027-01-05' });
    expect(snapshotTree(home.dataDir)).toEqual(after);
  }, 60000);
});
