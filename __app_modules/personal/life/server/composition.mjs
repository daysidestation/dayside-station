/**
 * Lifeplan Domain Bootstrap
 *
 * Wires all lifeplan services, stores, and scheduled jobs.
 * Called from app.mjs during initialization.
 */

import { LifeplanContainer } from "./application/LifeplanContainer.mjs";
import { YamlLifePlanStore } from "./adapters/persistence/YamlLifePlanStore.mjs";
import { YamlLifeplanMetricsStore } from "./adapters/persistence/YamlLifeplanMetricsStore.mjs";
import { YamlCeremonyRecordStore } from "./adapters/persistence/YamlCeremonyRecordStore.mjs";
import { CeremonyService } from "./application/services/CeremonyService.mjs";
import { FeedbackService } from "./application/services/FeedbackService.mjs";
import { PlanAuthoringService } from "./application/services/PlanAuthoringService.mjs";
import { LifeEventSuggester } from "./application/services/LifeEventSuggester.mjs";
import { RetroService } from "./application/services/RetroService.mjs";
import { DriftService } from "./application/services/DriftService.mjs";
import { AlignmentService } from "./application/services/AlignmentService.mjs";
import { CeremonyDueResolver } from "./domain/services/CeremonyDueResolver.mjs";
import { CeremonyScheduler } from "./application/services/CeremonyScheduler.mjs";
import { LifePlanOperations } from "./application/LifePlanOperations.mjs";
import { LifeApiOperations } from "./application/LifeApiOperations.mjs";
import createLifeRouter from "./api/life.mjs";
import createReviewRouter from "./api/life/reviews.mjs";
import { YamlReviewStore } from "./adapters/persistence/YamlReviewStore.mjs";
import { ResonanceNotesSource } from "./adapters/notes/ResonanceNotesSource.mjs";
import { ReviewService } from "./application/review/ReviewService.mjs";
import { ReviewCandidateReader } from "./application/review/ReviewCandidateReader.mjs";
import { ReviewRanker } from "./application/review/ReviewRanker.mjs";
import { checkProfileIdentity } from "./application/review/reviewIdentityCheck.mjs";
import { isSafeSegment } from "./domain/review/reviewRules.mjs";
import { createNoOpNotificationService } from '#adapters/integrations/noops.mjs';
import { randomUUID } from 'crypto';

/**
 * Build the review router, or return null when review routes must not be
 * mounted. Review treats the account name of a session and the directory name
 * of a profile as one value, so it starts only when they are equal for every
 * profile. A refusal writes one log line with a reason, a count and the
 * directory names, and nothing else from a profile.
 */
function buildReviewRouter({ dataPath, aggregator, userService, listUserProfiles, reviewNotes, reviewDecisionGateway,
  reviewRandom, reviewIdFactory, reviewTimers, clock, logger }) {
  const log = logger?.child?.({ submodule: 'review' }) || logger;
  const refuse = (level, reason, identity = { count: 0, directories: [] }) => {
    log?.[level]?.('life.review.not-mounted', { reason, count: identity.count, directories: identity.directories });
    return null;
  };

  if (typeof listUserProfiles !== 'function') return refuse('warn', 'no_profile_listing');
  let identity;
  try {
    identity = checkProfileIdentity(listUserProfiles());
  } catch {
    return refuse('error', 'profile_listing_failed');
  }
  if (!identity.ok) return refuse('error', 'profile_identity_mismatch', identity);

  const notesSource = reviewNotes?.repository
    ? new ResonanceNotesSource({ repository: reviewNotes.repository, notebookTitle: reviewNotes.notebookTitle || 'Resonance' })
    : null;
  const reviewService = new ReviewService({
    storeFor: (ownerKey) => new YamlReviewStore({ basePath: dataPath, ownerKey, logger: log }),
    candidateReader: new ReviewCandidateReader({
      aggregator, notesSource, notesOwner: reviewNotes?.owner || null, logger: log,
    }),
    ranker: new ReviewRanker({
      decisionGateway: reviewDecisionGateway,
      logger: log,
      timers: reviewTimers || { set: (fire, ms) => setTimeout(fire, ms), clear: (handle) => clearTimeout(handle) },
    }),
    newId: reviewIdFactory || (() => randomUUID().replaceAll('-', '')),
    random: reviewRandom || Math.random,
    clock: clock || { now: () => new Date() },
    logger: log,
  });
  // An owner key is usable when it is one safe path segment, the profile
  // listing has an entry of that exact name, and the user directory finds a
  // profile for it. The listing is the test that counts: a directory lookup
  // can be a plain property read, which answers for names such as
  // `constructor`. With no user directory there is no profile to find.
  const isListedProfile = (ownerKey) => {
    try {
      for (const [directory] of listUserProfiles() ?? []) if (directory === ownerKey) return true;
    } catch {
      // A listing that fails names nobody.
    }
    return false;
  };
  const isReviewOwner = (ownerKey) => isSafeSegment(ownerKey) && isListedProfile(ownerKey)
    && Boolean(userService?.getProfile?.(ownerKey));
  return createReviewRouter({ reviewService, isReviewOwner, logger: log });
}

