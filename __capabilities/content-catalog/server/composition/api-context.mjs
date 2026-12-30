import { createContentRouter } from "../api/content.mjs";
import { createTextRouter } from "../api/text.mjs";
import { TextService } from "../application/text/TextService.mjs";
import { TextBrowseService } from "../application/text/TextBrowseService.mjs";
import { YamlTextAnchorStore } from "../adapters/persistence/YamlTextAnchorStore.mjs";
import { NullTextAnchorStore } from "../adapters/persistence/NullTextAnchorStore.mjs";
import { createManifestTiming } from "../adapters/text/manifestTiming.mjs";
import { ContentAliasCatalogService } from "../application/services/ContentAliasCatalogService.mjs";
import { RegistryContentCatalogGateway } from "../adapters/RegistryContentCatalogGateway.mjs";
import { ListNameCatalog } from "../adapters/providers/list/ListNameCatalog.mjs";
import { ItemService } from "../application/ItemService.mjs";
import { ContentIdResolver } from "../application/ContentIdResolver.mjs";
import { ContentQueryService } from "../application/ContentQueryService.mjs";
import { LegacyLocalContentService } from "../application/LegacyLocalContentService.mjs";
import { ContentQueryAliasResolver } from "../application/services/ContentQueryAliasResolver.mjs";
import { GenreVocabulary } from "../application/services/GenreVocabulary.mjs";
import { YamlGenreWordsStore } from "../adapters/persistence/YamlGenreWordsStore.mjs";
import { SearchIntentJudge } from "../application/services/SearchIntentJudge.mjs";
import { SiblingsService } from "../application/services/SiblingsService.mjs";
import { isMediaSearchable } from "../application/services/isMediaSearchable.mjs";
import path from "path";
import { ArtShapes } from "../application/ArtShapes.mjs";
import { ImageSizeProbe } from "../adapters/artwork/ImageSizeProbe.mjs";
import { FileArtShapeStore } from "../adapters/artwork/FileArtShapeStore.mjs";
import { allowedWebHosts } from "./webHosts.mjs";
import { ContentDiscoveryService } from "../application/services/ContentDiscoveryService.mjs";
import { ListBrowseService } from "../application/services/ListBrowseService.mjs";
import { LibraryService } from "../application/LibraryService.mjs";
import { FilesystemLibraryArtLocator } from "../adapters/FilesystemLibraryArtLocator.mjs";
import { createLibraryRouter } from "../api/library.mjs";
import { mediaLibraryKinds } from "../domain/library/library.mjs";
import { generatePlaceholderImage } from "#rendering/placeholder/placeholderImage.mjs";
import { NodePromiseDeadline } from "#adapters/scheduling/NodePromiseDeadline.mjs";
import { NodeApplicationScheduler } from "#adapters/scheduling/NodeApplicationScheduler.mjs";
import { LegacyLocalContentRepository } from "../adapters/LegacyLocalContentRepository.mjs";
import { buildBareContentNameMap, CONTENT_SEARCH_BUDGET, LEGACY_CONTENT_ALIASES } from "../application/ContentRuntimePolicy.mjs";

