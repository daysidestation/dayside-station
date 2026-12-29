// @vitest-environment node
import { it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createEconomyApi } from '../composition/economyApi.mjs';
import { BASE_CONFIG } from '../testing/marketTestkit.mjs';
import { RewardsBoardService } from './RewardsBoardService.mjs';
import { EarningsPreviewService } from './EarningsPreviewService.mjs';
import { PayoutService } from './PayoutService.mjs';
import { WeekCloseService } from './WeekCloseService.mjs';
import { weeklyPreview } from './admin/WeeklyPreview.mjs';
import { resolveRewardScope } from '../api/rewardScope.mjs';

const week = '2026-12-28';
const learnerId = 'ari';
const workout = { sessionId: 'ride', startMs: Date.parse('2026-12-29T14:00Z'), rings: 820, final: true };
const policy = {
  ledger: 'journal', mode: 'live',
  market: { ...BASE_CONFIG, currencies: { ...BASE_CONFIG.currencies, gems: { precision: 0 }, pearls: { precision: 6 } },
    price_sources: { ...BASE_CONFIG.price_sources, 'silver-to-gold': { kind: 'fixed', value: 0.1 } } },
  week_terms: { approved_rates: [{ from: week, silverToGold: 0.1 }] },
  week_close: { convert: [{ from: 'silver', to: 'gold', rate: 0.1 }] },
};
const logger = { info() {}, warn() {}, debug() {}, error() {} };

function start(dir, clock) {
  const listUsers = () => [learnerId, 'bea'];
  const configService = {
    getDefaultHouseholdId: () => 'home', getHouseholdAppConfig: () => policy, getHouseholdUsers: listUsers,
    getUserProfile: id => listUsers().includes(id) ? { id } : null,
    getUserDir: id => join(dir, id), getHouseholdPath: rel => join(dir, rel),
  };
  const { economyService: economy, earnRulesService: rules, configProjection: config, weekTerms, market,
    contestResults } = createEconomyApi({ configService, timezone: 'UTC', clock, logger });
  const preview = new EarningsPreviewService({
    rules, weekTerms, clock, timezone: 'UTC', logger, contestResults,
    learners: async () => [{ id: learnerId, name: 'Ari' }, { id: 'bea', name: 'Bea' }],
    schoolEvidence: { schoolWeek: async () => ({}) },
    ringEvidence: { standings: async ({ fromMs, toMs }) => {
      const sessions = workout.startMs >= fromMs && workout.startMs < toMs ? [workout] : [];
      return [{ learnerId, rings: sessions.length ? workout.rings : 0, sessions },
        { learnerId: 'bea', rings: sessions.length ? 120 : 0,
          sessions: sessions.map(session => ({ ...session, sessionId: 'walk', rings: 120 })) }];
    } },
    achievementEvidence: { week: async ({ week: window }) => ({
      learners: { ari: { milestones: { 'rings-lifetime': window.from === week
        ? [{ key: workout.sessionId, day: '2026-12-29', label: '800 rings' }] : [] } } },
    }) },
  });
  const payout = new PayoutService({ economy, config, preview, logger, contestResults });
  const close = new WeekCloseService({ economy, config, payout, logger, listUsers, weekTerms,
    settleAwards: () => market.jobs.settleAwards() });
  const admin = weeklyPreview({ terms: () => weekTerms, earnings: () => preview, economy: () => economy, listUsers });
  const board = new RewardsBoardService({ preview, economy, config, rules, weekTerms, logger, now: () => clock().getTime() });
  return { board, admin, close, payout, rules, weekTerms, ledger: market.ledger, contestResults, economy };
}

const request = { method: 'GET', householdId: 'home', rewardSubjects: () => [learnerId], query: { learnerId } };
function display(area) {
  return resolveRewardScope({ ...request, screen: { id: 'panel', shared: true, householdId: 'home' },
    screenAccess: { operations: [{ area, kind: 'view', operation: 'GET /api/v1/earnings/rewards' }] },
  }, { displayLearners: [learnerId] });
}
const actor = { kind: 'account', id: 'owner' };
const scope = resolveRewardScope({ ...request, authIdentity: { actor, session: 's', householdId: 'home' },
  accessData: { actor, householdId: 'home', resource: { type: 'router' }, projectionId: 'earnings.roster.rewards.read.response' } });

