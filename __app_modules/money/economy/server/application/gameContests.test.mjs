// @vitest-environment node
// The weekly game contests and the games-played pearl, end to end: records on
// disk through each module's real store and provider, merged, then priced.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFitnessAchievementProvider } from '../../../../wellness/fitness/server/application/measures/fitnessAchievementProvider.mjs';
import { createFitnessServices } from '../../../../wellness/fitness/server/composition/runtime.mjs';
import { createPianoAchievementEvidence } from '../../../../learning/piano/server/composition/achievements.mjs';
import { DataServicePianoGameRepository } from '../../../../learning/piano/server/adapters/game-platform/DataServicePianoGameRepository.mjs';
import { saveYaml } from '#system/utils/FileIO.mjs';
import { validateRuleset, evaluateEarnings } from '../domain/earnings/index.mjs';
import { CompositeAchievementEvidence } from './CompositeAchievementEvidence.mjs';

const H = 3_600_000;
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const WEEK = { from: '2026-11-02', to: '2026-11-08' };
const FROM = Date.parse('2026-11-02T04:00:00Z');
const KIDS = ['kid-a', 'kid-b'];
const studyDay = (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10);

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'game-contests-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

// One read of the week, as the board makes all day long: nothing is settled in
// the hour after the server first read a week's folders.
const READ = { learnerIds: KIDS, week: WEEK, schoolMs: { fromMs: FROM, toMs: FROM + 7 * 24 * H }, ringMs: { fromMs: FROM, toMs: FROM + 5.5 * 24 * H }, contestClosed: true, today: '2026-11-09', studyDay };

/** The fitness module `afterMs` after the week closed, on a server up since an hour before that (`upMs`). */
async function fitness({ afterMs = H, upMs = H } = {}) {
  const clock = { ms: FROM + 7 * 24 * H + afterMs - upMs };
  const configService = { getHouseholdPath: (rel) => path.join(root, 'household', rel) };
  const services = createFitnessServices({ configService, mediaRoot: root, defaultHouseholdId: 'home', loadFitnessConfig: () => ({}), logger: silent, now: () => clock.ms });
  const provider = createFitnessAchievementProvider({
    races: services.cycleRaceService, gliderRuns: services.skylineGliderRunService, gliderActs: { list: () => [] },
    cycleGameConfig: () => ({ featured_courses: [{ id: 'sprint', win_condition: 'distance', goal_m: 500 }] }),
    invadersRuns: services.skylineInvadersRunService, reflexBallRuns: services.reflexBallRunService,
    fitnessRings: { standings: async ({ learnerIds }) => learnerIds.map((learnerId) => ({ learnerId, rings: 0 })) },
    sessions: { listSessionsInRange: async () => [] }, now: () => clock.ms, logger: silent,
  });
  await provider.week(READ);
  clock.ms += upMs;
  return { services, provider };
}

function piano({ now = () => Date.now() } = {}) {
  const facet = (at) => ({
    resolveDir: at, read: () => null,
    write: (rel, data, id) => { const file = at(rel, id).replace(/\.yml$/, ''); fs.mkdirSync(path.dirname(file), { recursive: true }); saveYaml(file, data); return true; },
  });
  const dataService = { user: facet((rel, id) => path.join(root, 'users', id, rel)), household: facet((rel) => path.join(root, 'household', rel)) };
  const configService = { getDataDir: () => root, getHouseholdAppConfig: () => ({}) };
  const games = new DataServicePianoGameRepository({ dataService, configService, now });
  return { games, provider: createPianoAchievementEvidence({ configService, dataService, gameHistory: games }) };
}

/** Reads the week as a server up for an hour has: an hour ago, by the real clock, and now. */
async function warm({ provider }) {
  const at = Date.now();
  const spy = vi.spyOn(Date, 'now').mockReturnValue(at - H);
  try { await provider.week(READ); } finally { spy.mockRestore(); }
}
/** Every read of this file fails, as for one the server may not open. */
function failToRead(locked) {
  const real = fs.readFileSync;
  return vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (file === locked) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return real(file, ...rest);
  });
}