export function createContentQueryContext({ prefixAliases, registry, logger, configService, mediaProgressMemory, searchIntentGateway = null, genreWordsGateway = null }) {
  // Register prefix aliases (e.g., hymn → singalong:hymn) from config
  // This enables the content API to resolve aliased prefixes via registry.resolveFromPrefix()
  if (Object.keys(prefixAliases).length > 0) {
    registry.registerPrefixAliases(prefixAliases);
    logger.debug?.('bootstrap.prefixAliases.registered', { prefixes: Object.keys(prefixAliases) });
  }

  // Scan list directories for bare name resolution (Layer 4a).
  // Priority: menu > program > watchlist (later iterations overwrite).
  const bareNameMap = buildBareContentNameMap(new ListNameCatalog({ listAdapter: registry.get('list') }));

  // Create ContentIdResolver for unified content ID resolution.
  // Prefix aliases (hymn, scripture, etc.) are already registered in the registry
  // via registerPrefixAliases() above — ContentIdResolver Layer 2 resolves them.
  // systemAliases is reserved for future aliases not backed by registry prefixes.
  const contentCatalog = new RegistryContentCatalogGateway({ registry, isSearchable: isMediaSearchable, prefixAliases, logger });
  const contentIdResolver = new ContentIdResolver(contentCatalog, {
    systemAliases: LEGACY_CONTENT_ALIASES,
    householdAliases: {},
    bareNameMap,
  });

  // Create ContentQueryAliasResolver for semantic query prefixes (music:, photos:, etc.)
  const aliasResolver = new ContentQueryAliasResolver({
    contentCatalog,
    loadUserAliases: () => configService.getAppConfig('content', 'aliases'),
    prefixAliases,
  });

  // Create ContentQueryService for unified query interface.
  // Per-adapter search budget: 3s default keeps streamed search snappy; the
  // local YAML/file-scan sources measured slower on this host (2026-07 live
  // samples — abs ~3.3-4.9s, singalong ~4.2-7.2s, readalong ~0.9-5.2s,
  // local-content ~0.7-4.0s, files ~1.6-3.9s) get explicit higher budgets so
  // their legitimate results aren't cut off.
  // Optional: other words for the library's genres, learned in the background and kept.
  // `search.genre_words: false` turns it off; `search.genre_words_model` picks the model.
  const searchConfig = () => configService?.getAppConfig?.('content', 'search') ?? {};
  if (genreWordsGateway && typeof configService?.getHouseholdPath === 'function') {
    registry.get('plex')?.useGenreVocabulary?.(new GenreVocabulary({
      aiGateway: genreWordsGateway,
      store: new YamlGenreWordsStore({ file: `${configService.getHouseholdPath('state/search/genre-words')}.yml` }),
      enabled: () => searchConfig().genre_words !== false,
      model: searchConfig().genre_words_model,
      logger,
    }));
  }

  const deadline = new NodePromiseDeadline();
  const scheduler = new NodeApplicationScheduler();
  const contentQueryService = new ContentQueryService({
    contentCatalog,
    mediaProgressMemory,
    prefixAliases,
    logger,
    aliasResolver,
    deadline,
    // Optional: with no provider, or `search.intent_gateway: false`, the rules alone decide.
    intentJudge: searchIntentGateway ? new SearchIntentJudge({
      decisionGateway: searchIntentGateway,
      deadline,
      enabled: () => searchConfig().intent_gateway !== false,
      logger,
    }) : null,
    wait: (ms) => scheduler.wait(ms),
    ...CONTENT_SEARCH_BUDGET,
    // A text search result's book, conference or collection (metadata.listId, readalong B14).
    textContainerOf: (id) => registry.get('text')?.containerOf?.(id) ?? null,
  });

  // Create SiblingsService for sibling resolution
  const siblingsService = new SiblingsService({ contentCatalog, logger });

  return { contentCatalog, contentIdResolver, aliasResolver, contentQueryService, siblingsService };
}

export function createContentBrowseOperations({ contentCatalog, logger, contentIdResolver, contentQueryService, menuMemory }) {
  const contentDiscovery = new ContentDiscoveryService({ contentCatalog, logger });
  const listBrowse = new ListBrowseService({
    contentCatalog,
    contentIdResolver,
    contentQueryService,
    menuMemory,
    logger,
  });
  const itemService = new ItemService({
    contentCatalog,
    contentQueryService,
    menuMemory,
    logger,
  });
  return { contentDiscovery, listBrowse, itemService };
}

export function createLegacyContentOperations({ registry, dataPath, mediaBasePath, mediaProgressMemory, logger }) {
  const legacyLocalContentService = new LegacyLocalContentService({
    repository: new LegacyLocalContentRepository({
      registry,
      dataPath,
      mediaBasePath,
      mediaProgressMemory,
      generatePlaceholder: generatePlaceholderImage,
      placeholderFontPath: mediaBasePath ? path.join(mediaBasePath, 'fonts/RobotoCondensed-Regular.ttf') : null,
    }),
    logger,
  });

  return { legacyLocalContentService };
}

/**
 * The one measurer of pictures' shapes (`art.shape` on every list answer). It asks this
 * server for the station's own pictures and keeps what it measured in
 * `<data>/system/cache/art-shapes.json`. With no port (a test's app) nothing is measured.
 */
export function createArtShapes({ configService, dataPath, logger }) {
  const port = configService?.getAppPort?.();
  if (!port) return new ArtShapes({ logger });
  const log = logger?.child?.({ module: 'art-shapes' }) ?? logger;
  const probe = new ImageSizeProbe({ ownBaseUrl: `http://localhost:${port}`, allowHosts: () => allowedWebHosts(configService) });
  return new ArtShapes({
    measure: (url) => probe.measure(url),
    ...(dataPath ? { store: new FileArtShapeStore({ file: path.join(dataPath, 'system', 'cache', 'art-shapes.json'), logger: log }) } : {}),
    logger: log,
  });
}

export function createContentQueryRouter({ cacheBasePath, composePresentationUseCase, contentQueryService, contentAccessPolicy, contentDiscovery, updateContentProgress, contentAlternatesService, validateSearchQuery, artShapes, logger, aliasResolver }) {
  return createContentRouter({
        cacheBasePath,
        composePresentationUseCase,
        contentQueryService,
        contentAccessPolicy,
        contentDiscovery,
        updateContentProgress,
        findContentAlternates: contentAlternatesService.findAlternates.bind(contentAlternatesService),
        validateSearchQuery,
        artShapes,
        logger,
        contentAliasCatalog: new ContentAliasCatalogService({ aliases: aliasResolver, discovery: contentDiscovery }),
      });
}