it('Reconcile every authorized surface', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-replay-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  let now = '2026-12-27T12:00Z';
  const clock = () => new Date(now);
  const first = start(dir, clock);
  expect(first.weekTerms.previewMigration()).toMatchObject({ silverToGold: 0.1, conflict: false });
  expect(readdirSync(dir)).toEqual([]);
  await first.rules.replace({ actorId: 'owner', doc: {
    awardsFrom: week, weeklyGoldFrom: week, gemLimits: [{ from: week, maxPerUser: null }],
    rules: [
      { id: 'rings', kind: 'ring-threshold', rate: { rings: 10, silver: 1 } },
      { id: 'move', kind: 'ring-days', min: 100, days: 1, reward: { pearls: 1 }, effective: { from: week }, award: { category: 'move' } },
      { id: 'most', kind: 'ring-contest', tie: { gems: 'split' }, reward: { gems: 1 }, effective: { from: week }, award: { category: 'most' } },
      { id: 'milestone', kind: 'milestone', match: { activity: 'rings-lifetime' }, reward: 0, effective: { from: week } },
    ],
  } });
  now = '2027-01-03T22:00Z';
  expect(() => resolveRewardScope(request)).toThrow('Reward access denied');
  await first.payout.settleAll({ week });
  const views = await Promise.all(['school', 'fitness', 'piano', 'emulator'].map(area =>
    first.board.view({ learnerId, scope: display(area) })));
  for (const view of views) {
    expect(view).not.toHaveProperty('rewards');
    expect(view.wallet).toEqual({ available: 82 });
    expect(view.achievements).toBeNull();
  }
  const personal = await first.board.view({ learnerId, scope });
  const availableByHost = [...views, personal].map(view => view.wallet.available);
  expect(new Set(availableByHost).size).toBe(1);
  expect(personal.goals).toMatchObject([{ awardedAmount: 1 }]);
  expect(personal.contests).toMatchObject([{ stone: 'Diamond', holderIds: [learnerId] }]);
  expect(personal.achievements.trophies).toMatchObject([{ label: '800 rings' }]);
  expect(personal.settlement).toMatchObject({ projected: 15.2, posted: 0 });
  const before = structuredClone(first.ledger.transactions());
  const { postings } = await first.admin.settlement({ week });
  expect(first.ledger.transactions()).toEqual(before);
  expect(postings.map(row => row.creditMicros).sort((a,b) => a-b)).toEqual([1000000, 1000000, 1200000, 6000000, 8200000]);

  now = '2027-01-03T23:30Z';
  await first.close.close({ weekId: week });
  const journal = structuredClone(first.ledger.transactions());
  const credits = journal.flatMap(t => t.lines
    .filter(line => line.account.endsWith(':wallet:gold'))
    .map(line => {
      const beneficiary = line.account.split(':')[1];
      const week = t.links?.week ?? t.meta.legacy.meta.weekId;
      const origin = journal.find(row => row.id === t.links?.source)?.meta.legacy;
      const source = t.links?.award === 'Pearl' ? [week, beneficiary, origin.ruleId].join(':')
        : origin?.meta.kind ?? t.meta.legacy.meta.from;
      return { week, source, beneficiary, creditMicros: Math.round(line.delta * 1e6) };
    }));
  expect(credits).toHaveLength(postings.length);
  for (const { week, source, beneficiary, creditMicros } of postings) {
    expect(credits).toContainEqual({ week, source, beneficiary, creditMicros });
  }
  expect(first.ledger.integrity()).toEqual([]);
  now = '2027-01-04T12:00Z';
  const restarted = start(dir, clock);
  await restarted.close.close({ weekId: week });
  expect(restarted.ledger.transactions()).toEqual(journal);
  expect(await restarted.contestResults.week(week)).toMatchObject({ most: { winners: [learnerId] } });
  const previous = await restarted.board.view({ learnerId, scope, week });
  expect(previous.settlement).toEqual({ projected: 15.2, posted: 15.2, provisional: false });
  expect(previous.achievements.trophies).toEqual(personal.achievements.trophies);
  const nextWeek = (await restarted.board.view({ learnerId, scope })).wallet;
  expect(nextWeek.available).toBe(0);
  expect(nextWeek.gold).toBe(15.2);
});

it('keeps hosts off retired reward imports', () => {
  const legacyImports = [];
  const retired = /(?:economy\/RewardsBoard\/|\/(?:rewardModel|useRewardCeremony|useWorkoutCoinCeremony)\.)/;
  function inspect(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) inspect(file);
      if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(file) && retired.test(readFileSync(file, 'utf8'))) legacyImports.push(file);
    }
  }
  inspect('frontend/src/lib/economy');
  inspect('tests/_fixtures/school');
  for (const owner of ['learning/school', 'learning/piano', 'wellness/fitness', 'money/economy', 'games/emulator']) {
    inspect(join('__app_modules', owner, 'browser'));
  }
  expect(legacyImports).toEqual([]);
});
