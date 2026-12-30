// Ordered neutral catalog installation phases. Product registration stays in installed composition.
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { ContentSourceRegistry } from "../adapters/ContentSourceRegistry.mjs";
import { FileAdapter } from "#adapters/content/media/files/FileAdapter.mjs";
import { PlexAdapter } from "../adapters/providers/plex/PlexAdapter.mjs";
import { matchClips } from "../application/ClipSearch.mjs";
import { LocalContentAdapter } from "../adapters/providers/local-content/LocalContentAdapter.mjs";
import { ScriptureResolver } from "../adapters/providers/readalong/resolvers/scripture.mjs";
import { ListAdapter } from "../adapters/providers/list/ListAdapter.mjs";
import { YamlSequenceStore } from "../adapters/persistence/YamlSequenceStore.mjs";
import path from "node:path";
import { memoryUsage } from "node:process";
import { setImmediate as yieldToLoop } from "node:timers/promises";
import { ImmichAdapter } from "../adapters/providers/gallery/immich/ImmichAdapter.mjs";
import { AudiobookshelfAdapter } from "../adapters/providers/readable/audiobookshelf/AudiobookshelfAdapter.mjs";
import { SingalongAdapter } from "../adapters/providers/singalong/SingalongAdapter.mjs";
import { ReadalongAdapter } from "../adapters/providers/readalong/ReadalongAdapter.mjs";
import { TextCollectionAdapter } from "../adapters/providers/text/TextCollectionAdapter.mjs";
import { TextSearchIndex } from "../application/text/TextSearchIndex.mjs";
import { YamlIssueContentsReader } from "../adapters/persistence/YamlIssueContentsReader.mjs";
import { KomgaAdapter } from "../adapters/providers/readable/komga/KomgaAdapter.mjs";
import { RegistryContentCatalogGateway } from "../adapters/RegistryContentCatalogGateway.mjs";
import { QueryAdapter } from "../adapters/providers/query/QueryAdapter.mjs";
import { mediaLibraryKinds } from "../domain/library/library.mjs";
import { SavedQueryService } from "../application/SavedQueryService.mjs";
import { QueryTitlesService } from "../application/QueryTitlesService.mjs";
import { QueryAnswers } from "../application/queries/QueryAnswers.mjs";
import { OpenTitles } from "../application/queries/OpenTitles.mjs";
import { QueryPlay } from "../application/queries/QueryPlay.mjs";
import { QueryGatherer } from "../application/queries/QueryGatherer.mjs";
import { createTitleSources } from "../application/queries/titleSources.mjs";
import { PlayerKinds } from "../adapters/providers/query/PlayerKinds.mjs";
import { PlayedFacts } from "../adapters/providers/query/PlayedFacts.mjs";
import { createPlayerSources } from "../adapters/providers/query/playerSources.mjs";
import { createCallerContent, limitFactsOf } from "../adapters/CallerContent.mjs";
import { NodePromiseDeadline } from "#adapters/scheduling/NodePromiseDeadline.mjs";
import { YamlSavedQueryDatastore } from "../adapters/persistence/YamlSavedQueryDatastore.mjs";
import { YamlRotationStore } from "../adapters/persistence/YamlRotationStore.mjs";
import { YamlSurroundSegmentReader } from "../adapters/persistence/YamlSurroundSegmentReader.mjs";
import mediaManifest from "#adapters/content/media/files/manifest.mjs";
import plexManifest from "../adapters/providers/plex/manifest.mjs";
import immichManifest from "../adapters/providers/gallery/immich/manifest.mjs";
import listManifest from "../adapters/providers/list/manifest.mjs";
import singalongManifest from "../adapters/providers/singalong/manifest.mjs";
import readalongManifest from "../adapters/providers/readalong/manifest.mjs";
import textManifest from "../adapters/providers/text/manifest.mjs";
import komgaManifest from "../adapters/providers/readable/komga/manifest.mjs";
import absManifest from "../adapters/providers/readable/audiobookshelf/manifest.mjs";
import queryManifest from "../adapters/providers/query/manifest.mjs";

export function createStationSequenceStore(rootDir, logger) {
  return new YamlSequenceStore({ rootDir, logger });
}