const times = (iso) => ({ started_at: new Date(Date.parse(iso) - 60_000).toISOString(), ended_at: iso, duration_s: 60 });
const flight = (id, rider, iso, score) => ({
  schema: 'skyline-glider-run/v1', run: { id, course_id: 'mountain-pass', status: 'completed', ...times(iso) },
  rider: { user_id: rider }, collectibles: [], result: { outcome: { kind: 'completed', score } },
});
const round = (id, rider, iso, score, status = 'completed') => ({
  schema: 'skyline-invaders-run/v1', run: { id, level_id: 'invaders-1-1', status, stars: status === 'completed' ? 1 : 0, score, ...times(iso) }, rider: { user_id: rider },
});

const contest = (activity) => ({ id: activity, kind: 'activity-contest', match: { activity }, reward: { gems: 1 }, tie: 'split', effective: { from: WEEK.from }, award: { category: activity } });
const variety = (count) => ({ id: 'explorer', kind: 'activity-variety', match: { activity: 'game-variety' }, count, reward: { pearls: 1 }, effective: { from: WEEK.from }, award: { category: 'explorer' } });

/** Each learner's lines by rule id, once the week and its grace are over. */
async function price(providers, rules) {
  const evidence = await new CompositeAchievementEvidence({ providers, logger: silent }).week(READ);
  const ruleset = validateRuleset({ revision: 1, rules, awardsFrom: WEEK.from });
  return Object.fromEntries(KIDS.map((learnerId) => [learnerId, Object.fromEntries(evaluateEarnings({
    ruleset, learnerId, contests: evidence.contests, contestClosed: true, graceOver: { school: true, rings: true }, today: '2026-11-09',
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, achievements: { ...evidence.learners[learnerId], unavailable: [...evidence.unavailable, ...(evidence.learners[learnerId].unavailable ?? [])] } },
    windows: { school: WEEK, rings: { from: new Date(FROM).toISOString(), to: new Date(FROM + 5.5 * 24 * H).toISOString() } },
  }).lines.map((l) => [l.ruleId, l]))]));
}