/**
 * The readalong text route (`/api/v1/text`, spec 4.2, 8.2): TextService over the content
 * catalog, anchors in the household tree (`history/text-anchors/...`), lead-in and
 * tail from the collection manifests under `<dataPath>/content`; TextBrowseService for
 * the browse levels of the text: source.
 *
 * @param {object} deps
 * @param {object} deps.contentCatalog the content catalog gateway (createContentQueryContext)
 * @param {object|null} [deps.mediaDescriber] MediaDescriber (terms, relations, art on browse levels)
 * @param {{getHouseholdPath:(rel:string)=>string}} deps.configService household paths for anchors
 * @param {string} deps.dataPath the data root (the content dir is `<dataPath>/content`)
 * @param {object} [deps.logger]
 */
export function createTextApi({ contentCatalog, mediaDescriber = null, configService, dataPath, logger }) {
  const textLogger = logger?.child?.({ module: 'text' }) ?? logger;
  // With no household path there is nowhere to keep anchors: a null store answers no
  // anchors (no warning on every read) and refuses saves (an anchor post answers failed).
  let anchorStore;
  if (typeof configService?.getHouseholdPath === 'function') {
    anchorStore = new YamlTextAnchorStore({ resolvePath: (rel) => `${configService.getHouseholdPath(rel)}.yml` });
  } else {
    anchorStore = new NullTextAnchorStore();
    textLogger?.warn?.('text.anchor.store-unavailable', { reason: 'no household path' });
  }
  const textService = new TextService({
    contentCatalog,
    anchorStore,
    manifestTiming: dataPath ? createManifestTiming(path.join(dataPath, 'content'), { logger: textLogger }) : null,
    logger: textLogger,
  });
  // The Read along library (spec 8.2): levels of the text: source.
  const textBrowse = new TextBrowseService({ contentCatalog, mediaDescriber, logger: textLogger });
  return { textService, textBrowse, textRouter: createTextRouter({ textService, textBrowse, logger: textLogger }) };
}

// The ordered-sequence capability over the content registry ("the next item").
export { ContentSequenceService } from "../application/services/ContentSequenceService.mjs";
// Content Segments admin: the router and its surround sidecar writer, wired by installed composition.
import { createStudyRouter as studyRouter } from '../api/study.mjs';
import { StudyCatalog } from '../application/services/StudyCatalog.mjs';
import { StudyLayoutService } from '../application/services/StudyLayoutService.mjs';
import { DataServiceStudyLayoutRepository } from '../adapters/persistence/DataServiceStudyLayoutRepository.mjs';
import { validateDashboard } from '../../../../shared/contracts/studyDashboard.mjs';

export function createStudyRouter(options) {
  const repository = new DataServiceStudyLayoutRepository(options.dataService);
  return studyRouter({
    ...options,
    catalog: new StudyCatalog(options),
    layoutService: new StudyLayoutService(repository, validateDashboard),
  });
}
export { createAdminContentSegmentsRouter } from "../api/admin/contentSegments.mjs";
export { YamlSurroundSegmentWriter } from "../adapters/persistence/YamlSurroundSegmentWriter.mjs";

/**
 * The Library page (`/api/v1/library`): the media config's `library` shelves
 * (media/library.yml), read per call so a config reload applies. Shelf art is
 * looked up under the media image folder.
 */
export function createLibraryApi({ contentCatalog, listBrowse, mediaDescriber = null, configService, imgBasePath = null, viewerForRequest, logger }) {
  const libraryLogger = logger?.child?.({ module: 'library' }) ?? logger;
  const libraryService = new LibraryService({
    contentCatalog,
    listBrowse,
    readMediaConfig: () => configService?.getHouseholdAppConfig?.(null, 'media') ?? null,
    artLocator: imgBasePath ? new FilesystemLibraryArtLocator({ imgBasePath }) : null,
    deadline: new NodePromiseDeadline(),
    logger: libraryLogger,
  });
  return {
    libraryService,
    libraryRouter: createLibraryRouter({ libraryService, listBrowse, mediaDescriber, viewerForRequest, logger: libraryLogger }),
  };
}

/**
 * A reader of `play_on_demand.library_kinds` with the Library's shelf kinds laid
 * over it, for wiring outside this capability (prewarm's queue service).
 * @param {Object} configService
 * @returns {() => Object|null}
 */
export function libraryKindsReader(configService) {
  return () => mediaLibraryKinds(configService?.getHouseholdAppConfig?.(null, 'media'));
}