export function createCatalogSources(config, deps = {}, { curriculumEnrichment } = {}) {
  const { httpClient, mediaProgressMemory, mediaKeyResolver, app } = deps;
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });

  // Register media adapter (also handles local media browsing/roots)
  if (config.mediaBasePath) {
    registry.register(
      new FileAdapter({
        mediaBasePath: config.mediaBasePath,
        mediaProgressMemory,
        dataPath: config.dataPath || null,
        householdId: config.householdId || null,
        cacheBasePath: config.cacheBasePath || null,
        configService: deps.configService || null,
        // Optional override of the default search exclusions (video/fitness/)
        searchExcludePaths: config.mediaSearchExcludePaths || undefined
      }),
      { category: mediaManifest.capability, provider: mediaManifest.provider }
    );
  }

  // Register Plex adapter if configured
  if (config.plex?.host && httpClient) {
    registry.register(
      new PlexAdapter({
        host: config.plex.host,
        token: config.plex.token,
        mediaProgressMemory,  // Inject MediaProgressMemory for watch state persistence
        mediaKeyResolver,     // Inject MediaKeyResolver for normalizing media keys
        libraryKinds: () => mediaLibraryKinds(deps.configService?.getHouseholdAppConfig?.(null, 'media')),
        logger: deps.logger?.child?.({ module: 'plex-adapter' }) || deps.logger || console,
      }, { httpClient, curriculumEnrichment }),
      { category: plexManifest.capability, provider: plexManifest.provider }
    );
  }

  // Register local content adapter (optional)
  // Note: LocalContentAdapter has no manifest - uses 'local' category
  if (config.dataPath && config.mediaBasePath) {
    registry.register(
      new LocalContentAdapter({
        matchClips,
        dataPath: config.dataPath,
        mediaPath: config.mediaBasePath,
        mediaProgressMemory,
        householdId: config.householdId || null,
        householdsBasePath: config.householdsBasePath || null,
        contentRegistry: registry,
        scriptureResolver: ScriptureResolver,
        logger: deps.logger?.child?.({ module: 'local-content-adapter' }) || deps.logger || null,
      }),
      { category: 'local', provider: 'local-content' }
    );
  }

  // Register ListAdapter for menus/programs/watchlists as content sources
  // Handles watchlist: prefix (and menu:, program:, query:)
  // Uses listDataPath (root data path) for content/lists/*
  const listDataPath = config.listDataPath || config.dataPath;
  const sequenceLogger = deps.logger?.child?.({ app: 'surround', module: 'station-sequence' }) || deps.logger || null;
  const sequenceStore = listDataPath
    ? createStationSequenceStore(path.join(listDataPath, 'content', 'surround'), sequenceLogger)
    : null;
  if (listDataPath) {
    const openTitles = createOpenTitles({ next: (id, how) => listAdapter.nextOf(id, how), logger: deps.logger || undefined });
    const listAdapter = new ListAdapter({
      dataPath: listDataPath,
      householdId: config.householdId || null,
      registry,
      mediaProgressMemory,
      configService: deps.configService || null,
      nomusicLabels: config.nomusicLabels || [],
      musicOverlayPlaylist: config.musicOverlayPlaylist || null,
      sequenceStore,
      openTitles,
      logger: sequenceLogger
    });
    registry.register(listAdapter, {
      category: listManifest.capability,
      provider: listManifest.provider
    });

    // Register 'watchlist' alias so registry.get('watchlist') returns ListAdapter
    registry.adapters.set('watchlist', listAdapter);
  }

  // Register QueryAdapter for saved queries (query:dailynews, etc.)
  // Reads query YAML files from content/lists/queries/ and user config/queries/
  let savedQueryService = null;
  let queryReading = null;
  if (listDataPath) {
    // content/ is a top-level tree, sibling to household/ — NOT household-scoped,
    // so no default-household folder name resolution is needed here.
    const savedQueryDatastore = new YamlSavedQueryDatastore({ dataPath: listDataPath });
    savedQueryService = new SavedQueryService({
      readQuery: savedQueryDatastore.readQuery.bind(savedQueryDatastore),
      listQueries: savedQueryDatastore.listQueries.bind(savedQueryDatastore),
      listQueriesDetailed: savedQueryDatastore.listQueriesDetailed.bind(savedQueryDatastore),
      writeQuery: savedQueryDatastore.writeQuery.bind(savedQueryDatastore),
      deleteQuery: savedQueryDatastore.deleteQuery.bind(savedQueryDatastore),
      items: savedQueryDatastore.items,
    });
    const fileAdapter = registry.get('files');
    // surround-segments queries read the same two trees playback's surround
    // store does, through their own reader: content-catalog may not import
    // the playback capability.
    const surroundSegments = new YamlSurroundSegmentReader({
      rootDir: path.join(listDataPath, 'content', 'surround'),
      libraryDir: path.join(listDataPath, 'content', 'library'),
      logger: deps.logger?.child?.({ app: 'surround', module: 'surround-segments' }) || deps.logger || null,
    });
    queryReading = {
      savedQueryService, fileAdapter, mediaProgressMemory, registry, surroundSegments,
      timeZone: () => deps.configService?.getHouseholdTimezone?.(config.householdId || null),
      rotationStore: new YamlRotationStore({ rootDir: path.join(listDataPath, 'content', 'lists', 'rotations'), logger: deps.logger?.child?.({ module: 'reviewed-rotations' }) || deps.logger || null }),
    };
    const contentCatalog = new RegistryContentCatalogGateway({ registry, logger: deps.logger || undefined });
    const callerContent = createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger: deps.logger || undefined });
    const answers = createQueryAnswers({ queryReading, contentCatalog, callerContent, logger: deps.logger || undefined });
    registry.register(
      new QueryAdapter({
        savedQueryService, registry, timeZone: queryReading.timeZone, household: config.householdId || undefined,
        player: createQueryPlay({ answers, contentCatalog, logger: deps.logger || undefined }),
      }),
      { category: queryManifest.capability, provider: queryManifest.provider }
    );
  }

  return { registry, savedQueryService, queryReading, sequenceStore, httpClient, mediaProgressMemory, app };
}

