/**
 * The Library page (`GET /api/v1/library`, `GET /api/v1/library/shelf/:key`):
 * the household media config's `library` shelves, each tile with its art or a
 * mosaic of its newest covers, an "Other" group for every library no shelf
 * names, and a shelf's contents merged across its sources.
 *
 * A source that is down or slow never breaks an answer: each read has a short
 * deadline, a failure is logged, and the shelf still appears without covers.
 * Covers (and counts) are kept per shelf for about ten minutes, a failure for
 * thirty seconds, so a dead source costs one deadline per half minute at most.
 *
 * What is kept is the household's, read without anyone's content limits; what an
 * answer takes from it is checked for the caller first (`callerContent`). A caller
 * with limits is told no shelf count: it would say how much is hidden. Nor are they told of
 * a shelf with nothing on it they may see, or one that could not be checked.
 *
 * @module content-catalog/application/LibraryService
 */
import {
  OTHER_GROUP_TITLE, LIBRARY_DISCOVERY, readLibraryConfig, shelvesOf, sourceAddress,
  recentAddress, panelAddresses, combinePanelEntries, shelfPanels, pickPanel, mediaLibraryKinds, librariesFromRoot, otherShelves, pickCovers, sortShelfItems,
  holdsOnlyLeaves, sourceAlbum, shelfPage, shelfItemKind,
} from '../domain/library/library.mjs';
import { libraryKindsMap } from '../domain/media/mediaKinds.mjs';

// Covers kept per source: more than a tile shows, so a caller with limits still gets some.
const COVERS_KEPT = 24;
// No limits on anyone: every answer is the household's.
const NO_LIMITS = Object.freeze({ factsOf: () => null, permitted: async (rows) => rows, limited: () => false, unrestricted: (fn) => fn() });

const ART_ROUTE = '/api/v1/static/img/';

function listItems(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.items)) return result.items;
  if (Array.isArray(result?.children)) return result.children;
  return [];
}

function thumbOf(item) {
  const url = item?.thumbnail ?? item?.imageUrl ?? item?.image ?? null;
  return typeof url === 'string' && url ? url : null;
}

/**
 * The songbook a shelf is, when its one source is one songbook (`singalong:hymn`): its tile
 * opens that songbook, an album of numbered songs, and not a shelf of song tiles. Else null.
 */
export function songbookOf(shelf) {
  const from = shelf?.from ?? [];
  return from.length === 1 && /^singalong:[^/:]+$/.test(from[0]) ? from[0] : null;
}

// The text adapter serves a numbered queue and offline metadata for each book.
function poemBook(id) {
  const match = /^(?:readalong:poetry|text:poem)\/([a-zA-Z0-9][a-zA-Z0-9_-]*)$/.exec(id);
  return match ? `text:poem/${match[1]}` : null;
}

/**
 * What a shelf's tile opens in place of the shelf level: its one songbook (`singalong:hymn`), or its one text
 * collection (`text:scripture`, a canon: volumes, then books, then chapters). A text collection's rows say
 * whether each opens or plays only on the text route, so as a plain shelf it showed nothing. Else null.
 */
export function opensOf(shelf) {
  const from = shelf?.from ?? [];
  if (from.length === 1 && /^text:[^/:]+$/.test(from[0])) return from[0];
  return from.length === 1 ? poemBook(from[0]) ?? songbookOf(shelf) : null;
}

export class LibraryService {
  #catalog;
  #listBrowse;
  #readMediaConfig;
  #art;
  #deadline;
  #clock;
  #logger;
  #timeouts;
  #callerContent;
  #ttl;
  #probes = new Map();
  #roots = new Map();
  #merged = new Map();
  #panels = new Map();
  #wholes = new Map();
  #warnedConfig = null;

