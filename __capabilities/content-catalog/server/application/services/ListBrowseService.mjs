import { parseListOrder, listOrderFor, orderItems, LIST_ORDERS, LIST_ORDER_LABELS } from '../../domain/value-objects/ListOrder.mjs';

/** Resolve and prepare a list browse operation without exposing source adapters to HTTP. */
export class ListBrowseService {
  constructor({ contentCatalog, contentIdResolver, contentQueryService = null, menuMemory = null, random = Math.random, logger = console }) {
    if (!contentCatalog?.getList) throw new Error('ListBrowseService requires contentCatalog');
    this.contentCatalog = contentCatalog;
    this.contentIdResolver = contentIdResolver;
    this.contentQueryService = contentQueryService;
    this.menuMemory = menuMemory;
    this.random = random;
    this.logger = logger;
  }

  capabilitiesFor(item) {
    const resolved = this.contentCatalog.resolve(item.id);
    return resolved ? this.contentCatalog.capabilities(item, resolved) : undefined;
  }

  async pianoCourseTiles(key) {
    const source = this.contentCatalog.resolveSource('plex', key);
    if (source?.source !== 'plex' || source.localId !== key) return null;
    const id = 'plex:' + key;
    const container = await this.contentCatalog.getItem(source, id);
    const info = await this.contentCatalog.getContainerInfo(source, id);
    if (!container || typeof container.title !== 'string') return null;
    if (['show', 'season', 'playlist'].includes(info?.type)) {
      return { title: container.title, items: [{ id, title: container.title, type: 'show' }] };
    }
    if (info?.type !== 'collection') return null;
    const list = await this.contentCatalog.getList(source, id);
    const items = Array.isArray(list) ? list : list?.items ?? list?.children ?? [];
    return { title: container.title, items: items
      .filter(item => /^plex:[1-9]\d*$/.test(item.id) && typeof item.title === 'string'
        && ['show', 'season', 'playlist'].includes(item.metadata?.type))
      .map(item => ({ id: item.id, title: item.title, type: item.metadata.type })) };
  }

  getSourceNames() {
    return this.contentCatalog.sourceNames();
  }

