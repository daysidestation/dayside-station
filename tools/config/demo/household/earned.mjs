/**
 * What the earning rules owe for the School work, workouts and games in the
 * household, worked out by the app's own services. The generator pays it before
 * the server starts, under the app's own refs, so the server finds it paid and
 * pays only for what comes after.
 *
 * It goes back to the household's first week. The app looks at last week by
 * itself, and at an older one when somebody corrects old work.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConfigService } from '../../../../__backend/src/0_system/config/index.mjs';
import { ConfigUserDirectory } from '../../../../__backend/src/1_adapters/identity/ConfigUserDirectory.mjs';
import { createSecretsProvider } from '../../../../__backend/src/1_adapters/secrets/createSecretsProvider.mjs';
import { createInstalledWeeklyMeasures } from '../../../../__backend/src/5_composition/modules/weeklyMeasures.mjs';
import { YamlBookRepository } from '../../../../__capabilities/book-catalog/server/adapters/persistence/YamlBookRepository.mjs';
import { YamlAcademicPeriodStore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlAcademicPeriodStore.mjs';
import { YamlSchoolDatastore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlSchoolDatastore.mjs';
import { SchoolService } from '../../../../__app_modules/learning/school/server/application/SchoolService.mjs';
import { createSchoolLearnerDirectory } from '../../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { createSchoolLifecycle } from '../../../../__app_modules/learning/school/server/composition/schoolLifecycle.mjs';
import { isInWindow, studyDayFor, weekWindowFor } from '../../../../__app_modules/learning/school/server/study-calendar.mjs';
import { createEconomyApi } from '../../../../__app_modules/money/economy/server/composition/economyApi.mjs';
import { createEconomyEarningsRuntime } from '../../../../__app_modules/money/economy/server/composition/earnings.mjs';
import { createFitnessAchievementProvider } from '../../../../__app_modules/wellness/fitness/server/application/measures/fitnessAchievementProvider.mjs';
import { createFitnessServices } from '../../../../__app_modules/wellness/fitness/server/composition/runtime.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { shiftDate } from '../random.mjs';
import { noLogger, minutesOf } from './files.mjs';

const HOUR = 3_600_000;
const logger = { ...noLogger, child: () => logger };
const nobodyListens = { subscribe: () => () => {}, broadcast() {}, publish() {} };

async function openPayouts({ dataDir, timeZone, clock, gamesClock }) {
  const configService = await createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider });
  const householdId = configService.getDefaultHouseholdId();
  const userService = new ConfigUserDirectory(configService);
  const loadFitnessConfig = () => configService.getHouseholdAppConfig(householdId, 'fitness');
  const fitness = createFitnessServices({
    configService, mediaRoot: configService.getMediaDir(), defaultHouseholdId: householdId, haGateway: null, loadFitnessConfig, now: () => clock().getTime(), logger,
  });
  const learners = createSchoolLearnerDirectory({ userService, configService, householdId, logger });
  const measures = await createInstalledWeeklyMeasures({
    configService, householdId, fitnessServices: fitness, schoolLearnerDirectory: learners, rootLogger: logger, studyDayFor, isInWindow,
    // Fitness waits half an hour in case a workout goes on. The generator only writes workouts that are over.
    clock: () => new Date(clock().getTime() + HOUR),
  });
  const attempts = new YamlSchoolDatastore({ configService });
  const schoolLifecycle = await createSchoolLifecycle({
    configService, householdId, userService, learnerDirectory: learners, eventBus: nobodyListens, attemptDatastore: attempts,
    schoolService: new SchoolService({ datastore: attempts, userService, logger, now: () => clock().getTime() }),
    academicPeriods: new YamlAcademicPeriodStore({ configService, logger }),
    bookRepository: new YamlBookRepository({ configService, logger }), clock, logger,
  });
  // The demo's rules ask Fitness for the game contests and nobody else for anything.
  const games = createFitnessAchievementProvider({
    races: fitness.cycleRaceService, cycleGameConfig: () => loadFitnessConfig()?.cycle_game ?? null,
    gliderRuns: fitness.skylineGliderRunService, gliderActs: fitness.skylineGliderCourseCatalog, invadersRuns: fitness.skylineInvadersRunService,
    reflexBallRuns: fitness.reflexBallRunService, fitnessRings: measures.fitnessRings, sessions: fitness.sessionService,
    householdId, logger, now: gamesClock,
  });
  const economyApi = createEconomyApi({ configService, clock, timezone: timeZone, processTimezone: null, logger });
  const { payoutService } = await createEconomyEarningsRuntime({
    schoolLifecycle, economyApi, fitnessRings: measures.fitnessRings, schoolLearnerDirectory: learners, measuresTimezone: measures.measuresTimezone,
    rootLogger: logger, achievementProviders: [games], clock, eventBus: nobodyListens,
  });
  return { payoutService, economy: economyApi.economyService, termVerdicts: schoolLifecycle.termVerdicts };
}

/**
 * Everything owed for `since` to `now` and not yet paid, oldest first:
 * `[{ person, at, payment }]`. A payment names the total for its ref, as
 * `mint` wants it, so one that was paid before adds nothing.
 *
 * Read from a copy, because School and Fitness keep notes of what they looked up.
 */
