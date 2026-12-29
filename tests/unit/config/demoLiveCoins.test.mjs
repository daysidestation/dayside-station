// @vitest-environment node
/**
 * The demo household's coins are live: the running app pays for new work. The
 * generator has already paid for everything it made up, so nothing is paid at
 * boot, in the hours after it, or when somebody settles an old week.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TODAY, ZONE, at, openHousehold, quiet, runGenerator, seedHouseholdAt } from '../../_lib/demoStories.mjs';
import { readContent } from '../../../tools/config/demo/content.mjs';
import { createInstalledWeeklyMeasures } from '../../../__backend/src/5_composition/modules/weeklyMeasures.mjs';
import { YamlBookRepository } from '../../../__capabilities/book-catalog/server/adapters/persistence/YamlBookRepository.mjs';
import { YamlAcademicPeriodStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlAcademicPeriodStore.mjs';
import { YamlSchoolDatastore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlSchoolDatastore.mjs';
import { SchoolService } from '../../../__app_modules/learning/school/server/application/SchoolService.mjs';
import { createSchoolLearnerDirectory } from '../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { createSchoolLifecycle } from '../../../__app_modules/learning/school/server/composition/schoolLifecycle.mjs';
import { isInWindow, studyDayFor } from '../../../__app_modules/learning/school/server/study-calendar.mjs';
import { createEconomyEarningsRuntime, startEconomyPayouts } from '../../../__app_modules/money/economy/server/composition/earnings.mjs';
import { createEconomyApi } from '../../../__app_modules/money/economy/server/composition/economyApi.mjs';
import { createFitnessAchievementProvider } from '../../../__app_modules/wellness/fitness/server/application/measures/fitnessAchievementProvider.mjs';
import { createFitnessServices } from '../../../__app_modules/wellness/fitness/server/composition/runtime.mjs';
import { PEOPLE } from '../../../tools/config/demo/household/people.mjs';

const CHILDREN = [PEOPLE.giver, PEOPLE.saver, PEOPLE.littlest];
const HOUR = 3_600_000;
const homes = [];
afterEach(() => { vi.useRealTimers(); for (const home of homes.splice(0)) home.dispose(); });

/** School, Fitness and the coins of one household as the server wires them, with its hourly payout under `hour()`. */
async function boot(home) {
  const { configService, householdId, userService } = await openHousehold(home);
  const eventBus = { subscribe: () => () => {}, broadcast() {}, publish() {} };
  const fitnessConfig = () => configService.getHouseholdAppConfig(householdId, 'fitness');
  const fitness = createFitnessServices({ configService, mediaRoot: home.mediaDir, defaultHouseholdId: householdId, haGateway: null, loadFitnessConfig: fitnessConfig, logger: quiet });
  const learnerDirectory = createSchoolLearnerDirectory({ userService, configService, householdId, logger: quiet });
  const measures = await createInstalledWeeklyMeasures({
    configService, householdId, fitnessServices: fitness, schoolLearnerDirectory: learnerDirectory, rootLogger: quiet, studyDayFor, isInWindow,
  });
  const attemptDatastore = new YamlSchoolDatastore({ configService });
  const schoolService = new SchoolService({ datastore: attemptDatastore, userService, logger: quiet, now: () => Date.now() });
  await schoolService.warmBanks({ force: true });
  const schoolLifecycle = await createSchoolLifecycle({
    configService, householdId, schoolService, attemptDatastore, userService, learnerDirectory, eventBus,
    academicPeriods: new YamlAcademicPeriodStore({ configService, logger: quiet }),
    bookGrants: { issue: () => 'test' }, resolveBook: { execute: async () => null }, bookRepository: new YamlBookRepository({ configService, logger: quiet }),
    clock: () => new Date(), logger: quiet,
  });
  expect(schoolLifecycle.wired, schoolLifecycle.reason).toBe(true);
  const games = createFitnessAchievementProvider({
    races: fitness.cycleRaceService, cycleGameConfig: () => fitnessConfig()?.cycle_game ?? null, gliderRuns: fitness.skylineGliderRunService,
    gliderActs: fitness.skylineGliderCourseCatalog, invadersRuns: fitness.skylineInvadersRunService, reflexBallRuns: fitness.reflexBallRunService,
    fitnessRings: measures.fitnessRings, sessions: fitness.sessionService, householdId, logger: quiet,
  });
  const economyApi = createEconomyApi({ configService, timezone: ZONE, processTimezone: null, logger: quiet });
  const { payoutService } = await createEconomyEarningsRuntime({
    schoolLifecycle, economyApi, eventBus, schoolLearnerDirectory: learnerDirectory, rootLogger: quiet, achievementProviders: [games],
    fitnessRings: measures.fitnessRings, measuresTimezone: measures.measuresTimezone,
  });
  const failures = [];
  const log = (event, data) => failures.push([event, data]);
  let hourly;
  startEconomyPayouts({ payoutService, config: economyApi.configProjection, scheduler: { registerTask: (_key, _cron, run) => { hourly = run; } }, logger: { ...quiet, warn: log, error: log } });
  const { ledger } = economyApi.market;
  return {
    ledger, failures, market: economyApi.market,
    /** One hourly payout. School judges past days in the background, so this waits for that and pays again. */
    async hour() {
      await hourly();
      for (const child of CHILDREN) await schoolLifecycle.termVerdicts.rebuild(child);
      await hourly();
    },
    settleWeek: async (week) => { for (const learnerId of CHILDREN) await payoutService.settle({ learnerId, week, fresh: true }); },
    refs: () => ledger.transactions().filter((txn) => txn.meta?.legacy?.ruleId).map((txn) => `${txn.meta.legacy.ref} ${txn.meta.legacy.currency ?? 'silver'}`),
    amounts: () => ledger.transactions().map(({ id, lines }) => [id, lines]),
  };
}