/**
 * What saved queries hold, as titles to look at. Null where there are no saved queries.
 * @param {Object} deps
 * @param {Object} deps.registry - the content source registry
 * @param {Object|null} deps.savedQueryService
 * @param {Object} deps.contentCatalog
 * @param {Object} [deps.logger]
 */
export function createQueryTitles({ registry, savedQueryService, contentCatalog, logger = console }) {
  if (!savedQueryService) return null;
  return new QueryTitlesService({
    savedQueries: savedQueryService,
    contentCatalog,
    factsOf: limitFactsOf,
    films: filmsOf(registry),
    deadline: new NodePromiseDeadline(),
    logger: logger.child?.({ module: 'query-titles' }) ?? logger,
  });
}

function filmsOf(registry) {
  const plex = registry.get('plex');
  return plex ? { source: 'plex', read: (rule) => plex.getFilms(rule), libraries: () => plex.getFilmLibraries() } : null;
}

/**
 * A saved query's answer whoever asks, for a player or a shelf (domain/queries). QueryAdapter asks it
 * for what plays; On display does not yet: `createQueryReaders` does, to compare. Null where there are no saved queries.
 * @param {Object} deps
 * @param {Object|null} deps.queryReading - createCatalogSources': what QueryAdapter reads with
 * @param {Object} deps.contentCatalog
 * @param {Object} deps.callerContent - createCallerContent's: whose content limits hold
 * @param {() => number} [deps.random]
 * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
 * @param {Object} [deps.logger]
 */
