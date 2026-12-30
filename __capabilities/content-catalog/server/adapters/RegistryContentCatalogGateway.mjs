import { resolveFormat } from "../domain/utils/resolveFormat.mjs";
import { isUnopened } from "../domain/queries/unopened.mjs";
import { withMore } from "../domain/queries/incomplete.mjs";
import { IContentCatalogGateway, assertContentCatalogGateway } from "../application/ports/IContentCatalogGateway.mjs";

// Bound on parallel direct-id lookups when several adapters' patterns match.
const MAX_DIRECT_ID_MATCHES = 4;

const PERMANENT_PLAYBACK_FAILURES = new Set(['metadata-missing', 'non-playable-type', 'audio-key-missing']);

function publicResolution(resolved) {
  return resolved?.adapter
    ? { source: resolved.adapter.source || resolved.source, localId: resolved.localId }
    : null;
}

function derivedCapabilities(item, source) {
  if (typeof source?.getCapabilities === 'function') return source.getCapabilities(item) || [];
  const result = [];
  if (item?.mediaUrl) result.push('playable');
  if (item?.thumbnail || item?.imageUrl) result.push('displayable');
  const listable = item?.items || item?.itemType === 'container';
  if (listable) result.push('listable');
  if (listable && typeof source?.resolvePlayables === 'function') result.push('queueable');
  if (item?.contentUrl || item?.format) result.push('readable');
  return result;
}

/**
 * Translate heterogeneous provider sibling records into the stable
 * application-facing sibling shape. Provider aliases belong in this
 * anti-corruption adapter, not in SiblingsService.
 */
function siblingItem(item, sourceOverride = null) {
  const source = sourceOverride || item.source || item.id?.split(':')[0] || null;
  const type = item.metadata?.type || item.type || item.itemType || null;
  const thumbnail = item.thumbnail || item.image || item.imageUrl || null;
  const parentTitle = item.metadata?.parentTitle ?? item.parentTitle ?? null;
  const grandparentTitle = item.metadata?.grandparentTitle ?? item.grandparentTitle ?? null;
  const libraryTitle = item.metadata?.librarySectionTitle ?? item.librarySectionTitle ?? null;
  const childCount = item.metadata?.childCount ?? item.metadata?.leafCount ?? item.childCount ?? null;
  const isContainer = item.itemType === 'container' || item.isContainer || item.metadata?.type === 'container';
  const itemIndex = item.metadata?.itemIndex ?? item.itemIndex ?? item.index ?? null;
  const number = item.metadata?.number ?? null;

  return {
    id: item.id,
    title: item.title,
    source,
    type,
    thumbnail,
    parentTitle,
    grandparentTitle,
    libraryTitle,
    childCount,
    isContainer,
    ...(itemIndex != null && { itemIndex }),
    ...(number != null && { number }),
    // Which recording a songbook's song plays, in the place the list and search answers have it.
    ...(item.metadata?.recording && { metadata: { recording: item.metadata.recording } }),
    ...(item.group && { group: item.group })
  };
}

/** Anti-corruption adapter around ContentSourceRegistry and its source plugins. */
/** A source's definite "no such item": not found, or an id that cannot name one. */
function isNotFoundError(error) {
  if (error?.code === 'not_found' || error?.code === 'invalid_id') return true;
  return error?.status === 404 || error?.statusCode === 404 || error?.response?.status === 404;
}

/** What `read` answers, or `gone` when the source says that there is no such thing. Any other failure throws. */
async function unlessGone(read, gone) {
  try {
    return await read();
  } catch (error) {
    if (isNotFoundError(error)) return gone;
    throw error;
  }
}

export class RegistryContentCatalogGateway extends IContentCatalogGateway {
  #openTitles = null;

  constructor({ registry, isSearchable = null, prefixAliases = {}, logger = console }) {
    super();
    if (!registry) throw new Error('RegistryContentCatalogGateway requires registry');
    this.registry = registry;
    this.isSearchable = isSearchable;
    this.prefixAliases = prefixAliases;
    this.logger = logger;
    assertContentCatalogGateway(this);
  }

  resolve(contentId) { return publicResolution(this.registry.resolve?.(contentId)); }

  /** Provider-neutral playback routing reference; never leaks the adapter itself. */
  playbackSourceReference(contentId) { return publicResolution(this.registry.resolve?.(contentId)); }