const seedAt = (time, day) => {
  const now = at(time, day);
  vi.useFakeTimers({ now, toFake: ['Date'] });
  const home = seedHouseholdAt(now);
  homes.push(home);
  return { home, now };
};

it('is switched on, with rules that ask only School and Fitness', () => {
  const { settings, earning_rules: rules, market } = readContent('household/store');
  expect(settings.mode).toBe('live');
  // Another activity needs its evidence in household/earned.mjs too, or its history would be paid at boot.
  expect(rules.filter((rule) => rule.match?.activity).map((rule) => rule.match.activity)).toEqual(['glider-score', 'invaders-score']);
  for (const currency of rules.flatMap((rule) => Object.keys(rule.reward ?? {}))) expect(market.currencies).toHaveProperty(currency);
});

describe('a household that was just made', () => {
  it.each([
    ['a Tuesday afternoon', '17:00', TODAY],
    ['just before midnight on a Sunday', '23:50', '2026-12-27'],
    ['just after that midnight', '00:10', '2026-12-28'],
    ['a Monday morning', '09:00', '2026-12-28'],
    ['a Saturday', '12:30', '2026-12-26'], // the week's ring contest closes at noon and is decided ten minutes later, by whoever runs then
  ])('is paid nothing more when the server starts on %s', async (_name, time, day) => {
    const { home, now } = seedAt(time, day);
    const app = await boot(home);
    const made = app.amounts();
    expect(app.refs().length).toBeGreaterThan(100);
    // Boot, the hour in which game contests become decided, and the rest of the study day's settles.
    for (const later of [0, 0.02, 1.1, 2.2, 3.3]) {
      vi.setSystemTime(Number(now) + later * HOUR);
      await app.hour();
      expect(app.amounts(), `${later} hours later`).toEqual(made);
    }
    // Somebody corrects something old: its whole week is settled again.
    for (const back of [7, 14, 21, 28]) await app.settleWeek(studyDayFor(Number(now) - back * 24 * HOUR, ZONE));
    expect(app.amounts()).toEqual(made);
    expect(app.failures).toEqual([]);
    expect(app.ledger.integrity()).toEqual([]);
  }, 120_000);
});

/** Everything that moved coins in or out of one person's purse, by kind of entry. */
const movesOf = (ledger, person) => Map.groupBy(ledger.transactions().filter((txn) => txn.lines.some((line) => line.account.startsWith(`acct:${person}:wallet:`))), (txn) => txn.type);