  /**
   * @param {Object} deps
   * @param {Object} deps.contentCatalog - IContentCatalogGateway
   * @param {Object} deps.listBrowse - ListBrowseService
   * @param {() => Object|null} deps.readMediaConfig - the household media config (read per call)
   * @param {import('./ports/ILibraryArtLocator.mjs').ILibraryArtLocator} [deps.artLocator]
   * @param {{run: Function}} [deps.deadline] - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {Object} [deps.callerContent] - createCallerContent: the current caller's content limits
   * @param {{sourceMs?: number, shelfMs?: number}} [deps.timeouts]
   * @param {{coversMs?: number, failedMs?: number, rootsMs?: number, shelfMs?: number}} [deps.ttl]
   */
  constructor({
    contentCatalog, listBrowse, readMediaConfig, artLocator = null,
    deadline = { run: (work) => work }, clock = () => Date.now(), logger = console,
    callerContent = NO_LIMITS, timeouts = {}, ttl = {},
  }) {
    if (!contentCatalog) throw new Error('LibraryService requires contentCatalog');
    if (!listBrowse) throw new Error('LibraryService requires listBrowse');
    this.#catalog = contentCatalog;
    this.#listBrowse = listBrowse;
    this.#readMediaConfig = typeof readMediaConfig === 'function' ? readMediaConfig : () => null;
    this.#art = artLocator;
    this.#deadline = deadline;
    this.#clock = clock;
    this.#logger = logger;
    this.#callerContent = callerContent;
    this.#timeouts = { sourceMs: 2500, shelfMs: 8000, ...timeouts };
    this.#ttl = { coversMs: 10 * 60_000, failedMs: 30_000, rootsMs: 10 * 60_000, shelfMs: 60_000, ...ttl };
  }

