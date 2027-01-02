import { chapterWindows } from '../application/services/chapterWindow.mjs';
import { createQueueRouter } from "../api/queue.mjs";
import { nameInLog } from "../../../content-catalog/server/queue-policy.mjs";
import { ContentExpression } from "../../../content-catalog/server/domain/ContentExpression.mjs";
import { ContentAccessService } from "../../../content-catalog/server/application/ContentAccessService.mjs";
import { QueueService } from "../application/services/QueueService.mjs";
import { QueuePresentationService } from "../application/QueuePresentationService.mjs";
import { planSurroundQueue } from "../application/services/surroundQueuePlan.mjs";
import { YamlSurroundStore } from "../adapters/surround/YamlSurroundStore.mjs";
import { createOpenTitles, createStationSequenceStore } from "../../../content-catalog/server/composition/installation.mjs";
import { SurroundConfigProjection } from "../adapters/surround/SurroundConfigProjection.mjs";
import { PlayResponseService } from "../application/services/PlayResponseService.mjs";
import { MediaDescriber } from "../../../content-catalog/server/media-describer.mjs";
import { playOnDemandWithShelfKinds, mediaLibraryKinds } from "../../../content-catalog/server/media-terms.mjs";
import path from "path";
import { MediaProgress } from "../../../content-catalog/server/progress.mjs";
import { PlaybackReadService } from "../application/services/PlaybackReadService.mjs";
import { UpdateContentProgress } from "../application/usecases/UpdateContentProgress.mjs";
import { MarkContentWatched } from "../application/usecases/MarkContentWatched.mjs";
import { RecordPlaybackProgress } from "../application/usecases/RecordPlaybackProgress.mjs";
import { nowTs24, formatLocalTimestamp } from "#system/utils/index.mjs";
import { DEFAULT_TIMEZONE } from "#domains/core/utils/timezone.mjs";
import { PlaybackPublications } from "#adapters/eventbus/PlaybackPublications.mjs";
import { normalizeQualityLadder } from "#shared/contracts/media/qualityLadder.mjs";
import { PlaybackRiskRepository } from "../adapters/playback/PlaybackRiskRepository.mjs";
import { RecordPlaybackOutcome } from "../application/usecases/RecordPlaybackOutcome.mjs";
import { normalizeRiskMemory } from "../domain/playback/decideStartRung.mjs";
import { createPlaybackOutcomesRouter } from "../api/playbackOutcomes.mjs";
import { normalizeAdmission } from "../domain/playback/decideAdmission.mjs";
import { ConversionLoadProbe } from "../adapters/playback/ConversionLoadProbe.mjs";
import { ResolvePlaybackSettings } from "../application/usecases/ResolvePlaybackSettings.mjs";
import { RecordPlaybackChoice } from "../application/usecases/RecordPlaybackChoice.mjs";
import { DecideQualityStep } from "../application/usecases/DecideQualityStep.mjs";
import { YamlPlaybackPreferenceDatastore } from "../adapters/persistence/YamlPlaybackPreferenceDatastore.mjs";
import { PlayerConfigContextPolicy } from "../adapters/settings/PlayerConfigContextPolicy.mjs";
import { ConfigViewerDirectory } from "../adapters/settings/ConfigViewerDirectory.mjs";

/**
 * Playback start rungs: risk memory (rungs learned from the client's quality
 * ladder) and capacity admission (a new encode on a busy encoder starts
 * lower). The household player config (`adaptive_quality`, with `risk_memory`
 * and `admission`) and the store are read once here at boot; the play path
 * reads only the snapshot and the bounded load probe. A config change takes
 * effect on restart, like other household config.
 *
 * @param {object} p
 * @param {string|null} p.filePath           the household's risk-memory YAML
 * @param {() => object|null} p.loadPlayerConfig  the household player config
 * @param {string} p.environmentVersion      provider transcode-policy version
 * @param {(() => Promise<number>)|null} [p.countActiveEncodes]  the media server's running
 *   video encodes (provider census); absent = admission sees host load only
 */