export function createQueryAnswers({ queryReading, contentCatalog, callerContent, random, limits, logger = console }) {
  if (!queryReading) return null;
  const { registry, savedQueryService, mediaProgressMemory } = queryReading;
  const log = logger.child?.({ module: 'query-answers' }) ?? logger;
  const deadline = new NodePromiseDeadline();
  const { named, ...titleSources } = createTitleSources({ contentCatalog, films: filmsOf(registry), factsOf: limitFactsOf });
  return new QueryAnswers({
    gatherer: new QueryGatherer({
      sources: {
        ...titleSources,
        plex: named,
        ...createPlayerSources({ kinds: new PlayerKinds({ ...queryReading, random }), factsOf: limitFactsOf }),
      },
      savedQueries: savedQueryService,
      deadline,
      logger: log,
      limits,
    }),
    callerContent,
    readers: mediaProgressMemory ? { played: new PlayedFacts({ contentCatalog, mediaProgressMemory }) } : {},
    deadline,
    logger: log,
  });
}

/**
 * Such answers for a player, in the time a player waits.
 * @param {{answers: Object, contentCatalog: Object, logger?: Object}} deps - `answers`: createQueryAnswers'
 */
export function createQueryPlay({ answers, contentCatalog, logger = console }) {
  const log = logger.child?.({ module: 'query-play' }) ?? logger;
  return new QueryPlay({ answers, contentCatalog, deadline: new NodePromiseDeadline(), logger: log });
}

/**
 * Opens the titles that a query leaves for their turn, by one player's rule.
 * @param {{next: (contentId: string, how: Object) => Promise<Object|null>, logger?: Object}} deps
 */
export function createOpenTitles({ next, logger = console }) {
  return new OpenTitles({ next, deadline: new NodePromiseDeadline(), logger: logger.child?.({ module: 'open-titles' }) ?? logger });
}

/** For a program that no caller asks: the comparison. */
const NOBODYS_LIMITS = { limited: () => false, permitted: async (rows) => rows, unrestricted: (work) => work() };

/**
 * Saved queries as a player and a menu get them (`adapter`), and the reader that On display has with
 * the model that takes its place, all over the same sources, clock and chance, to be compared. It
 * goes with that reader.
 */
export function createQueryReaders({
  registry, savedQueryService, queryReading, prefixAliases = {}, random, now, logger = console,
  contentCatalog = new RegistryContentCatalogGateway({ registry, prefixAliases, logger }),
}) {
  const answers = createQueryAnswers({ queryReading, contentCatalog, callerContent: NOBODYS_LIMITS, random, logger });
  const play = createQueryPlay({ answers, contentCatalog, logger });
  return {
    adapter: new QueryAdapter({ savedQueryService, registry, player: play, random, now, timeZone: queryReading.timeZone }),
    queryTitles: createQueryTitles({ registry, savedQueryService, contentCatalog, logger }),
    answers,
    play,
  };
}

export function registerRemoteCatalogSources(registry, config, httpClient, { logger = null } = {}) {
  // Register Immich adapter if configured
  if (config.immich?.host && config.immich?.apiKey && httpClient) {
    registry.register(
      new ImmichAdapter({
        host: config.immich.host,
        apiKey: config.immich.apiKey,
        slideDuration: config.immich.slideDuration || 10
      }, { httpClient }),
      { category: immichManifest.capability, provider: immichManifest.provider }
    );
  }

  // Additional Immich servers (e.g. a family-history archive). Each registers
  // under its own name, which is its content id prefix (`<name>:<asset>`), its
  // proxy route and its registry provider, so `immich` keeps meaning the main
  // library. They share the `gallery` category.
  for (const instance of config.immichInstances || []) {
    if (!instance?.name || !instance.host || !instance.apiKey || !httpClient) continue;
    registry.register(
      new ImmichAdapter({
        source: instance.name,
        host: instance.host,
        apiKey: instance.apiKey,
        slideDuration: instance.slideDuration || config.immich?.slideDuration || 10
      }, { httpClient }),
      { category: immichManifest.capability, provider: instance.name }
    );
  }

  // Register Audiobookshelf adapter if configured
  // (manifest metadata makes it resolvable via the 'readable' category and
  // 'abs' provider, alongside Komga)
  if (config.audiobookshelf?.host && config.audiobookshelf?.token && httpClient) {
    registry.register(
      new AudiobookshelfAdapter({
        host: config.audiobookshelf.host,
        token: config.audiobookshelf.token
      }, { httpClient }),
      { category: absManifest.capability, provider: absManifest.provider }
    );
  }

  // Register Komga adapter for comic/manga reading if configured
  if (config.komga?.host && config.komga?.apiKey && httpClient) {
    const issueContents = config.dataPath
      ? new YamlIssueContentsReader({ rootDir: path.join(config.dataPath, 'komga', 'toc') }) : null;
    registry.register(
      new KomgaAdapter({
        host: config.komga.host,
        apiKey: config.komga.apiKey,
        proxyPath: config.komga.proxyPath
      }, {
        httpClient,
        readContents: issueContents ? (bookId) => issueContents.read(bookId) : undefined,
        logger: logger?.child?.({ module: 'komga-adapter' }) || logger || console,
      }),
      { category: komgaManifest.capability, provider: komgaManifest.provider }
    );
  }

}

