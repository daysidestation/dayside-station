// The Library page: GET /api/v1/library and GET /api/v1/library/shelf/:key.
// See __docs/reference/media/library.md.
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { toListItem, buildListAnswer, describeListResponse } from './list.mjs';

/**
 * @param {Object} config
 * @param {Object} config.libraryService - LibraryService
 * @param {Object} config.listBrowse - ListBrowseService (item capabilities, as the list route uses them)
 * @param {Object|null} [config.mediaDescriber] - MediaDescriber (terms, relations, art)
 * @param {(req: Object) => Promise<Object|null>|Object|null} [config.viewerForRequest]
 * @param {Object} [config.logger]
 * @returns {express.Router}
 */
export function createLibraryRouter(config) {
  const { libraryService, listBrowse, mediaDescriber = null, viewerForRequest = (req) => req.user ?? null, logger = console } = config;
  if (!libraryService) throw new TypeError('createLibraryRouter requires libraryService');
  const router = express.Router();

  /** GET /api/v1/library?surface=phone — the groups of shelves. */
  router.get('/', asyncHandler(async (req, res) => {
    const surface = typeof req.query.surface === 'string' ? req.query.surface : null;
    res.json(await libraryService.overview({ surface }));
  }));

  /**
   * GET /api/v1/library/shelf/:key?panel=&page=&take= — a shelf's contents in the
   * list route's item format. One source answers as /api/v1/list/<that id> does.
   * A Plex-section shelf also answers its `panels` and pages the one `panel` names.
   */
  router.get('/shelf/:key', asyncHandler(async (req, res) => {
    const key = req.params.key;
    const viewer = await viewerForRequest(req);
    const found = await libraryService.shelf(key, { query: req.query, viewer });
    if (!found) return res.status(404).json({ error: `No shelf "${key}"` });
    // What would name it could not be read: never claimed gone.
    if (found.mode === 'unreachable') {
      logger.warn?.('library.shelf_unreachable', { key, source: found.source });
      return res.status(503).json({ error: 'Source could not be reached', code: 'source_unreachable', source: found.source });
    }
    const { shelf, page } = found;
    const itemKind = (item) => libraryService.itemKind(item, shelf);
    // `levels`: the word for each level down from the shelf (L1 its own rows), for the client to
    // carry as it opens deeper ("32 series", "12 albums", "83 songs").
    const shelfFacts = { key: shelf.key, title: shelf.title, word: shelf.word, kind: shelf.kind, from: shelf.from, ...(shelf.levels ? { levels: shelf.levels } : {}) };
    // A Plex-section shelf's panels (collections, all, genres, decades) and the one answered.
    const panelFacts = found.panels ? { panels: found.panels, panel: found.panel } : {};

    if (found.mode === 'single') {
      const { response } = buildListAnswer({
        browseResult: found.browseResult, source: found.source, localId: found.localId, modifiers: {},
        query: { skip: String(page.skip), take: String(page.take) },
        listBrowse, mediaDescriber, itemKind, logger,
      });
      return res.json({ ...response, shelf: shelfFacts, ...panelFacts, page: page.page, take: page.take });
    }

    const response = {
      id: `library:${shelf.key}`,
      title: shelf.title,
      label: shelf.title,
      image: null,
      info: null,
      parents: null,
      total: found.total,
      page: page.page,
      take: page.take,
      shelf: shelfFacts,
      ...panelFacts,
      items: found.items.map((item) => toListItem(item)),
      ...(found.unavailable.length ? { unavailable: found.unavailable } : {}),
    };
    if (mediaDescriber) try {
      describeListResponse(mediaDescriber, response, {
        container: { title: shelf.title, metadata: {} },
        items: found.items, pageItems: found.items, skip: page.skip, total: found.total, itemKind,
      });
    } catch (error) {
      logger.warn?.('library.media_describe_failed', { shelf: shelf.key, error: error?.message });
    }
    logger.info?.('library.shelf', { shelf: shelf.key, panel: found.panel ?? null, total: found.total, page: page.page, take: page.take, unavailable: found.unavailable });
    return res.json(response);
  }));

  return router;
}

export default createLibraryRouter;