  #config() {
    let media = null;
    let unread = false;
    try { media = this.#readMediaConfig() ?? null; } catch (error) {
      unread = true;
      this.#logger.warn?.('library.config.unread', { error: error?.message });
    }
    const raw = media?.library ?? null;
    const library = readLibraryConfig(raw);
    if (library.problems.length && this.#warnedConfig !== raw) {
      this.#warnedConfig = raw;
      this.#logger.warn?.('library.config.problems', { problems: library.problems });
    }
    const libraryKinds = media?.play_on_demand?.library_kinds ?? null;
    return { library, unread, libraryKinds, kinds: libraryKindsMap(mediaLibraryKinds(media)) };
  }

  #bounded(work, ms, label) {
    return this.#deadline.run(Promise.resolve().then(work), { timeoutMs: ms, message: `${label} timeout after ${ms}ms` });
  }

  /** The items the current caller may see. */
  async #allowed(items) {
    if (!this.#callerContent.limited()) return items;
    const rows = items.map((item) => ({ id: item?.id, facts: this.#callerContent.factsOf(item), item }));
    return (await this.#callerContent.permitted(rows)).map(({ item }) => item);
  }

  /**
   * A cached value, the one in flight, or a fresh read kept for ttl (ok) or failedMs (failed). It is
   * everyone's, so it is read without the caller's limits: pass what is taken from it through #allowed.
   */
  async #cached(map, key, ttlMs, read) {
    const now = this.#clock();
    const hit = map.get(key);
    if (hit?.pending) return hit.pending;
    if (hit && now - hit.at < (hit.ok ? ttlMs : this.#ttl.failedMs)) return hit.value;
    const pending = this.#callerContent.unrestricted(read).then(({ value, ok }) => {
      map.set(key, { at: this.#clock(), value, ok });
      return value;
    });
    map.set(key, { ...(hit ?? {}), pending });
    return pending;
  }

  #resolve(source, localId) {
    // An exact source, or one the catalog reaches by its prefix (talk:, komga:, menu:): the list route resolves
    // both, so a shelf's covers must too (General Conference's tile had none: "no source talk").
    if (this.#catalog.hasSource?.(source)) return { source, localId };
    const resolved = this.#catalog.resolveSource?.(source, localId);
    return resolved?.source ? resolved : null;
  }

  /** One library's newest covers and its size, or a failure. */
  async #probeSource(id) {
    const recent = recentAddress(id);
    const { source, localId } = recent ?? sourceAddress(id);
    const resolution = this.#resolve(source, localId);
    if (!resolution) throw Object.assign(new Error(`no source "${source}"`), { code: 'unknown_source' });
    const ref = `${source}:${localId}`;
    // A readable library can hold thousands: its first page has the covers and the count.
    if ((recent || localId.startsWith('lib:')) && typeof this.#catalog.getListPage === 'function') {
      const page = await this.#catalog.getListPage(resolution, ref, { skip: 0, take: COVERS_KEPT });
      if (page) return { first: page.items, items: page.items.filter(thumbOf), count: Number.isInteger(page.total) ? page.total : null };
    }
    const items = listItems(await this.#catalog.getList(resolution, ref));
    // Reuse the full cover probe. A directory of books opens the text browser
    // unless it has just one book. Loose files must stay visible on the shelf.
    const books = id === 'readalong:poetry' && items.length > 0
      && items.every(item => item?.itemType === 'container' && poemBook(item.id));
    const opens = books ? (items.length === 1 ? poemBook(items[0].id) : 'text:poem') : null;
    return { first: items.slice(0, COVERS_KEPT), items: items.filter(thumbOf).slice(0, COVERS_KEPT), only: books && items.length === 1 ? items[0] : null, count: items.length, opens };
  }

  /** A shelf's covers (newest first, taken in turn from each source) and its size. */
  async #probe(shelf) {
    const { items, count, opens, only } = await this.#probed(shelf);
    const covers = pickCovers(await Promise.all(items.map(async (list) => (await this.#allowed(list)).map(thumbOf))));
    if (!this.#callerContent.limited()) return { covers, count, opens };
    return { covers, count: null, opens: only && !(await this.#allowed([only])).length ? null : opens };
  }

  /**
   * Whether the current caller may be told of a configured shelf: there is something on it they may see,
   * by the check its contents get. One that cannot be checked is not told either. No limits, always.
   */
  async #mayName(shelf) {
    if (!this.#callerContent.limited()) return true;
    const { first } = await this.#probed(shelf);
    if ((await this.#allowed(first.flatMap((items) => items ?? []))).length) return true;
    // Nothing among the first ones: what a longer source holds behind them is read whole, once for everyone.
    for (const [i, id] of shelf.from.entries()) {
      if (first[i]?.length !== COVERS_KEPT) continue;
      const all = await this.#cached(this.#wholes, id, this.#ttl.coversMs, async () => {
        try {
          const { source, localId } = sourceAddress(id);
          return { ok: true, value: listItems(await this.#bounded(
            () => this.#catalog.getList(this.#resolve(source, localId), `${source}:${localId}`), this.#timeouts.shelfMs, `library whole ${id}`)) };
        } catch (error) {
          this.#logger.warn?.('library.source_failed', { shelf: shelf.key, id, error: error?.message, code: error?.code ?? null });
          return { ok: false, value: [] };
        }
      });
      if ((await this.#allowed(all)).length) return true;
    }
    return false;
  }

  #probed(shelf) {
    const key = `${shelf.key}\u0000${shelf.from.join(',')}`;
    return this.#cached(this.#probes, key, this.#ttl.coversMs, async () => {
      const results = await Promise.all(shelf.from.map(async (id) => {
        try {
          return await this.#bounded(() => this.#probeSource(id), this.#timeouts.sourceMs, `library ${id}`);
        } catch (error) {
          this.#logger.warn?.('library.source_failed', { shelf: shelf.key, id, error: error?.message, code: error?.code ?? null });
          return null;
        }
      }));
      const ok = results.every(Boolean);
      const count = ok && results.every((r) => Number.isInteger(r.count))
        ? results.reduce((sum, r) => sum + r.count, 0) : null;
      const opens = results.length === 1 ? results[0]?.opens : null;
      const only = results.length === 1 ? results[0]?.only ?? null : null;
      return { ok, value: { items: ok ? results.map((r) => r.items) : [], first: results.map((r) => r?.first ?? null), count, opens, only } };
    });
  }

  /** Every library the catalog's sources hold, in discovery order, and the sources that could not be read. */
  async #discover() {
    const sources = [
      ...LIBRARY_DISCOVERY.children.filter((source) => this.#catalog.hasSource?.(source)).map((source) => ({ source, mode: 'children' })),
      ...LIBRARY_DISCOVERY.selfCategories.flatMap((category) => this.#catalog.sourcesByCategory?.(category) ?? [])
        .map((source) => ({ source, mode: 'self' })),
    ];
    const lists = await Promise.all(sources.map(({ source, mode }) => {
      if (mode === 'self') return { libraries: [{ id: `${source}:`, title: source, item: null }] };
      return this.#cached(this.#roots, source, this.#ttl.rootsMs, async () => {
        try {
          const resolution = this.#resolve(source, '');
          const items = listItems(await this.#bounded(
            () => this.#catalog.getList(resolution, `${source}:`), this.#timeouts.sourceMs, `library root ${source}`));
          return { ok: true, value: librariesFromRoot(source, items) };
        } catch (error) {
          this.#logger.warn?.('library.discovery_failed', { source, error: error?.message });
          return { ok: false, value: null };
        }
      }).then(async (libraries) => {
        if (!libraries) return { libraries: [], unread: source };
        const allowed = new Set(await this.#allowed(libraries.map(({ item }) => item)));
        return { libraries: libraries.filter(({ item }) => allowed.has(item)) };
      });
    }));
    return { libraries: lists.flatMap((list) => list.libraries), unread: lists.map((list) => list.unread).filter(Boolean) };
  }

  #artUrl(art) {
    if (!art) return null;
    let found = false;
    try { found = Boolean(this.#art?.exists(art)); } catch { found = false; }
    return found ? `${ART_ROUTE}${art}` : null;
  }

  async #tile(shelf) {
    const art = this.#artUrl(shelf.art);
    const { covers, count, opens: directoryTarget } = await this.#probe(shelf);
    const opens = opensOf(shelf) ?? directoryTarget;
    return {
      key: shelf.key, title: shelf.title, word: shelf.word, kind: shelf.kind, art,
      covers: art ? [] : covers,
      from: shelf.from,
      ...(Number.isInteger(count) ? { count } : {}),
      ...(opens ? { opens } : {}),
    };
  }

  /**
   * The Library page.
   * @param {{surface?: string}} [opts] - the asking surface. `phone` gets no shelf of pages only: it cannot open one
   * @returns {Promise<{groups: Array<{title: string, shelves: Object[]}>}>}
   */
  async overview({ surface = null } = {}) {
    const { library, libraryKinds } = this.#config();
    const others = otherShelves((await this.#discover()).libraries, library, libraryKinds);
    const opensHere = (shelf) => surface !== 'phone' || !shelf.from.every((id) => id.startsWith('komga:'));
    const groups = [...library.groups, ...(others.length ? [{ title: OTHER_GROUP_TITLE, shelves: others }] : [])]
      .map((group) => ({ ...group, shelves: group.shelves.filter(opensHere) })).filter((group) => group.shelves.length);
    const answered = (await Promise.all(groups.map(async (group) => ({
      title: group.title,
      shelves: (await Promise.all(group.shelves.map(async (shelf) => ((await this.#mayName(shelf)) ? this.#tile(shelf) : null)))).filter(Boolean),
    })))).filter((group) => group.shelves.length);
    this.#logger.info?.('library.overview', {
      surface, groups: answered.length, shelves: answered.reduce((n, g) => n + g.shelves.length, 0), other: others.length,
    });
    return { groups: answered };
  }

  /**
   * A shelf by key: a configured one, or an Other library (its key is its content id). `unreachable`: what would say
   * whether there is one could not be read (the settings, or that source).
   */
  async #findShelf(key) {
    const { library, unread, libraryKinds } = this.#config();
    const configured = shelvesOf(library).find((shelf) => shelf.key === key);
    if (configured) return { shelf: configured };
    if (unread) return { unreachable: { source: null } };
    if (!key.includes(':')) return {};
    const found = await this.#discover();
    const shelf = otherShelves(found.libraries, library, libraryKinds).find((other) => other.key === key);
    const source = key.slice(0, key.indexOf(':'));
    return shelf ? { shelf } : found.unread.includes(source) ? { unreachable: { source } } : {};
  }

  /** The kind an item on this shelf takes (its own label or declared kind first). */
  itemKind(item, shelf) {
    return shelfItemKind(item, this.#config().kinds, shelf?.kind ?? null);
  }

  async #browseWhole(shelf, id, viewer) {
    const { source, localId } = sourceAddress(id);
    const result = await this.#bounded(
      () => this.#listBrowse.browse({ source, localId, modifiers: {}, page: null, viewer }),
      this.#timeouts.shelfMs, `library shelf ${id}`);
    if (result?.kind !== 'found') throw Object.assign(new Error(`${id} is not a list (${result?.kind})`), { code: result?.kind });
    return result.items;
  }

  /** One panel list of one source, whole: its items and the title the source gives it. */
  async #readPanelList(shelf, source, localId, viewer) {
    const result = await this.#bounded(
      () => this.#listBrowse.browse({ source, localId, modifiers: {}, page: null, viewer }),
      this.#timeouts.shelfMs, `library panel ${source}:${localId}`);
    if (result?.kind !== 'found') throw Object.assign(new Error(`${localId} is not a list (${result?.kind})`), { code: result?.kind });
    const items = result.items.filter((item) => item?.itemType === 'container');
    return { items, sourceTitle: result.containerInfo?.title ?? null };
  }

  /**
   * The panel lists of a shelf drawn from Plex sections: each section's
   * collections (in `from` order, Plex's order), genres and decades (openable
   * containers that list the section's items). Null for a shelf with no Plex
   * section. A list that fails is logged and left empty; kept a minute.
   * @returns {Promise<{collections: Object[], genres: Object[], decades: Object[]}|null>}
   */
  async #panelLists(shelf, viewer) {
    const sources = shelf.from.map(panelAddresses).filter(Boolean);
    if (!sources.length) return null;
    const kept = await this.#cached(this.#panels, `${shelf.key}\u0000${shelf.from.join(',')}`, this.#ttl.shelfMs, async () => {
      let ok = true;
      const read = (address, panel) => this.#readPanelList(shelf, address.source, address[panel], viewer).catch((error) => {
        ok = false;
        this.#logger.warn?.('library.panel_failed', { shelf: shelf.key, panel, localId: address[panel], error: error?.message, code: error?.code ?? null });
        return { items: [], sourceTitle: null };
      });
      const lists = await Promise.all(sources.map(async (address) => {
        const [collections, genres, decades] = await Promise.all(['collections', 'genres', 'decades'].map((panel) => read(address, panel)));
        return { collections, genres, decades };
      }));
      return { ok, value: lists };
    });
    const lists = await Promise.all(kept.map(async (list) => Object.fromEntries(await Promise.all(Object.entries(list)
      .map(async ([panel, { items, sourceTitle }]) => [panel, { items: await this.#allowed(items), sourceTitle }])))));
    return {
      collections: lists.flatMap((list) => list.collections.items),
      genres: combinePanelEntries(lists.map((list) => list.genres), 'asc'),
      decades: combinePanelEntries(lists.map((list) => list.decades), 'desc'),
    };
  }

  /**
   * A shelf's contents.
   * - A shelf drawn from Plex sections answers `panels` ({key, title, count}:
   *   collections, all, genres, decades; empty ones left out) and the `panel` it
   *   shows: `query.panel` when the shelf has it, else the first. A collections,
   *   genres or decades panel answers in the merged form below, paged over that
   *   panel; `all` answers as the shelf always has.
   * - One source: `{mode: 'single', shelf, source, localId, browseResult, page}`, answered as
   *   the list route answers that id.
   * - Several: `{mode: 'merged', shelf, items, total, page, unavailable}` — every source's
   *   items as one list by title, one page of it; a source that failed is named in
   *   `unavailable` and left out. When the sources hold only leaves (songbooks), the
   *   items are the sources themselves as albums, in `from` order; opening one lists
   *   its songs.
   * Null when no shelf has the key; `{mode: 'unreachable', source}` when nobody can say, because the source (or, with
   * a null source, the settings) could not be read.
   * @param {string} key
   * @param {{query?: Object, viewer?: Object|null}} [opts]
   */
  async shelf(key, { query = {}, viewer = null } = {}) {
    const { shelf, unreachable } = await this.#findShelf(String(key ?? ''));
    if (unreachable) return { mode: 'unreachable', ...unreachable };
    if (!shelf) return null;
    const page = shelfPage(query);
    const lists = await this.#panelLists(shelf, viewer);
    let panelled = {};
    if (lists) {
      const { count } = await this.#probe(shelf);
      const panels = shelfPanels({
        title: shelf.title, allCount: count, ...lists,
        only: shelf.panels ?? null, titles: shelf.panelTitles ?? null, levels: shelf.levels ?? null,
      });
      const panel = pickPanel(panels, query.panel);
      panelled = { panels, panel };
      if (panel !== 'all') {
        const list = lists[panel];
        return {
          mode: 'merged', shelf, items: list.slice(page.skip, page.skip + page.take),
          total: list.length, page, unavailable: [], ...panelled,
        };
      }
    }
    if (shelf.from.length === 1) {
      const [id] = shelf.from;
      const { source, localId } = sourceAddress(id);
      try {
        const browseResult = await this.#bounded(
          () => this.#listBrowse.browse({ source, localId, modifiers: {}, page: { skip: page.skip, take: page.take }, viewer }),
          this.#timeouts.shelfMs, `library shelf ${id}`);
        if (browseResult?.kind !== 'found') throw Object.assign(new Error(`${id} is not a list (${browseResult?.kind})`), { code: browseResult?.kind });
        return { mode: 'single', shelf, source, localId, browseResult, page, ...panelled };
      } catch (error) {
        this.#logger.warn?.('library.shelf_source_failed', { shelf: shelf.key, id, error: error?.message, code: error?.code ?? null });
        return { mode: 'merged', shelf, items: [], total: 0, page, unavailable: [id], ...panelled };
      }
    }
    const merged = await this.#cached(this.#merged, `${shelf.key}\u0000${shelf.from.join(',')}`, this.#ttl.shelfMs, async () => {
      const unavailable = [];
      const sourceLists = await Promise.all(shelf.from.map(async (id) => {
        try {
          return await this.#browseWhole(shelf, id, viewer);
        } catch (error) {
          this.#logger.warn?.('library.shelf_source_failed', { shelf: shelf.key, id, error: error?.message, code: error?.code ?? null });
          unavailable.push(id);
          return [];
        }
      }));
      // Songbooks only: their sources become albums. Another shelf of single items (Books: each
      // source a library of books) lists the items; as albums it showed one entry named by its id.
      const songbooks = shelf.from.every((id) => /^singalong:[^/:]+$/.test(id)) && holdsOnlyLeaves(sourceLists);
      const lists = songbooks ? sourceLists : [sortShelfItems(sourceLists.flat())];
      return { ok: unavailable.length === 0, value: { songbooks, lists, unavailable: shelf.from.filter((id) => unavailable.includes(id)) } };
    });
    const allowed = await Promise.all(merged.lists.map((list) => this.#allowed(list)));
    const items = merged.songbooks
      ? shelf.from.flatMap((id, i) => (allowed[i].length ? [sourceAlbum(id, allowed[i])] : [])) : allowed[0];
    return {
      mode: 'merged', shelf,
      items: items.slice(page.skip, page.skip + page.take),
      total: items.length, page, unavailable: merged.unavailable, ...panelled,
    };
  }
}

export default LibraryService;