export async function createPlaybackRiskMemory({ filePath, loadPlayerConfig, environmentVersion, countActiveEncodes = null, logger }) {
  const log = logger?.child?.({ module: 'playback-risk-memory' }) ?? logger;
  let raw = null;
  try { raw = loadPlayerConfig?.() ?? null; }
  catch (error) { log?.warn?.('playback.risk-memory.config-unreadable', { error: error?.message }); }
  const policy = normalizeQualityLadder(raw?.adaptive_quality);
  const settings = normalizeRiskMemory(raw?.adaptive_quality?.risk_memory);
  const repository = new PlaybackRiskRepository({ filePath, logger: log });
  await repository.load();
  log?.info?.('playback.risk-memory.ready', { enabled: policy.enabled, scope: settings.scope, expiryDays: settings.expiryDays, demoteAfter: settings.demoteAfter, environmentVersion });
  const recordPlaybackOutcome = new RecordPlaybackOutcome({ riskRepository: repository, environmentVersion, policy, riskMemory: settings, logger: log });
  const admissionSettings = normalizeAdmission(raw?.adaptive_quality?.admission);
  log?.info?.('playback.admission.ready', { enabled: policy.enabled && admissionSettings.enabled, busyEncodes: admissionSettings.busyEncodes, busyLoadPerCore: admissionSettings.busyLoadPerCore, census: typeof countActiveEncodes === 'function' });
  return {
    riskMemory: { repository, policy, settings, environmentVersion },
    admission: { probe: new ConversionLoadProbe({ countActiveEncodes, logger: log }), policy, settings: admissionSettings },
    recordPlaybackOutcome,
    outcomesRouter: createPlaybackOutcomesRouter({ recordPlaybackOutcome, logger: log }),
  };
}

export function createPlaybackSurroundContext({ dataPath, logger, configService, mediaProgressMemory, progressSyncService, progressSyncSources }) {
  // Surround sidecars decorate playback; they are not a content source and so
  // never register with the registry. Composed here because this is the only
  // layer allowed to name the concrete store — consumers see ISurroundStore.
  // Two trees: rootDir holds performance sidecars (bound to a Plex item), libraryDir
  // the composer/work knowledge they reference. Split so the same corpus can feed
  // consumers other than playback — see __docs/reference/player/surround/classical/.
  const surroundStore = new YamlSurroundStore({
    rootDir: path.join(dataPath, 'content/surround'),
    libraryDir: path.join(dataPath, 'content/library'),
    logger
  });

  // §5 of the surround design: an enriched container imposes its authored order
  // over shuffle. The opt-out is `enforceOrder: false` under the household's
  // `surround` app config; an absent config is the default, so nothing has to be
  // authored to get the specified behaviour — only to leave it.
  const { enforceOrder: surroundEnforceOrder } = new SurroundConfigProjection({ configService }).read();

  // Media kinds (spec 2026-12-11): one describer for the play, queue and list answers,
  // reading play_on_demand (library_kinds, default_terms) on every call.
  const mediaDescriber = new MediaDescriber({
    readConfig: () => playOnDemandWithShelfKinds(configService?.getHouseholdAppConfig?.(null, 'media')),
    logger: logger?.child?.({ module: 'media-terms' }) ?? logger,
  });

  // Create PlayResponseService for play response building and watch state reconciliation
  const playResponseService = new PlayResponseService({ mediaProgressMemory, progressSyncService, progressSyncSources, surroundStore, timeZone: DEFAULT_TIMEZONE, mediaDescriber, logger });

  return { surroundStore, chapterWindowOf: chapterWindows(surroundStore), surroundEnforceOrder, playResponseService, mediaDescriber };
}

export function createPlaybackProgressOperations({ contentCatalog, mediaProgressMemory, progressSyncSources, progressSyncService, reportPlaybackSession, playLedger, isKnownSpotDevice, spotNameOf, completionRules = null, eventBus, userVideoProgressStore, economyService, logger }) {
  const updateContentProgress = new UpdateContentProgress({
    contentCatalog,
    mediaProgressMemory,
    nowTimestamp: nowTs24,
  });
  const recordPlaybackProgress = new RecordPlaybackProgress({
    contentCatalog,
    mediaProgressMemory,
    progressSyncSources,
    progressSyncService,
    // Presents playback to the media server as a real client. Built in app.mjs
    // because the Plex credentials and httpClient live there, not here. Null
    // when no media server is configured — the use case simply never fires.
    reportPlaybackSession,
    playLedger,
    isKnownSpotDevice,
    spotNameOf,
    completionRules,
    playbackPublications: new PlaybackPublications({ eventBus }),
    userVideoProgressStore,
    economyService,
    createMediaProgress: (props) => new MediaProgress(props),
    nowTimestamp: nowTs24,
    timestampAt: (ms) => formatLocalTimestamp(new Date(ms)),
    timeZone: DEFAULT_TIMEZONE,
    logger,
  });
  // Watched / unwatched marks (Media app household list, RQ-FIND-13). Writes
  // the same completion state play/log writes; see the use case header.
  const markContentWatched = mediaProgressMemory
    ? new MarkContentWatched({
      contentCatalog,
      mediaProgressMemory,
      progressSyncSources: progressSyncSources || new Set(),
      progressSyncService,
      nowTimestamp: nowTs24,
      logger,
    })
    : null;
  return { updateContentProgress, recordPlaybackProgress, markContentWatched };
}