/**
 * Bootstrap the lifeplan domain.
 *
 * @param {Object} deps
 * @param {string} deps.dataPath - Base data path for YAML stores
 * @param {Object} deps.aggregator - LifelogAggregator instance
 * @param {Object} [deps.notificationService] - Notification service for ceremony reminders
 * @param {Object} [deps.userService] - UserService for username validation/profiles
 * @param {Function} [deps.listHouseholdUsers] - Returns household usernames for the switcher
 * @param {string} [deps.defaultUsername] - Username used when requests omit one
 * @param {string} [deps.timezone] - IANA household timezone for cadence math (defaults to UTC)
 * @param {Object} [deps.clock] - Injectable clock
 * @param {Object} [deps.logger] - Logger instance
 * @param {Object} [deps.decisionGateway] - IDecisionGateway for the life-event judge (optional)
 * @param {Object} [deps.triage] - { run } handle the coach uses to start an inbox pass (resolved lazily by the host)
 * @param {Object} [deps.lifeEventSignals] - { mode: shadow|decide|off, min_confidence }
 * @param {Function} [deps.listUserProfiles] - Returns a Map of profile directory name to profile; Review does not start without it
 * @param {Object} [deps.reviewNotes] - { repository, owner, notebookTitle } for resonance notes (optional)
 * @param {Object} [deps.reviewDecisionGateway] - IDecisionGateway that ranks review moments (optional)
 * @param {Function} [deps.reviewRandom] - Random function for the moment draw (defaults to Math.random)
 * @param {Function} [deps.reviewIdFactory] - Returns a new review id (defaults to a random 32 character hex id)
 * @param {Object} [deps.reviewTimers] - { set(fire, ms), clear(handle) } for the ranking timeout (defaults to setTimeout and clearTimeout)
 * @returns {Object} { router, container, ceremonyScheduler, services }
 */