  resolveSource(source, localId = '') {
    const exact = this.registry.get(source);
    if (exact) return { source, localId };
    return publicResolution(this.registry.resolveFromPrefix?.(source, localId));
  }

  hasSource(source) { return Boolean(this.registry.get(source)); }
  sourceNames() { return this.registry.list?.() || [...(this.registry.adapters?.keys?.() || [])]; }
  categories() { return this.registry.getCategories?.() || []; }
  providers() { return this.registry.getProviders?.() || []; }
  sourcesFor(selector) { return (this.registry.resolveSource?.(selector) || []).map((source) => source.source); }
  sourcesByCategory(category) { return (this.registry.getByCategory?.(category) || []).map((source) => source.source); }

  /**
   * Resolve a query selector without exposing registry entries to the application.
   * Explicit kinds preserve alias configuration semantics; auto preserves the
   * historical exact-source, provider, category precedence.
   */
  resolveQueryScope(selector, kind = 'auto') {
    const exact = () => this.registry.get(selector) ? [selector] : [];
    const provider = () => (this.registry.getByProvider?.(selector) || []).map((source) => source.source);
    const category = () => (this.registry.getByCategory?.(selector) || []).map((source) => source.source);

    if (kind === 'source') return { kind: 'source', sources: exact() };
    if (kind === 'provider') return { kind: 'provider', sources: provider() };
    if (kind === 'category') return { kind: 'category', sources: category() };

    const sourceMatches = exact();
    if (sourceMatches.length > 0) return { kind: 'source', sources: sourceMatches };
    const providerMatches = provider();
    if (providerMatches.length > 0) return { kind: 'provider', sources: providerMatches };
    const categoryMatches = category();
    if (categoryMatches.length > 0) return { kind: 'category', sources: categoryMatches };
    return { kind: null, sources: [] };
  }

  parseDirectReference(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    const explicit = trimmed.match(/^([a-z]+):(.+)$/i);
    if (explicit) {
      const prefix = explicit[1].toLowerCase();
      const localId = explicit[2];
      const legacy = this.prefixAliases[prefix];
      if (legacy) {
        const [source, category] = legacy.split(':');
        return { source, id: `${category}/${localId}` };
      }
      return { source: prefix, id: localId };
    }
    return this.parseDirectReferences(trimmed)[0] ?? null;
  }