describe('game contests from records to gems', () => {
  it('Skyline: the week\'s best run takes the gem, equal bests share it, and different games make the pearl', async () => {
    const { services, provider } = await fitness();
    await services.skylineGliderRunService.save(flight('g1', 'kid-a', '2026-11-03T18:00:00.000Z', 11));
    await services.skylineGliderRunService.save(flight('g2', 'kid-a', '2026-11-04T18:00:00.000Z', 25));
    await services.skylineGliderRunService.save(flight('g3', 'kid-b', '2026-11-04T18:00:00.000Z', 24));
    await services.skylineInvadersRunService.save(round('i1', 'kid-a', '2026-11-04T18:00:00.000Z', 300));
    await services.skylineInvadersRunService.save(round('i2', 'kid-b', '2026-11-05T18:00:00.000Z', 300));
    await services.skylineInvadersRunService.save(round('i3', 'kid-b', '2026-11-05T19:00:00.000Z', 900, 'failed'));
    await services.cycleRaceService.save({ race: { id: '20261106100000', date: '2026-11-06T10:00:00Z', win_condition: 'distance', goal_m: 500 }, participants: { 'kid-a': { final_distance_m: 500, final_time_s: 90 } } });
    const lines = await price([provider], [contest('glider-score'), contest('invaders-score'), variety(3)]);
    expect(lines['kid-a']['glider-score']).toMatchObject({ status: 'earned', amount: { gems: 1 }, winners: ['kid-a'] });
    expect(lines['kid-b']['glider-score']).toMatchObject({ status: 'none' });
    for (const kid of KIDS) expect(lines[kid]['invaders-score']).toMatchObject({ status: 'earned', sharedGem: true, amount: { gems: 0 }, winners: KIDS });
    expect(lines['kid-a'].explorer).toMatchObject({ status: 'earned', amount: { pearls: 1 }, progress: { have: 3, need: 3 } });
    expect(lines['kid-b'].explorer).toMatchObject({ status: 'none', progress: { have: 2, need: 3 } });
  });

  it('piano: the highest level beaten takes the gem, chess level 0 included, and 2048 and Tetris go to the best finished score', async () => {
    const { games, provider } = piano();
    const over = (ended_at, more) => ({ completed: true, result: 'win', ended_at, played_on: ended_at.slice(0, 10), ...more });
    games.saveArchive('chess', 'kid-a', over('2026-11-03T18:00:00.000Z', { user_id: 'kid-a', ended_by: 'game_over', opponent: { level: 0 } }));
    games.saveArchive('chess', 'kid-b', over('2026-11-03T19:00:00.000Z', { user_id: 'kid-b', ended_by: 'game_over', result: 'loss', opponent: { level: 4 } }));
    // A finished checkers or Connect Four game is saved twice: the player's own file and the archive.
    for (const [game, kid, level] of [['checkers', 'kid-b', 3], ['checkers', 'kid-a', 2], ['connect-four', 'kid-b', 1]]) {
      const record = over('2026-11-04T18:00:00.000Z', { level });
      games.saveRecord(game, kid, record);
      games.saveArchive(game, kid, { ...record, user_id: kid });
    }
    games.saveRecord('tiles-2048', 'kid-a', over('2026-11-05T18:00:00.000Z', { result: 'loss', score: 3400 }));
    for (const [kid, score] of [['kid-a', 900], ['kid-b', 1500]]) games.saveRecord('tetris', kid, over('2026-11-05T18:00:00.000Z', { result: 'loss', score }));
    games.saveArchive('tiles-2048', 'kid-b', { user_id: 'kid-b', completed: false, ended_by: 'resigned', score: 9000, ended_at: '2026-11-05T18:00:00.000Z', played_on: '2026-11-05' });
    await warm({ provider });
    const lines = await price([provider], [...['chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score', 'tetris-score'].map(contest), variety(3)]);
    expect(lines['kid-a']['chess-level']).toMatchObject({ status: 'earned', winners: ['kid-a'], evidence: [{ value: 0, unit: 'level' }] });
    expect(lines['kid-b']['checkers-level']).toMatchObject({ status: 'earned', winners: ['kid-b'], evidence: [{ value: 3, unit: 'level' }] });
    expect(lines['kid-b']['connect-four-level']).toMatchObject({ status: 'earned', winners: ['kid-b'] });
    expect(lines['kid-a']['tiles-2048-score']).toMatchObject({ status: 'earned', winners: ['kid-a'], evidence: [{ value: 3400, unit: 'points' }] });
    expect(lines['kid-b']['tetris-score']).toMatchObject({ status: 'earned', winners: ['kid-b'], evidence: [{ value: 1500, unit: 'points' }] });
    expect(lines['kid-a'].explorer).toMatchObject({ status: 'earned' });
    expect(lines['kid-b'].explorer).toMatchObject({ status: 'earned' }); // chess (lost), checkers, Connect Four
  });

  it('games from Fitness and the piano count together toward the pearl', async () => {
    const f = await fitness();
    const p = piano();
    await f.services.skylineGliderRunService.save(flight('g1', 'kid-a', '2026-11-03T18:00:00.000Z', 11));
    await f.services.skylineInvadersRunService.save(round('i1', 'kid-a', '2026-11-04T18:00:00.000Z', 30, 'failed'));
    for (const game of ['checkers', 'tiles-2048']) p.games.saveRecord(game, 'kid-a', { completed: true, result: 'loss', score: 10, level: 1, ended_at: '2026-11-05T18:00:00.000Z' });
    const lines = await price([f.provider, p.provider], [variety(4)]);
    expect(lines['kid-a'].explorer).toMatchObject({ status: 'earned', amount: { pearls: 1 } });
    expect(lines['kid-a'].explorer.evidence.map((e) => e.game).sort()).toEqual(['checkers', 'skyline-glider', 'skyline-invaders', 'tiles-2048']);
    expect(lines['kid-b'].explorer).toMatchObject({ status: 'none' });
  });

  it('a torn run file holds its contest open instead of giving the gem to whoever is readable', async () => {
    const { services, provider } = await fitness();
    await services.skylineGliderRunService.save(flight('g1', 'kid-a', '2026-11-04T18:00:00.000Z', 11));
    fs.writeFileSync(path.join(root, 'household/fitness/log/skyline-glider/2026-11-04/g2.yml'), 'run: [unclosed');
    const lines = await price([provider], [contest('glider-score')]);
    expect(lines['kid-a']['glider-score']).toMatchObject({ status: 'pending', leader: true });
  });

  describe('a run that cannot be seen never decides a gem', () => {
    const logDir = (name) => path.join(root, 'household/fitness/log', name);
    const sprint = (id, rider, seconds) => ({
      race: { id, course_id: 'sprint', date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T10:00:00Z`, win_condition: 'distance', goal_m: 500 },
      participants: { [rider]: { final_distance_m: 500, final_time_s: seconds } },
    });
    const bounce = (id, rider, iso, streak) => ({
      schema: 'reflex-ball-run/v1', run: { id, started_at: iso, ended_at: iso, streak }, rider: { user_id: rider }, verification: { status: 'counted' },
    });
    // Two learners' runs, the better one on 4 November.
    const LOGS = [
      { activity: 'glider-score', dir: 'skyline-glider', store: 'skylineGliderRunService', save: async (s) => {
        await s.skylineGliderRunService.save(flight('g1', 'kid-a', '2026-11-03T18:00:00.000Z', 11)); await s.skylineGliderRunService.save(flight('g2', 'kid-b', '2026-11-04T18:00:00.000Z', 30));
      } },
      { activity: 'invaders-score', dir: 'skyline-invaders', store: 'skylineInvadersRunService', save: async (s) => {
        await s.skylineInvadersRunService.save(round('i1', 'kid-a', '2026-11-03T18:00:00.000Z', 11)); await s.skylineInvadersRunService.save(round('i2', 'kid-b', '2026-11-04T18:00:00.000Z', 30));
      } },
      { activity: 'race', dir: 'cycle-races', store: 'cycleRaceService', save: async (s) => {
        await s.cycleRaceService.save(sprint('20261103100000', 'kid-a', 90)); await s.cycleRaceService.save(sprint('20261104100000', 'kid-b', 50));
      } },
      { activity: 'reflex-streak', dir: 'reflex-ball', store: 'reflexBallRunService', save: async (s) => {
        await s.reflexBallRunService.datastore.create(bounce('r1', 'kid-a', '2026-11-03T18:00:00.000Z', 5)); await s.reflexBallRunService.datastore.create(bounce('r2', 'kid-b', '2026-11-04T18:00:00.000Z', 9));
      } },
    ];
    const statusOf = async (provider, activity) => {
      const lines = await price([provider], [contest(activity)]);
      return KIDS.map((kid) => lines[kid][activity].status);
    };

    it.each(LOGS)('$activity: a day folder, or the whole log, that is missing or empty again holds the contest', async ({ activity, dir, save }) => {
      const { services, provider } = await fitness();
      await save(services);
      expect(await statusOf(provider, activity)).toEqual(['none', 'earned']);
      const day = path.join(logDir(dir), '2026-11-04');
      const [file] = fs.readdirSync(day);
      for (const gone of [day, path.join(day, file), logDir(dir)]) {
        fs.renameSync(gone, `${gone}-x`);
        expect(await statusOf(provider, activity), gone).not.toContain('earned');
        fs.renameSync(`${gone}-x`, gone);
      }
      expect(await statusOf(provider, activity)).toEqual(['none', 'earned']);
    });

    it.each(LOGS)('$activity: a day folder missing only while the runs are listed holds the contest', async ({ activity, dir, save, store }) => {
      const { services, provider } = await fitness();
      await save(services);
      const day = path.join(logDir(dir), '2026-11-04');
      const data = services[store].datastore;
      expect(await statusOf(provider, activity)).toEqual(['none', 'earned']);
      // Whatever lists the runs sees the folder gone; anything asked before or after sees it back.
      for (const method of ['findAll', 'readAll', 'findByDate', 'readDate', 'listIndexEntries']) {
        const real = data[method]?.bind(data);
        if (!real) continue;
        data[method] = async (...args) => {
          if (!fs.existsSync(day)) return real(...args);
          fs.renameSync(day, `${day}-x`);
          try { return await real(...args); } finally { fs.renameSync(`${day}-x`, day); }
        };
      }
      expect(await statusOf(provider, activity)).not.toContain('earned');
    });

    it.each(LOGS)('$activity: a server started while the log or a day is missing waits an hour, on the Wednesday too, and then decides', async ({ activity, dir, save }) => {
      await save((await fitness()).services);
      for (const gone of [path.join(logDir(dir), '2026-11-04'), logDir(dir)]) {
        fs.renameSync(gone, `${gone}-x`);
        const statusAfter = async (afterMs, upMs) => statusOf((await fitness({ afterMs, upMs })).provider, activity);
        expect(await statusAfter(2 * H, 0), gone).not.toContain('earned');
        expect(await statusAfter(2 * H, H - 1), gone).not.toContain('earned');
        expect(await statusAfter(6 * H, 0), gone).not.toContain('earned');
        expect(await statusAfter(60 * H, 0), gone).not.toContain('earned');
        fs.renameSync(`${gone}-x`, gone);
        expect(await statusAfter(2 * H, H)).toEqual(['none', 'earned']);
        expect(await statusAfter(60 * H, H - 1)).not.toContain('earned');
        expect(await statusAfter(60 * H, H)).toEqual(['none', 'earned']);
        expect(await statusAfter(60 * 24 * H, H)).toEqual(['none', 'earned']); // a week put right long after
      }
    });

    it.each(LOGS)('$activity: asking for a week still to come does not forget the runs of this one', async ({ activity, dir, save }) => {
      const { services, provider } = await fitness();
      await save(services);
      expect(await statusOf(provider, activity)).toEqual(['none', 'earned']);
      const ahead = (ms) => ms + 40 * 7 * 24 * H;
      await provider.week({ ...READ, week: { from: '2027-08-09', to: '2027-08-15' }, schoolMs: { fromMs: ahead(READ.schoolMs.fromMs), toMs: ahead(READ.schoolMs.toMs) } });
      fs.renameSync(path.join(logDir(dir), '2026-11-04'), path.join(root, 'away'));
      expect(await statusOf(provider, activity)).not.toContain('earned');
    });

    it.each([LOGS[2], LOGS[3]])('$activity: one file nobody can open, and no index, holds the week for six hours and no longer', async ({ activity, dir, save }) => {
      const { services } = await fitness();
      await save(services);
      const day = path.join(logDir(dir), '2026-11-04');
      const locked = failToRead(path.join(day, fs.readdirSync(day)[0]));
      const index = path.join(logDir(dir), '_index');
      await services.skylineGliderRunService.save(flight('g9', 'kid-a', '2026-11-05T18:00:00.000Z', 5));
      const rules = [contest(activity), variety(2)];
      try {
        for (const [afterMs, contestStatus, varietyStatus] of [[H, 'pending', 'indeterminate'], [100 * H, 'earned', 'earned']]) {
          if (fs.existsSync(index)) fs.renameSync(index, path.join(root, `index-${afterMs}`));
          const { provider } = await fitness({ afterMs });
          const lines = await price([provider], rules);
          expect(lines['kid-a'][activity].status, `${afterMs}`).toBe(contestStatus);
          expect(lines['kid-a'].explorer.status, `${afterMs}`).toBe(varietyStatus);
          expect((await provider.week(READ)).unavailable).toEqual(afterMs === H ? (activity === 'race' ? ['race-pb', 'game-variety'] : ['game-variety']) : activity === 'race' ? ['race-pb'] : []);
        }
      } finally { locked.mockRestore(); }
    });

    it('one old Skyline run nobody can read does not close the contest for ever', async () => {
      for (const [log, activity, name] of [[LOGS[0], 'glider-score', 'skylineGliderRunService'], [LOGS[1], 'invaders-score', 'skylineInvadersRunService']]) {
        const { services, provider } = await fitness({ afterMs: 100 * H });
        await log.save(services);
        const old = log.dir === 'skyline-glider' ? flight('old', 'kid-a', '2026-01-04T18:00:00.000Z', 1) : round('old', 'kid-a', '2026-01-04T18:00:00.000Z', 1);
        const { file } = await services[name].save(old);
        const locked = failToRead(file);
        try { expect(await statusOf(provider, activity)).toEqual(['none', 'earned']); } finally { locked.mockRestore(); }
      }
    });
  });

  describe('a piano game file that is damaged may be a game the pearl counts', () => {
    const STAMP = Date.parse('2026-11-04T18:00:00Z');
    const TORN = 'completed: tr';
    const put = (rel, text) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
    const explorers = async (afterMs) => {
      const spy = vi.spyOn(Date, 'now').mockReturnValue(FROM + 7 * 24 * H + afterMs);
      try {
        const lines = await price([piano().provider], [variety(2)]);
        return KIDS.map((kid) => lines[kid].explorer.status);
      } finally { spy.mockRestore(); }
    };

    it.each([
      ['a player\'s own file', `users/kid-a/apps/checkers/games/${STAMP}.yml`, ['indeterminate', 'none']],
      ['an archived file, by the player in its name', `household/gaming/log/chess/2026-11-04/kid-a-${STAMP}.yml`, ['indeterminate', 'none']],
      ['an archived file of a guest', `household/gaming/log/chess/2026-11-04/guest-${STAMP}.yml`, ['none', 'none']],
      ['an archived file whose name says nobody', 'household/gaming/log/chess/2026-11-04/by-hand.yml', ['indeterminate', 'indeterminate']],
      ['a file of another week', `users/kid-a/apps/checkers/games/${STAMP - 14 * 24 * H}.yml`, ['none', 'none']],
    ])('%s holds its player alone, for six hours after the week', async (_name, rel, held) => {
      put(rel, TORN);
      expect(await explorers(H)).toEqual(held);
      expect(await explorers(6 * H - 1)).toEqual(held);
      expect(await explorers(6 * H)).toEqual(['none', 'none']);
    });

    it.each([
      ['a player\'s own', `users/kid-a/apps/checkers/games/${STAMP}.yml`],
      ['an archived', `household/gaming/log/checkers/2026-11-04/kid-a-${STAMP}.yml`],
    ])('%s file that was there and has gone holds its player alone', async (_name, rel) => {
      put(rel, 'completed: true\nresult: loss\nuser_id: kid-a\nended_at: "2026-11-04T18:00:00.000Z"\ncreated_at: "2026-11-04T18:00:01.000Z"\n');
      const now = vi.spyOn(Date, 'now').mockReturnValue(FROM + 7 * 24 * H + H);
      try {
        const { provider } = piano();
        const statuses = async () => { const lines = await price([provider], [variety(2)]); return KIDS.map((kid) => lines[kid].explorer.status); };
        expect(await statuses()).toEqual(['none', 'none']);
        fs.renameSync(path.join(root, rel), path.join(root, 'gone.yml'));
        expect(await statuses()).toEqual(['indeterminate', 'none']);
        now.mockReturnValue(FROM + 7 * 24 * H + 6 * H);
        expect(await statuses()).toEqual(['none', 'none']);
      } finally { now.mockRestore(); }
    });

    it('the other player is paid meanwhile, and a mended file counts at once', async () => {
      const game = `completed: true\nresult: loss\nlevel: 2\nended_at: "2026-11-04T18:00:00.000Z"\ncreated_at: "2026-11-04T18:00:01.000Z"\n`;
      for (const own of ['kid-a/apps/connect-four', 'kid-b/apps/connect-four', 'kid-b/apps/checkers']) put(`users/${own}/games/${STAMP}.yml`, game);
      put(`users/kid-a/apps/checkers/games/${STAMP}.yml`, TORN);
      expect(await explorers(H)).toEqual(['indeterminate', 'earned']);
      put(`users/kid-a/apps/checkers/games/${STAMP}.yml`, game);
      expect(await explorers(H)).toEqual(['earned', 'earned']);
    });
  });

  describe('a piano game decides the level gem only when it is ranked and in sight', () => {
    const beat = (level, more = {}) => ({ completed: true, result: 'win', level, ended_at: '2026-11-04T18:00:00.000Z', played_on: '2026-11-04', ...more });
    const statuses = async (provider, activity) => {
      const lines = await price([provider], [contest(activity)]);
      return KIDS.map((kid) => lines[kid][activity].status);
    };

    it.each(['checkers', 'connect-four'])('%s: an offline win at level 5 loses to a ranked win at level 4, in both places it is saved', async (game) => {
      const { games, provider } = piano();
      for (const [kid, record] of [['kid-a', beat(5, { ranked: false })], ['kid-b', beat(4, { ranked: true })]]) {
        games.saveRecord(game, kid, record);
        games.saveArchive(game, kid, { ...record, user_id: kid });
      }
      await warm({ provider });
      expect(await statuses(provider, `${game}-level`)).toEqual(['none', 'earned']);
    });

    it('a server started while a player\'s folder is missing waits an hour, in every game, on the Wednesday too', async () => {
      const games = { 'chess-level': 'chess', 'checkers-level': 'checkers', 'connect-four-level': 'connect-four', 'tiles-2048-score': 'tiles-2048', 'tetris-score': 'tetris' };
      let at = FROM + 7 * 24 * H + 2 * H;
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => at);
      try {
        for (const [activity, game, after] of Object.entries(games).flatMap(([a, g]) => [[a, g, 2 * H], [a, g, 60 * H]])) {
          at = FROM + 7 * 24 * H + after;
          for (const kid of KIDS) {
            fs.mkdirSync(path.join(root, `users/${kid}/apps/${game}/games`), { recursive: true });
            saveYaml(path.join(root, `users/${kid}/apps/${game}/games/${Date.parse('2026-11-04T18:00:00Z')}`), beat(kid === 'kid-a' ? 5 : 4, { score: kid === 'kid-a' ? 50 : 40, opponent: { level: kid === 'kid-a' ? 5 : 4 }, ended_by: 'game_over', created_at: '2026-11-04T18:00:00.000Z' }));
          }
          const dir = path.join(root, `users/kid-a/apps/${game}/games`);
          fs.renameSync(dir, `${dir}-x`);
          const { provider } = piano({ now: () => at });
          expect(await statuses(provider, activity), activity).not.toContain('earned');
          at += H - 1;
          expect(await statuses(provider, activity), activity).not.toContain('earned');
          fs.renameSync(`${dir}-x`, dir);
          at += 1;
          expect(await statuses(provider, activity), activity).toEqual(['earned', 'none']);
        }
      } finally { spy.mockRestore(); }
    });

    it('a player\'s folder that goes missing holds the contest, also when it is away only while the games are listed', async () => {
      const { games, provider } = piano();
      games.saveRecord('checkers', 'kid-a', beat(5));
      games.saveRecord('checkers', 'kid-b', beat(4));
      // The provider's own clock is the real one here: hold the week open.
      const now = vi.spyOn(Date, 'now').mockReturnValue(FROM + 7 * 24 * H);
      try {
        const dir = path.join(root, 'users/kid-a/apps/checkers/games');
        for (const kid of KIDS) { // as if saved in the week, like the record says
          const own = path.join(root, `users/${kid}/apps/checkers/games`);
          fs.renameSync(path.join(own, fs.readdirSync(own)[0]), path.join(own, `${Date.parse('2026-11-04T18:00:00Z')}.yml`));
        }
        await provider.week(READ);
        now.mockReturnValue(FROM + 7 * 24 * H + H);
        expect(await statuses(provider, 'checkers-level')).toEqual(['earned', 'none']);
        fs.renameSync(dir, `${dir}-x`);
        expect(await statuses(provider, 'checkers-level')).not.toContain('earned');
        fs.renameSync(`${dir}-x`, dir);
        const read = games.readGames.bind(games);
        games.readGames = async (...args) => {
          fs.renameSync(dir, `${dir}-x`);
          try { return await read(...args); } finally { fs.renameSync(`${dir}-x`, dir); }
        };
        expect(await statuses(provider, 'checkers-level')).not.toContain('earned');
        games.readGames = read;
        expect(await statuses(provider, 'checkers-level')).toEqual(['earned', 'none']);
      } finally { now.mockRestore(); }
    });
  });
});