export async function earnedSoFar({ dataDir, ...options }) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-earned-'));
  try {
    for (const name of fs.readdirSync(dataDir)) if (!name.startsWith('.')) fs.cpSync(path.join(dataDir, name), path.join(copy, name), { recursive: true });
    return await owedIn({ ...options, dataDir: copy });
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
}

async function owedIn({ dataDir, timeZone, since, now, people, lessonsAt }) {
  const instant = Number(now);
  let gamesTime = instant - 2 * HOUR;
  const { payoutService, economy, termVerdicts } = await openPayouts({ dataDir, timeZone, clock: () => new Date(instant), gamesClock: () => gamesTime });
  const weeks = [];
  for (let week = weekWindowFor(since).from; week <= studyDayFor(instant, timeZone); week = shiftDate(week, 7)) weeks.push(week);
  const owed = (learnerId, week) => payoutService.settle({ learnerId, week, fresh: true, dryRun: true });
  for (const person of people) {
    // School judges past days in the background and pays nothing for a day until then, so wait for it.
    if (termVerdicts?.termFor()) await termVerdicts.rebuild(person, { from: weeks[0], force: true });
    // A game contest is decided only an hour after its log was first read, so read them "two hours ago".
    for (const week of weeks) await owed(person, week);
  }
  gamesTime = instant;

  const localTime = (day, minute) => Date.parse(localToIso(localStamp(day, minute), timeZone));
  const lessonsOn = (day) => localTime(day, minutesOf(lessonsAt));
  const out = [];
  const add = (person, when, payment) => out.push({ person, at: Math.min(when, instant), payment: { ...payment, source: 'payout' } });
  for (const person of people) {
    const paid = new Map();
    for (const { ref, currency, delta } of await economy.getHistory(person)) paid.set(`${currency} ${ref}`, (paid.get(`${currency} ${ref}`) ?? 0) + delta);
    for (const week of weeks) {
      for (const line of (await owed(person, week)).wouldMint) {
        const key = `${line.currency} ${line.ref}`;
        const total = (paid.get(key) ?? 0) + line.amount;
        paid.set(key, total);
        const { session, days = [] } = line.meta ?? {};
        if (session) add(person, session.startMs + HOUR, { ...line, amount: total });
        else if (days.length && total % days.length === 0) {
          // The same for every day: paid day by day.
          days.forEach((day, index) => add(person, lessonsOn(day), { ...line, amount: (total / days.length) * (index + 1), meta: { ...line.meta, count: index + 1, days: days.slice(0, index + 1) } }));
        } else if (days.length) add(person, lessonsOn(days.at(-1)), { ...line, amount: total });
        else add(person, localTime(shiftDate(week, 7), minutesOf('08:00')), { ...line, amount: total }); // decided when the week was over
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