  /**
   * Every direct-id reading of `text`. An explicit `source:id` (or legacy
   * prefix) is one reading. Otherwise each pattern declared by a registered
   * adapter (registry.getDirectIdPatterns) that matches the whole text yields
   * one, ordered by declared priority then adapter registration order, capped
   * at MAX_DIRECT_ID_MATCHES. No adapter declares patterns -> [].
   * @returns {Array<{source: string, id: string}>}
   */
  parseDirectReferences(text) {
    if (!text || typeof text !== 'string') return [];
    const trimmed = text.trim();
    if (/^([a-z]+):(.+)$/i.test(trimmed)) {
      const explicit = this.parseDirectReference(trimmed);
      return explicit ? [explicit] : [];
    }
    const out = [];
    const seen = new Set();
    for (const { source, pattern, toId } of this.registry.getDirectIdPatterns?.() ?? []) {
      const m = trimmed.match(pattern);
      if (!m) continue;
      let id;
      try { id = String(toId(m) ?? ''); } catch { continue; }
      if (id.startsWith(`${source}:`)) id = id.slice(source.length + 1);
      if (!id) continue;
      const key = `${source}|${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ source, id });
      if (out.length >= MAX_DIRECT_ID_MATCHES) break;
    }
    return out;
  }

  #source(resolution) {
    if (!resolution) return null;
    return this.registry.get(resolution.source)
      || this.registry.resolveFromPrefix?.(resolution.source, resolution.localId)?.adapter
      || null;
  }

  /**
   * @param {{inheritKind?: boolean}} [options] - passed through only when given.
   *   `inheritKind: false` answers the item without reading its parent for its kind.
   *   `strict: true`: null only for no such item, as far as the source can tell; a failure throws.
   */
  async getItem(resolution, contentRef = null, options) {
    const source = this.#source(resolution);
    if (typeof source?.getItem !== 'function') return null;
    const ref = contentRef ?? resolution.localId;
    if (options?.strict) return unlessGone(() => source.getItem(ref, options), null);
    return options === undefined ? source.getItem(ref) : source.getItem(ref, options);
  }

  /**
   * An item and whether its source has it: { item, presence }, presence one of
   * found | missing | unreachable. Only a definite "no such item" is missing: a
   * not_found/404 error, or null from a source that declares `reportsMissing`
   * (it answers null only for an item it does not have, and throws when it
   * cannot be reached; it is asked with `{ strict: true }`). Any other failure,
   * or null from a source that cannot tell the two apart, is unreachable.
   * `options` go to the source as getItem's do.
   */
  async findItem(resolution, contentRef = null, options = undefined) {
    const source = this.#source(resolution);
    if (typeof source?.getItem !== 'function') return { item: null, presence: 'unreachable' };
    const ref = contentRef ?? resolution.localId;
    const reportsMissing = source.reportsMissing === true;
    try {
      const item = await (reportsMissing ? source.getItem(ref, { ...options, strict: true })
        : options === undefined ? source.getItem(ref) : source.getItem(ref, options));
      if (item) return { item, presence: 'found' };
      return { item: null, presence: reportsMissing ? 'missing' : 'unreachable' };
    } catch (error) {
      if (isNotFoundError(error)) return { item: null, presence: 'missing' };
      this.logger?.warn?.('content.item.unreachable', {
        source: resolution?.source, ref, code: error?.code ?? null, status: error?.status ?? null,
      });
      return { item: null, presence: 'unreachable' };
    }
  }

  async getMetadata(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.getMetadata !== 'function') return null;
    return source.getMetadata(contentRef ?? resolution.localId);
  }

  async getThumbnailUrl(resolution) {
    const source = this.#source(resolution);
    return typeof source?.getThumbnailUrl === 'function' ? source.getThumbnailUrl(resolution.localId) : null;
  }

  capabilities(item, resolution) { return derivedCapabilities(item, this.#source(resolution)); }
  async participantActionDescriptor(item, resolution, action) {
    const source=this.#source(resolution);
    return typeof source?.describeParticipantAction === 'function' ? source.describeParticipantAction(item,action) : null;
  }
  supports(resolution, capability) { return typeof this.#source(resolution)?.[capability] === 'function'; }

  /** A paged item's page manifest, or null when the source has none to give. Source errors pass through. */
  async pageManifest(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.getPageManifest !== 'function') return null;
    return source.getPageManifest(contentRef ?? resolution.localId);
  }

  describeItem(item, resolution, session = null, quality = {}) {
    const source = this.#source(resolution);
    return {
      format: resolveFormat(item, source),
      source: source?.source || resolution?.source || null,
      clientIdentifier: typeof source?.resolveClientIdentifier === 'function'
        ? source.resolveClientIdentifier(session)
        : null,
      ...source?.describePlayback?.(item, quality),
    };
  }

  async getList(resolution, contentRef = null, context = undefined) {
    const source = this.#source(resolution);
    if (typeof source?.getList !== 'function') return [];
    const ref = contentRef ?? resolution.localId;
    return source.acceptsListContext === true ? source.getList(ref, context) : source.getList(ref);
  }

  /**
   * getList for a caller that must not take "could not be read" for "nothing in it": throws when the source cannot be
   * read, null when it has no such list. A source whose getList answers [] on a failure declares `reportsListFailure`
   * and is asked with `{ strict: true }`.
   */
  async readList(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.getList !== 'function') return null;
    const ref = contentRef ?? resolution.localId;
    if (source.reportsListFailure !== true) return (await source.getList(ref)) ?? null;
    return unlessGone(() => source.getList(ref, { strict: true }), null);
  }

  async getListPage(resolution, contentRef = null, page) {
    const source = this.#source(resolution);
    if (typeof source?.getListPage !== 'function') return null;
    return source.getListPage(contentRef ?? resolution.localId, page);
  }

  /** Every leaf under a container in one source read, or null when the source cannot. */
  async getContainerLeaves(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.getContainerLeaves !== 'function') return null;
    return source.getContainerLeaves(contentRef ?? resolution.localId);
  }

  /**
   * What a title or container plays, in order; null from a source that plays nothing.
   * @param {{strict?: boolean}} [options] - `strict`: for a caller that must not take "could not be read" for "nothing
   *   plays". It throws when nothing could be read; what is only a part has `incomplete`. A source that declares
   *   `reportsListFailure` is asked with it, any other answers as always
   * @param {boolean} [options.opened] - for a caller that cannot open a title of a query on its turn: each is opened to
   *   the part that plays, by the rule of a play. What could not be is left out and counted in `incomplete`
   * @param {number} [options.withinMs] - with `opened`: how long the caller waits; none said: as long as it takes
   */
  async resolvePlayables(resolution, contentRef = null, { strict = false, opened = false, withinMs } = {}) {
    const since = this.#openTitles?.now();
    const playables = await this.#playables(resolution, contentRef, strict);
    if (!opened || !Array.isArray(playables) || !playables.some(isUnopened)) return playables;
    const { items, left, failed } = this.#openTitles
      ? await this.#openTitles.open(playables, { since, withinMs, opening: [`${resolution.source}:${resolution.localId}`] })
      : { items: playables.filter((item) => !isUnopened(item)), left: 0, failed: playables.filter(isUnopened).length };
    // What a source says of its list as a whole is on the list itself.
    const said = Object.fromEntries(Object.entries(playables).filter(([key]) => !/^\d+$/.test(key)));
    const incomplete = withMore(said.incomplete, { late: left, failed });
    return Object.assign([...items], said, incomplete && { incomplete });
  }

  /** Who opens the titles of a query for `opened`: it plays from this catalog, so it is made after it. */
  opensTitlesWith(openTitles) { this.#openTitles = openTitles; }

  async #playables(resolution, contentRef, strict) {
    const source = this.#source(resolution);
    if (typeof source?.resolvePlayables !== 'function') return null;
    const ref = contentRef ?? resolution.localId;
    if (!strict) return source.resolvePlayables(ref);
    return unlessGone(() => (source.reportsListFailure === true ? source.resolvePlayables(ref, { strict }) : source.resolvePlayables(ref)), []);
  }

  /** A source that plays only some of its types, or none, says so itself: `plays(type)`. */
  plays(resolution, type = null) {
    const source = this.#source(resolution);
    return typeof source?.resolvePlayables === 'function' && source.plays?.(type) !== false;
  }

  audioListSources() {
    return this.sourceNames().flatMap(name => this.registry.get(name)?.audioListSources?.() ?? []);
  }

  async findAudioListItem(resolution, contentRef, firstMatch) {
    return this.#source(resolution)?.findAudioListItem?.(contentRef, firstMatch);
  }

  async audioListPage(resolution, page) {
    return this.#source(resolution)?.audioListPage?.(page) ?? null;
  }

  /** The item's announced quality options; a source without the hook offers only 'auto'. */
  async qualityOptions(item, resolution) {
    const options = await this.#source(resolution)?.qualityOptions?.(item, resolution);
    return Array.isArray(options) && options.length ? options : [{ id: 'auto' }];
  }

  async audioRendition(item) {
    const resolution = this.resolve(item.id);
    const source = resolution && this.#source(resolution);
    return source?.audioRendition?.(item) ?? null;
  }

  async resolveLaunchables(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.resolveLaunchables !== 'function') return null;
    return source.resolveLaunchables(contentRef ?? resolution.localId);
  }

  async getContainerInfo(resolution, contentRef = null) {
    const source = this.#source(resolution);
    return typeof source?.getContainerInfo === 'function'
      ? source.getContainerInfo(contentRef ?? resolution.localId)
      : null;
  }

  async resolveSiblings(resolution, contentRef = null) {
    const source = this.#source(resolution);
    if (typeof source?.resolveSiblings !== 'function') return null;
    const result = await source.resolveSiblings(contentRef ?? resolution.localId);
    if (result === null) return null;
    return {
      ...result,
      items: (result.items || []).map((item) => siblingItem(item, result.sourceOverride))
    };
  }

  usesSourceProgress(resolution) {
    return this.#source(resolution)?.progressByLibrary === true;
  }

  progressIdentity(resolution) {
    return this.#source(resolution)?.progressIdentity || resolution?.source;
  }

  async progressNamespace(resolution, contentRef = null) {
    const source = this.#source(resolution);
    return typeof source?.getStoragePath === 'function'
      ? source.getStoragePath(contentRef ?? resolution.localId)
      : this.progressIdentity(resolution);
  }

  async listNamespace(listId) {
    const source = this.registry.adapters?.get?.('watchlist') || this.registry.get?.('watchlist');
    return typeof source?.getListNamespace === 'function' ? source.getListNamespace(listId) : null;
  }

  async playbackManifest(sourceName, id, options) {
    const source = this.registry.get(sourceName);
    if (!source) return { kind: 'unconfigured' };
    if (typeof source.getMediaUrl !== 'function') return { kind: 'unsupported' };
    const result = await source.getMediaUrl(id, options);
    return result?.url ? { kind: 'found', url: result.url } : { kind: 'not_found', reason: result?.reason };
  }

  /**
   * Whether a ref's source can prepare playback at all, answered from the
   * source alone, before any queue is resolved. A load decides from this to
   * skip the prewarm instead of resolving a queue only to be told `unsupported`
   * (2026-12-11: 5.3 s of yt-dlp before a YouTube move was sent).
   * @returns {{supported: true} | {supported: false, reason: string}}
   */
  playbackPreparation(resolution) {
    const source = this.#source(resolution);
    // `not plex` is a retained public compatibility value. Keep that legacy
    // provider vocabulary at the adapter edge; application orchestration only
    // propagates the reason supplied by its semantic content port.
    return typeof source?.loadMediaUrl === 'function'
      ? { supported: true }
      : { supported: false, reason: 'not plex' };
  }

  async preparePlayback(resolution, item, options) {
    const preparation = this.playbackPreparation(resolution);
    if (!preparation.supported) return { kind: 'unsupported', reason: preparation.reason };
    const source = this.#source(resolution);
    const result = await source.loadMediaUrl(item, options);
    if (result?.url) return { kind: 'ready', url: result.url };
    const reason = result?.reason ?? 'loadMediaUrl returned null';
    return { kind: 'failed', reason, permanent: PERMANENT_PLAYBACK_FAILURES.has(reason) };
  }

  searchCapabilities(sourceName) {
    return this.registry.get(sourceName)?.getSearchCapabilities?.() ?? { canonical: [], specific: [] };
  }

  queryMappings(sourceName) { return this.registry.get(sourceName)?.getQueryMappings?.() ?? {}; }
  containerAliases(sourceName) { return this.registry.get(sourceName)?.getContainerAliases?.() ?? {}; }
  containerType(resolution, contentRef = null) {
    const source = this.#source(resolution);
    return typeof source?.getContainerType === 'function'
      ? source.getContainerType(contentRef ?? resolution.localId)
      : 'watchlist';
  }
  isSourceSearchable(sourceName) {
    const source = this.registry.get(sourceName);
    return this.isSearchable ? this.isSearchable(source) : typeof source?.search === 'function';
  }
  /**
   * @param {string} sourceName
   * @param {Object} query
   * @param {{ signal?: AbortSignal, onPartial?: (result: {items: Array}) => void }} [options]
   *   Passed through only when given; an adapter that ignores it still works.
   */
  async search(sourceName, query, options) {
    const source = this.registry.get(sourceName);
    return options === undefined ? source.search(query) : source.search(query, options);
  }
  /** Sources that can build their search index ahead of the first search. */
  searchPreparableSources() {
    return this.sourceNames().filter((name) => typeof this.registry.get(name)?.prepareSearch === 'function');
  }
  async prepareSearch(sourceName) { return this.registry.get(sourceName).prepareSearch(); }
  async listSource(sourceName, query) { return this.registry.get(sourceName).getList(query); }

  async findAlternates(contentId) {
    const resolved = this.registry.resolve?.(contentId);
    const source = resolved?.adapter;
    if (typeof source?.resolveFilePath !== 'function') return [];
    const filePath = source.resolveFilePath(resolved.localId);
    if (!filePath) return [];
    const alternates = [];
    for (const sourceName of this.sourceNames()) {
      const candidate = this.registry.get(sourceName);
      if (!candidate || candidate === source || typeof candidate.localIdForFilePath !== 'function') continue;
      const localId = candidate.localIdForFilePath(filePath);
      if (!localId) continue;
      const prefix = candidate.prefixes?.[0]?.prefix || candidate.source;
      const altId = `${prefix}:${localId}`;
      if (altId === contentId) continue;
      try {
        const item = await candidate.getItem(localId);
        if (item) alternates.push({
          contentId: altId,
          source: prefix,
          title: item.title || null,
          capabilities: derivedCapabilities(item, candidate),
        });
      } catch (error) {
        this.logger.warn?.('alternates.candidate_failed', { contentId, candidate: prefix, error: error.message });
      }
    }
    return alternates;
  }
}

export default RegistryContentCatalogGateway;
