// @vitest-environment node
// The weekly game contests and the games-played pearl, end to end: records on
// disk through each module's real store and provider, merged, then priced.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

function fitness() {
  const configService = { getHouseholdPath: (rel) => path.join(root, 'household', rel) };
  const services = createFitnessServices({ configService, mediaRoot: root, defaultHouseholdId: 'home', loadFitnessConfig: () => ({}), logger: silent });
  const provider = createFitnessAchievementProvider({
    races: services.cycleRaceService, gliderRuns: services.skylineGliderRunService, gliderActs: { list: () => [] },
    invadersRuns: services.skylineInvadersRunService, reflexBallRuns: services.reflexBallRunService,
    fitnessRings: { standings: async ({ learnerIds }) => learnerIds.map((learnerId) => ({ learnerId, rings: 0 })) },
    sessions: { listSessionsInRange: async () => [] }, now: () => FROM + 7 * 24 * H + H, logger: silent,
  });
  return { services, provider };
}

function piano() {
  const facet = (at) => ({
    resolveDir: at, read: () => null,
    write: (rel, data, id) => { const file = at(rel, id).replace(/\.yml$/, ''); fs.mkdirSync(path.dirname(file), { recursive: true }); saveYaml(file, data); return true; },
  });
  const dataService = { user: facet((rel, id) => path.join(root, 'users', id, rel)), household: facet((rel) => path.join(root, 'household', rel)) };
  const configService = { getDataDir: () => root, getHouseholdAppConfig: () => ({}) };
  const games = new DataServicePianoGameRepository({ dataService, configService });
  return { games, provider: createPianoAchievementEvidence({ configService, dataService, gameHistory: games }) };
}

const times = (iso) => ({ started_at: new Date(Date.parse(iso) - 60_000).toISOString(), ended_at: iso, duration_s: 60 });
const flight = (id, rider, iso, score) => ({
  schema: 'skyline-glider-run/v1', run: { id, course_id: 'mountain-pass', status: 'completed', ...times(iso) },
  rider: { user_id: rider }, collectibles: [], result: { outcome: { kind: 'completed', score } },
});
const round = (id, rider, iso, score, status = 'completed') => ({
  schema: 'skyline-invaders-run/v1', run: { id, level_id: 'invaders-1-1', status, stars: status === 'completed' ? 1 : 0, score, ...times(iso) }, rider: { user_id: rider },
});

const contest = (activity) => ({ id: activity, kind: 'activity-contest', match: { activity }, reward: { gems: 1 }, tie: 'split', effective: { from: WEEK.from }, gem: { category: activity } });
const variety = (count) => ({ id: 'explorer', kind: 'activity-variety', match: { activity: 'game-variety' }, count, reward: { pearls: 1 }, effective: { from: WEEK.from }, gem: { category: 'explorer' } });

/** Each learner's lines by rule id, once the week and its grace are over. */
async function price(providers, rules) {
  const evidence = await new CompositeAchievementEvidence({ providers, logger: silent }).week({
    learnerIds: KIDS, week: WEEK, schoolMs: { fromMs: FROM, toMs: FROM + 7 * 24 * H }, ringMs: { fromMs: FROM, toMs: FROM + 5.5 * 24 * H },
    contestClosed: true, today: '2026-11-09', studyDay,
  });
  const ruleset = validateRuleset({ revision: 1, rules, awardsFrom: WEEK.from });
  return Object.fromEntries(KIDS.map((learnerId) => [learnerId, Object.fromEntries(evaluateEarnings({
    ruleset, learnerId, contests: evidence.contests, contestClosed: true, graceOver: { school: true, rings: true }, today: '2026-11-09',
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, achievements: { ...evidence.learners[learnerId], unavailable: evidence.unavailable } },
    windows: { school: WEEK, rings: { from: new Date(FROM).toISOString(), to: new Date(FROM + 5.5 * 24 * H).toISOString() } },
  }).lines.map((l) => [l.ruleId, l]))]));
}

describe('game contests from records to gems', () => {
  it('Skyline: the week\'s best run takes the gem, equal bests share it, and different games make the pearl', async () => {
    const { services, provider } = fitness();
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
    for (const kid of KIDS) expect(lines[kid]['invaders-score']).toMatchObject({ status: 'earned', amount: { gems: 0.5 }, winners: KIDS });
    expect(lines['kid-a'].explorer).toMatchObject({ status: 'earned', amount: { pearls: 1 }, progress: { have: 3, need: 3 } });
    expect(lines['kid-b'].explorer).toMatchObject({ status: 'none', progress: { have: 2, need: 3 } });
  });

  it('piano: the highest level beaten takes the gem, chess level 0 included, and 2048 goes to the best finished score', async () => {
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
    games.saveArchive('tiles-2048', 'kid-b', { user_id: 'kid-b', completed: false, ended_by: 'resigned', score: 9000, ended_at: '2026-11-05T18:00:00.000Z', played_on: '2026-11-05' });
    const lines = await price([provider], [...['chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score'].map(contest), variety(3)]);
    expect(lines['kid-a']['chess-level']).toMatchObject({ status: 'earned', winners: ['kid-a'], evidence: [{ value: 0, unit: 'level' }] });
    expect(lines['kid-b']['checkers-level']).toMatchObject({ status: 'earned', winners: ['kid-b'], evidence: [{ value: 3, unit: 'level' }] });
    expect(lines['kid-b']['connect-four-level']).toMatchObject({ status: 'earned', winners: ['kid-b'] });
    expect(lines['kid-a']['tiles-2048-score']).toMatchObject({ status: 'earned', winners: ['kid-a'], evidence: [{ value: 3400, unit: 'points' }] });
    expect(lines['kid-a'].explorer).toMatchObject({ status: 'earned', progress: { have: 3, need: 3 } });
    expect(lines['kid-b'].explorer).toMatchObject({ status: 'earned' }); // chess (lost), checkers, Connect Four
  });

  it('games from Fitness and the piano count together toward the pearl', async () => {
    const f = fitness();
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
    const { services, provider } = fitness();
    await services.skylineGliderRunService.save(flight('g1', 'kid-a', '2026-11-04T18:00:00.000Z', 11));
    fs.writeFileSync(path.join(root, 'household/fitness/log/skyline-glider/2026-11-04/g2.yml'), 'run: [unclosed');
    const lines = await price([provider], [contest('glider-score')]);
    expect(lines['kid-a']['glider-score']).toMatchObject({ status: 'pending', leader: true });
  });
});