describe('what the children did with their coins', () => {
  it.each([
    ['a Monday', '2026-12-28'], ['a Tuesday', TODAY], ['a Wednesday', '2026-12-23'], ['a Thursday', '2026-12-24'],
    ['a Friday', '2027-01-15'], ['a Saturday', '2026-12-26'], ['a Sunday', '2027-01-03'],
  ])('is there to see on %s, and adds up', async (_name, day) => {
    const { home } = seedAt('12:00', day);
    const { ledger, market } = await boot(home);
    for (const child of CHILDREN) {
      const moves = movesOf(ledger, child);
      const bought = new Set((moves.get('purchase') ?? []).map((txn) => txn.links.offer));
      expect([...bought], child).toContain('game-time-20');
      expect([...bought].some((offer) => offer !== 'game-time-20'), `${child} bought a treat`).toBe(true);
      expect(moves.has('refund'), `${child} had every treat, and got nothing back`).toBe(false);
      expect(moves.get('transfer')?.some((txn) => txn.links.from === child), `${child} gave something`).toBe(true);

      const bank = await market.bank.forPerson(child);
      expect(bank.deposits.length, `${child} has a jar`).toBeGreaterThan(0);
      for (const jar of bank.deposits) expect(jar.balance).toBeCloseTo(jar.principal + jar.interestPaid, 6);
      for (const amount of Object.values(bank.exact)) expect(amount).toBeGreaterThanOrEqual(0);
      // The bank's page lists the last thirty entries: spending is among them, whatever day it is.
      const spent = bank.history.slice(0, 30).filter((row) => ['purchase', 'transfer', 'trade', 'deposit-open'].includes(row.type) && Object.values(row.amounts).some((delta) => delta < 0));
      expect(spent.length, `${child} spent lately`).toBeGreaterThan(1);
    }
    const slips = Object.values(market.money.instruments()).filter(({ kind }) => kind === 'voucher');
    expect(slips.length).toBeGreaterThan(4);
    expect(new Set(slips.map(({ state }) => state))).toEqual(new Set(['redeemed']));
    const owned = CHILDREN.flatMap((child) => market.savings.positionsFor(child));
    expect(new Set(owned.map((position) => position.owner)).size).toBeGreaterThan(1);
    for (const position of owned) {
      expect(position.stale).toBe(false);
      expect(ledger.balance(`position:${position.id}:gold`)).toBeCloseTo(position.costBasis, 6);
    }
    expect(ledger.integrity()).toEqual([]);
  }, 120_000);

  it('grows in the jars once a week, whoever pays it', async () => {
    const { home, now } = seedAt('12:00', '2026-12-23');
    for (const days of [0, 3, 5, 9, 12]) {
      const later = new Date(Number(now) + days * 24 * HOUR);
      vi.setSystemTime(later);
      const app = await boot(home);
      await app.market.jobs.sweep(); // the app's own round
      runGenerator({ dataDir: home.dataDir }, later, ['--server-running']);
      const again = await boot(home);
      await again.market.jobs.sweep();
      for (const jar of Object.values(again.market.savings.accounts()).filter(({ kind }) => kind === 'deposit')) {
        const paid = again.ledger.transactions().filter((txn) => txn.type === 'interest' && txn.links.deposit === jar.id).map((txn) => txn.links.period);
        const weeks = Math.min(4, Math.floor((Number(later) - Date.parse(jar.openedAt)) / (7 * 24 * HOUR)));
        expect(paid, `${jar.id} after ${days} days`).toEqual(Array.from({ length: weeks }, (_, index) => index + 1));
      }
      expect(again.ledger.integrity()).toEqual([]);
    }
  }, 300_000);
});

it('over the next days, with restarts, nothing is ever paid twice', async () => {
  const { home, now } = seedAt('17:00', '2026-12-26'); // a Saturday
  let app = await boot(home);
  const made = app.refs().length;
  const total = (ref) => app.ledger.transactions().filter((txn) => txn.meta?.legacy?.ref === ref).reduce((sum, txn) => sum + txn.meta.legacy.delta, 0);
  const paidBefore = new Map(app.ledger.transactions().filter((txn) => txn.meta?.legacy?.ruleId).map((txn) => [txn.meta.legacy.ref, total(txn.meta.legacy.ref)]));
  const thisWeek = '2026-12-21';
  for (const [hours, restart] of [[8, false], [24, true], [40, false], [48, true], [72, false]]) {
    const later = new Date(Number(now) + hours * HOUR);
    vi.setSystemTime(later);
    runGenerator({ dataDir: home.dataDir }, later, restart ? [] : ['--server-running']);
    if (restart) app = await boot(home);
    const before = app.amounts();
    await app.hour();
    if (restart) expect(app.amounts(), `after the restart at ${hours} hours`).toEqual(before);
    vi.setSystemTime(Number(later) + 1.1 * HOUR);
    await app.hour();
    const settled = app.amounts();
    await app.hour();
    expect(app.amounts()).toEqual(settled);
  }
  // What was paid for the weeks before is as it was.
  for (const [ref, amount] of paidBefore) if (!ref.includes(thisWeek)) expect(total(ref), ref).toBe(amount);
  expect(app.refs().length).toBeGreaterThan(made); // and new work was paid
  expect(app.ledger.integrity()).toEqual([]);
}, 300_000);