export function bootstrapLifeplan(deps) {
  const { dataPath, aggregator, notificationService, userService, listHouseholdUsers, defaultUsername, timezone, clock, logger,
    decisionGateway = null, lifeEventSignals = {}, triage = null, readLocationHistory, readSavedWaypoints,
    listUserProfiles, reviewNotes = null, reviewDecisionGateway = null, reviewRandom = null, reviewIdFactory = null, reviewTimers = null } = deps;

  // Validate the household timezone at the composition seam (the domain has no
  // logger; CadenceService itself falls back to UTC on an invalid zone).
  if (timezone) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
    } catch {
      logger?.warn('cadence.invalid_timezone', { timezone, fallback: 'UTC' });
    }
  }

  // Persistence stores (constructed here at the composition root; the
  // container receives instances per Decision D1)
  const container = new LifeplanContainer({
    lifePlanStore: new YamlLifePlanStore({ basePath: dataPath }),
    metricsStore: new YamlLifeplanMetricsStore({ basePath: dataPath }),
    ceremonyRecordStore: new YamlCeremonyRecordStore({ basePath: dataPath }),
    timezone,
  });

  // Application services
  const feedbackService = new FeedbackService({
    lifePlanStore: container.getLifePlanStore(),
  });

  // Single write path for plan genesis + authoring (REST now, coach tools in C2)
  const planAuthoringService = new PlanAuthoringService({
    lifePlanStore: container.getLifePlanStore(),
  });

  const driftService = new DriftService({
    lifePlanStore: container.getLifePlanStore(),
    metricsStore: container.getMetricsStore(),
    aggregator,
    cadenceService: container.getCadenceService(),
    clock,
  });

  const ceremonyService = new CeremonyService({
    lifePlanStore: container.getLifePlanStore(),
    ceremonyRecordStore: container.getCeremonyRecordStore(),
    cadenceService: container.getCadenceService(),
  });

  // Life-event suggestions for the coach (keyword judge; Jev in shadow unless promoted)
  const lifeEventSuggester = new LifeEventSuggester({
    aggregator,
    lifePlanStore: container.getLifePlanStore(),
    decisionGateway,
    mode: lifeEventSignals?.mode,
    minConfidence: lifeEventSignals?.min_confidence,
    timezone: timezone || 'UTC',
    clock,
    logger: logger?.child?.({ submodule: 'life-event-signals' }) || logger,
  });

  const retroService = new RetroService({
    lifePlanStore: container.getLifePlanStore(),
    feedbackService,
    driftService,
  });

  const ceremonyDueResolver = new CeremonyDueResolver({ cadenceService: container.getCadenceService() });

  const alignmentService = new AlignmentService({
    lifePlanStore: container.getLifePlanStore(),
    metricsStore: container.getMetricsStore(),
    cadenceService: container.getCadenceService(),
    ceremonyRecordStore: container.getCeremonyRecordStore(),
    ceremonyDueResolver,
    clock,
  });

  // Ceremony scheduler
  const ceremonyScheduler = new CeremonyScheduler({
    notificationService: notificationService || createNoOpNotificationService(),
    lifePlanStore: container.getLifePlanStore(),
    ceremonyRecordStore: container.getCeremonyRecordStore(),
    cadenceService: container.getCadenceService(),
    timezone,
    clock,
    logger,
  });

  const lifeplanDependencies = container.getRouterConfig();
  const lifePlanOperations = new LifePlanOperations({
    plans: lifeplanDependencies.lifePlanStore,
    goalStates: lifeplanDependencies.goalStateService,
    beliefEvaluator: lifeplanDependencies.beliefEvaluator,
    cadence: lifeplanDependencies.cadenceService,
    ceremony: ceremonyService,
    feedback: feedbackService,
    retrospective: retroService,
    authoring: planAuthoringService,
    drift: driftService,
    clock: clock || { now: () => new Date() },
    serviceAvailability: {
      alignmentService: !!alignmentService,
      driftService: !!driftService,
      ceremonyService: !!ceremonyService,
      feedbackService: !!feedbackService,
      retroService: !!retroService,
      aggregator: !!aggregator,
    },
  });

  const lifeApi = new LifeApiOperations({
    aggregator,
    userDirectory: userService,
    listHouseholdUsers,
    defaultUsername,
    lifePlanOperations,
    readLocationHistory,
    readSavedWaypoints,
    timezone,
  });

  // Router config exposes application capabilities and presentation functions,
  // never repositories or domain workflow services.
  const routerConfig = {
    lifePlanOperations,
    lifeApi,
    presentBelief: lifeplanDependencies.presentBelief,
    presentGoal: lifeplanDependencies.presentGoal,
    presentLifePlan: lifeplanDependencies.presentLifePlan,
    alignmentService,
    driftService,
    // Review is reached through its router only. Its service is not placed in
    // `services` below, so no agent tool, job or other route can read a review.
    reviewRouter: buildReviewRouter({
      dataPath, aggregator, userService, listUserProfiles, reviewNotes, reviewDecisionGateway,
      reviewRandom, reviewIdFactory, reviewTimers, clock, logger,
    }),
  };

  const router = createLifeRouter(routerConfig);

  logger?.info('lifeplan.bootstrap.complete', {
    services: ['ceremony', 'feedback', 'retro', 'drift', 'alignment', 'life-event-signals'],
  });

  return {
    router,
    container,
    ceremonyScheduler,
    services: {
      ceremonyService,
      feedbackService,
      planAuthoringService,
      lifeEventSuggester,
      retroService,
      driftService,
      alignmentService,
      triage,
    },
  };
}