/**
 * Playback settings (the settings context layer): which rate, quality and auto-adjust
 * apply to an item for a viewer, the explicit choices remembered per person, and a
 * phone's automatic quality step (never remembered).
 * Policy is read from the household player config (`playback_context`) on every call;
 * memories live in household/playback/preferences/<person>.yml.
 * Null when the config service cannot name the household folder.
 */
export function createPlaybackSettingsOperations({ contentCatalog, configService, logger }) {
  if (typeof configService?.getHouseholdPath !== 'function') return null;
  const log = logger?.child?.({ module: 'playback-settings' }) ?? logger;
  const preferenceRepository = new YamlPlaybackPreferenceDatastore({ basePath: configService.getHouseholdPath('playback/preferences') });
  const resolvePlaybackSettings = new ResolvePlaybackSettings({
    contentCatalog,
    preferenceRepository,
    contextPolicy: new PlayerConfigContextPolicy({ configService, logger: log }),
    viewerDirectory: new ConfigViewerDirectory({ configService }),
    logger: log,
  });
  const recordPlaybackChoice = new RecordPlaybackChoice({ preferenceRepository, settingsResolver: resolvePlaybackSettings, logger: log });
  // A phone's automatic quality step (POST /step): the household's adaptive_quality policy, read on every ask.
  const decideQualityStep = new DecideQualityStep({
    settingsResolver: resolvePlaybackSettings,
    readLadderConfig: () => configService.getHouseholdAppConfig?.(null, 'player')?.adaptive_quality ?? null,
    logger: log,
  });
  return { resolvePlaybackSettings, recordPlaybackChoice, decideQualityStep };
}

export function createPlaybackReadOperations({ contentCatalog, contentIdResolver, contentQueryService, playResponseService, mediaProgressMemory = null, configService = null, riskMemory = null, admission = null, choiceAfter = null, logger }) {
  // A book plays on the play route as it does in the queue: the same library-kinds
  // rule (play_on_demand.library_kinds) decides what is a book, it ignores shuffle,
  // and a play starts where the queue would (QueueService.orderedStart).
  const orderedWorks = new QueueService({
    mediaProgressMemory, timeZone: DEFAULT_TIMEZONE,
    libraryKinds: () => mediaLibraryKinds(configService?.getHouseholdAppConfig?.(null, 'media')),
  });
  const openTitles = createOpenTitles({ next: (id, how) => playbackReadService.nextOf(id, how), logger });
  const playbackReadService = new PlaybackReadService({
    contentCatalog,
    contentIdResolver,
    contentQueryService,
    playResponseService,
    isOrderedWork: (playables) => orderedWorks.isOrderedWork(playables),
    pickOrderedStart: (playables, source) => orderedWorks.orderedStart(playables, source),
    riskMemory,
    admission,
    choiceAfter,
    openTitles,
    nameInLog,
    logger,
  });

  contentCatalog.opensTitlesWith?.(openTitles);
  return { playbackReadService, openTitles };
}

export function createPlaybackQueueRouter({ contentIdResolver, contentCatalog, mediaProgressMemory, surroundStore, surroundEnforceOrder, sequenceStore = null, dataPath, configService, mediaDescriber = null, openTitles = null, logger }) {
  const sequenceLogger = logger?.child?.({ app: 'surround', module: 'station-sequence' }) ?? logger;
  const resolvedSequenceStore = sequenceStore ?? createStationSequenceStore(
    path.join(dataPath, 'content/surround'), sequenceLogger);
  return createQueueRouter({
        contentExpression: ContentExpression,
        nameInLog,
        contentAccessService: new ContentAccessService({
          contentIdResolver,
          contentCatalog,
          audioListConfig: () => playOnDemandWithShelfKinds(configService?.getHouseholdAppConfig?.(null, 'media')),
          queueService: new QueueService({
            mediaProgressMemory, random: Math.random, timeZone: DEFAULT_TIMEZONE,
            libraryKinds: () => mediaLibraryKinds(configService?.getHouseholdAppConfig?.(null, 'media')),
          }),
          sequenceStore: resolvedSequenceStore,
          random: Math.random,
          openTitles,
          logger: sequenceLogger,
        }),
        queuePresentationService: new QueuePresentationService({
          surroundStore,
          surroundPlanner: planSurroundQueue,
          enforceOrder: surroundEnforceOrder,
          logger,
        }),
        mediaDescriber,
        logger,
      });
}

// Plex's running encodes (read-only census) for capacity admission, wired by installed composition.
export { PlexTranscodeCensus } from "../adapters/plex/PlexTranscodeCensus.mjs";