/** A flat-file source's manifest check; a failing read never stops startup. */
function checkManifestsOnce(adapter, logger) {
  try {
    adapter.checkManifests?.();
  } catch (error) {
    logger?.warn?.('content.manifest.check_failed', { source: adapter.source, error: error?.message });
  }
}

/**
 * `editionDefaults()`: the household's edition per canon collection and volume (household
 * media/text-editions.yml, set in /admin; spec 2026-12-15), read on every level built.
 */
export function registerTextCatalogSources(registry, config, mediaProgressMemory, logger = null, { editionDefaults = null } = {}) {
  // Register SingalongAdapter for participatory sing-along content (hymns, primary songs)
  // Each collection manifest's kind and terms are checked once, here at startup
  // (content.manifest.invalid), so a typo shows in the log store, not as a wrong word.
  const manifestLogger = logger?.child?.({ module: 'content-manifests' }) ?? logger;
  if (config.singalong?.dataPath && config.singalong?.mediaPath) {
    const singalong = new SingalongAdapter({
      dataPath: config.singalong.dataPath,
      mediaPath: config.singalong.mediaPath,
      mediaProgressMemory,
      storagePaths: config.storagePaths,
      logger: manifestLogger,
    });
    checkManifestsOnce(singalong, manifestLogger);
    registry.register(singalong, { category: singalongManifest.capability, provider: singalongManifest.provider });
  }

  // Register ReadalongAdapter for follow-along readalong content (scripture, talks, poetry)
  if (config.readalong?.dataPath && config.readalong?.mediaPath) {
    const readalong = new ReadalongAdapter({
      dataPath: config.readalong.dataPath,
      mediaPath: config.readalong.mediaPath,
      mediaPathMap: config.readalong.mediaPathMap || null,
      mediaProgressMemory,
      storagePaths: config.storagePaths,
      logger: manifestLogger,
      // readalong:talks/<id> is the talk:<id> item (spec B7). Looked up per call, so the
      // order local-content is registered in does not matter.
      // The talk carries the talks collection's declared kind and terms (media kinds spec).
      resolveTalk: async (localId) => {
        const talk = (await registry.get('local-content')?.getItem(`talk:${localId}`)) ?? null;
        if (!talk) return talk;
        const { artShape, ...media } = readalong.collectionMedia('talks');
        if (!Object.keys(media).length) return talk;
        return Object.assign(Object.create(Object.getPrototypeOf(talk)), talk, { metadata: { ...(talk.metadata || {}), ...media } });
      }
    });
    checkManifestsOnce(readalong, manifestLogger);
    registry.register(readalong, { category: readalongManifest.capability, provider: readalongManifest.provider });
  }

  // Register the text: source last (plan P12): the phone's Read along library, built
  // from the readalong and singalong sources it looks up in the registry per call.
  // Its warm-up also builds the words-in-the-text index its search answers from (spec 10.5).
  if (registry.get('readalong') || registry.get('singalong')) {
    const textLogger = logger?.child?.({ module: 'text-collections' }) ?? logger;
    registry.register(
      new TextCollectionAdapter({
        registry,
        mediaProgressMemory,
        logger: textLogger,
        editionDefaults,
        textIndex: new TextSearchIndex({
          registry,
          logger: textLogger,
          yieldToLoop,
          heapUsed: () => memoryUsage().heapUsed,
        }),
      }),
      { category: textManifest.capability, provider: textManifest.provider }
    );
  }

}