  /**
   * @param {{ skip: number, take: number }|null} [args.page] - When set and nothing
   *   needs the whole container (no shuffle / recent_on_top / playable /
   *   launchable), the source is asked for just that window. A `paged` result
   *   carries the source's `total`; otherwise the caller slices `items` itself.
   * @param {string|null} [args.sort] - the order asked (`?sort=`: year, newest, title, added, rating). A
   *   collection reads by year when none is asked (listOrderFor); an ordered list is read
   *   whole and ordered here, whatever its source. The answer says the order it used.
   */
  async browse({ source, localId, modifiers, page = null, viewer = null, participantLaunchVersion = null, sort = null }) {
    const resolved = this.contentIdResolver.resolve(`${source}:${localId}`);
    const resolvedLocalId = resolved?.localId ?? localId;
    const resolvedSource = resolved?.source ?? source;

    if (!resolved) {
      const categorySources = !localId ? this.contentCatalog.sourcesByCategory(source) : [];
      if (categorySources.length === 0) return { kind: 'unknown_source' };
      const lists = await Promise.all(categorySources.map(async (categorySource) => {
        try {
          const address = this.contentCatalog.resolveSource(categorySource, '');
          const result = await this.contentCatalog.getList(address, `${categorySource}:`);
          if (Array.isArray(result)) return result;
          return result?.items || result?.children || [];
        } catch (error) {
          this.logger.warn?.('list.category_source_failed', {
            category: source,
            source: categorySource,
            error: error.message,
          });
          return [];
        }
      }));
      const items = lists.flat();
      this.logger.info?.('list.category_fallback', {
        category: source,
        sources: categorySources,
        itemCount: items.length,
      });
      return { kind: 'category', items };
    }

    const resolvedViaPrefix = resolvedSource !== source;
    const compoundId = resolvedViaPrefix ? resolvedLocalId : `${source}:${resolvedLocalId}`;
    let items;
    let sourceResult = null;
    let pagedTotal = null;
    // What the container is decides its order (a collection: by year), so it is read first.
    const containerInfo = await this.contentCatalog.getItem(resolved, compoundId);
    const info = await this.contentCatalog.getContainerInfo(resolved, compoundId);
    const order = modifiers.shuffle || modifiers.recent_on_top ? null : listOrderFor(parseListOrder(sort), info);
    const pageAtSource = page && !order && !modifiers.shuffle && !modifiers.recent_on_top
      && !modifiers.launchable && !modifiers.playable
      && typeof this.contentCatalog.getListPage === 'function';
    const sourcePage = pageAtSource
      ? await this.contentCatalog.getListPage(resolved, compoundId, page)
      : null;
    if (sourcePage) {
      items = sourcePage.items;
      pagedTotal = sourcePage.total;
    } else if (modifiers.launchable) {
      items = await this.contentCatalog.resolveLaunchables(resolved, compoundId);
      if (items === null) return { kind: 'unsupported_launchable' };
    } else if (modifiers.playable) {
      items = await this.contentCatalog.resolvePlayables(resolved, compoundId);
      if (items === null) return { kind: 'unsupported_playable' };
    } else {
      const result = await this.contentCatalog.getList(resolved, compoundId, {viewer, participantLaunchVersion});
      sourceResult = Array.isArray(result) ? null : result;
      if (Array.isArray(result)) items = result;
      else if (Array.isArray(result?.children)) items = result.children;
      else if (Array.isArray(result?.items)) items = result.items;
      else items = [];
    }

    if (this.contentQueryService) {
      const enriched = await this.contentQueryService.enrichWithWatchState(items, source, compoundId);
      items = enriched.map((item) => ({
        ...item,
        // `label` is a getter on Item (over `_label`), so the spread drops it and the
        // tile fell back to the title: a renamed agenda item kept the name it was copied from.
        ...(item.label != null ? { label: item.label } : {}),
        watchProgress: item.percent ?? null,
        watchSeconds: item.playhead ?? null,
        watchedDate: item.lastPlayed ?? null,
      }));
      items = await this.#withSeasonProgress(items, source, compoundId);
    }

    const hasFixedOrder = sourceResult?.fixedOrder || items.some((item) => item.metadata?.fixedOrder);
    if (modifiers.shuffle && !hasFixedOrder) items = shuffle([...items], this.random);
    if (modifiers.recent_on_top && !hasFixedOrder) {
      const values = this.menuMemory?.getAll?.() || {};
      items = [...items].sort((a, b) => (values[getMenuMemoryKey(b)] || 0) - (values[getMenuMemoryKey(a)] || 0));
    }
    const ordered = order && !hasFixedOrder ? order : null;
    if (ordered) items = orderItems(items, ordered);

    return {
      kind: 'found', items, containerInfo, info, compoundId, sourceResult, order: ordered,
      ...(ordered ? { orders: LIST_ORDERS.map((key) => ({ key, title: LIST_ORDER_LABELS[key] })) } : {}),
      ...(pagedTotal !== null ? { paged: true, total: pagedTotal } : {}),
    };
  }

  /**
   * A show's seasons carry the household's progress through each: leafCount,
   * viewedLeafCount, inProgressCount, remainingSeconds (ContentQueryService.
   * childWatchCounts, one count for the whole container). A list with no
   * season in it is left alone; a failed count leaves the seasons as they were.
   */
  async #withSeasonProgress(items, source, compoundId) {
    if (typeof this.contentQueryService?.childWatchCounts !== 'function') return items;
    if (!items.some(isSeason)) return items;
    let counts;
    try {
      counts = await this.contentQueryService.childWatchCounts(source, compoundId);
    } catch (error) {
      this.logger.warn?.('list.season_progress_failed', { source, containerId: compoundId, error: error.message });
      return items;
    }
    if (!counts || Object.keys(counts).length === 0) return items;
    return items.map((item) => {
      const found = isSeason(item) ? counts[item.id] : null;
      return found ? { ...item, ...found } : item;
    });
  }
}

function isSeason(item) {
  return item?.metadata?.type === 'season' && item.itemType === 'container';
}

function getMenuMemoryKey(item) {
  const action = item.actions?.play || item.actions?.queue || item.actions?.list || item.actions?.open
    || item.play || item.queue || item.list || item.open;
  if (!action) return null;
  return Object.values(action)[0] ?? null;
}

function shuffle(items, random) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
  }
  return items;
}

export default ListBrowseService;
