import { incompleteOf } from '../../../domain/queries/incomplete.mjs';
import { holdsOnlyTitleLines } from "../../../domain/titleLines.mjs";
import { pickOne } from "./PlayerKinds.mjs";

/**
 * Saved queries (`query:<name>`) as content: what one plays, its menu tile, its siblings and the
 * search for them. What it holds is said by the query model, through QueryPlay.
 */
export class QueryAdapter {
  #savedQueryService;
  #registry;
  #player;
  #random;
  #now;
  #timeZone;
  #household;

  /**
   * @param {Object} deps
   * @param {import('../../../application/SavedQueryService.mjs').SavedQueryService} deps.savedQueryService
   * @param {import('../../../application/queries/QueryPlay.mjs').QueryPlay} deps.player
   * @param {Object} [deps.registry] - the content source registry, for a sibling's picture
   * @param {() => number} [deps.random] - uniform [0, 1), for one cover of several
   * @param {() => Date} [deps.now]
   * @param {() => string|undefined} [deps.timeZone] - the household's; else the server's
   * @param {string} [deps.household]
   */
  constructor({ savedQueryService, player, registry = null, random = Math.random, now = () => new Date(), timeZone = () => undefined, household } = {}) {
    this.#savedQueryService = savedQueryService;
    this.#player = player;
    this.#registry = registry;
    this.#random = random;
    this.#now = now;
    this.#timeZone = timeZone;
    this.#household = household;
  }

  #moment() { return { now: this.#now(), timeZone: this.#timeZone(), household: this.#household }; }

  get source() { return 'query'; }
  get prefixes() { return [{ prefix: 'query' }]; }

  /** Resolve only collection art; menu tiles must not execute the full query. */
  async getThumbnailUrl(id) {
    const name = this.#stripPrefix(id);
    const query = this.#savedQueryService.getQuery(name);
    return this.#resolveCoverUrl(query?.cover);
  }

  /**
   * Strip query: prefix from an id.
   * @param {string} id
   * @returns {string}
   */
  #stripPrefix(id) {
    return id.replace(/^query:/, '');
  }

  /**
   * Get a query definition as a content item.
   * @param {string} id - e.g. "query:dailynews" or "dailynews"
   * @param {{contents?: boolean}} [options] - `contents: false`: the title and a
   *   picture only. A list can hold hundreds of recordings, each a request of its
   *   own, and a tile that names the list needs none of them. No `childCount` then.
   * @returns {Promise<Object|null>}
   */
  async getItem(id, { contents = true } = {}) {
    const name = this.#stripPrefix(id);
    const query = this.#savedQueryService.getQuery(name);
    if (!query) return null;

    // An explicit cover wins; otherwise the first playable's thumbnail (which
    // is null when the query opens with a title card).
    const playables = contents ? await this.resolvePlayables(id) : null;
    const thumbnail = await this.getThumbnailUrl(name)
      || (playables ? playables[0]?.thumbnail : await this.#firstPicture(name)) || null;

    // Derive query type from the first content entry (skip titlecards)
    const firstContent = (query.items || []).find(e => e.source && e.type !== 'titlecard');
    const querySource = firstContent?.source || null;
    const queryTypeLabel = querySource
      ? querySource.charAt(0).toUpperCase() + querySource.slice(1)
      : 'Query';

    return {
      id: `query:${name}`,
      title: query.title,
      source: 'query',
      itemType: 'container',
      thumbnail,
      metadata: {
        type: 'query',
        queryType: querySource,
        sources: firstContent?.filters?.sources || [],
        librarySectionTitle: queryTypeLabel,
        ...(playables && { childCount: playables.length }),
      },
    };
  }

  /** Of the first thing in it, or the cover of the query that comes first in it. */
  async #firstPicture(name) {
    const picture = await this.#player.picture(name, this.#moment());
    return picture?.cover ? this.#resolveCoverUrl(picture.cover) : picture?.url ?? null;
  }

  /**
   * Get query container (same as getItem for queries).
   * @param {string} id
   * @returns {Promise<Object|null>}
   */
  async getList(id) {
    return this.getItem(id);
  }

  /**
   * What a saved query plays now. Its titles to look at are in it unopened
   * (domain/queries/unopened.mjs), for whoever plays them to open.
   * @param {string} id - e.g. "query:dailynews"
   * @returns {Promise<Array>} with `audio` (the music that goes with it), `preserveOrder` (never to be shuffled),
   *   `inOrder` (in this order whatever was seen of it) and `thumbnail` (its cover: a query that opens
   *   with a title card has no first picture), and `incomplete` (what of it could not be read, as counts:
   *   domain/queries/incomplete.mjs), each when there is one
   */
  async resolvePlayables(id) {
    const name = this.#stripPrefix(id);
    const played = await this.#player.play(name, this.#moment());
    if (!played) return [];
    const { items, audio, ordered, inOrder, query } = played;
    const incomplete = incompleteOf(played);
    return Object.assign([...items], {
      ...(audio && { audio }),
      ...(ordered && { preserveOrder: true }),
      ...(inOrder && { inOrder: true }),
      ...(query.cover && { thumbnail: this.#resolveCoverUrl(query.cover) }),
      ...(incomplete && { incomplete }),
    });
  }

  /**
   * Resolve a query's `cover` to a menu-tile URL: an Immich asset at preview
   * size, a site path as given, any other content id via /display. No absolute
   * URLs — /display rewrites their host onto this source's proxy.
   * @param {string|string[]|undefined} covers - A list picks one at random
   * @returns {string|null}
   */
  #resolveCoverUrl(covers) {
    const cover = pickOne(covers, this.#random);
    if (typeof cover !== 'string' || !cover) return null;
    const immich = cover.match(/^immich:(.+)$/);
    if (immich) return `/api/v1/proxy/immich/assets/${immich[1]}/thumbnail?size=preview`;
    if (cover.startsWith('/')) return cover;
    return `/api/v1/display/${cover}`;
  }

  /**
   * Build a human-readable description from a query definition.
   * @param {Object} query - Normalized query from SavedQueryService
   * @param {string} name - Query filename
   * @returns {string}
   */
  #describeQuery(query, name) {
    if (!query) return name;
    const parts = [];
    const firstContent = (query.items || []).find(e => e.source && e.type !== 'titlecard');
    const src = firstContent?.source || 'query';
    parts.push(src.charAt(0).toUpperCase() + src.slice(1));

    if (src === 'freshvideo' && firstContent?.filters?.sources?.length) {
      parts.push(`· ${firstContent.filters.sources.join(', ')}`);
    } else if (src === 'immich' && firstContent?.params) {
      const { month, day, yearFrom } = firstContent.params;
      if (month && day) parts.push(`· ${month}/${day}`);
      if (yearFrom) parts.push(`since ${yearFrom}`);
    } else if (firstContent?.filters?.sources?.length) {
      parts.push(`· ${firstContent.filters.sources.join(', ')}`);
    }
    if (firstContent?.take) parts.push(`(limit ${firstContent.take})`);
    return parts.join(' ');
  }

  /**
   * Return all saved queries as siblings, grouped by origin (household vs user).
   * @param {string} compoundId
   * @returns {Promise<{parent: Object, items: Array}>}
   */
  async resolveSiblings(compoundId) {
    const detailed = this.#savedQueryService.listQueriesDetailed();

    // Build base items from YAML definitions (cheap)
    const baseItems = detailed.map(({ name, origin, username }) => {
      const query = this.#savedQueryService.getQuery(name);
      const firstContent = (query?.items || []).find(e => e.source && e.type !== 'titlecard');
      const queryType = firstContent?.source || 'query';
      const group = origin === 'user' ? `${username}'s Queries` : 'Shared Queries';
      const description = this.#describeQuery(query, name);
      const queryTypeLabel = queryType.charAt(0).toUpperCase() + queryType.slice(1);

      return {
        name,
        query,
        item: {
          id: `query:${name}`,
          title: query?.title || name,
          source: 'query',
          type: queryType,
          thumbnail: null,
          group,
          metadata: {
            type: queryType,
            queryType: firstContent?.source,
            parentTitle: description,
            librarySectionTitle: queryTypeLabel,
            childCount: null,
            origin,
            username: username || null,
          },
        },
      };
    });

    // Resolve thumbnails and childCounts in parallel (best effort)
    await Promise.all(baseItems.map(async ({ name, query, item }) => {
      try {
        // Try resolvePlayables first (handles freshvideo, immich)
        const playables = await this.resolvePlayables(`query:${name}`);
        if (playables.length > 0) {
          item.thumbnail = playables[0].thumbnail || null;
          item.metadata.childCount = playables.length;
          return;
        }

        // Fallback: ask the target adapter via registry for a thumbnail
        const firstContentEntry = (query?.items || []).find(e => e.source && e.type !== 'titlecard');
        if (!this.#registry || !firstContentEntry?.source) return;

        // Try registry lookup with common name variations
        const sourceType = firstContentEntry.source;
        const adapter = this.#registry.get(sourceType)
          || this.#registry.get(sourceType.split('-')[0]);  // abs-ebooks → abs
        if (!adapter) return;

        // If query has parentIds, try each until we get a thumbnail
        const parentIds = firstContentEntry?.params?.parentIds;
        if (parentIds?.length && adapter.getItem) {
          for (const entry of parentIds) {
            const pid = String(entry.id || entry);
            const parentItem = await adapter.getItem(pid, { inheritKind: false }).catch(() => null);
            if (parentItem?.thumbnail) {
              item.thumbnail = parentItem.thumbnail;
              return;
            }
          }
        }

        // If adapter supports search, try with query name then empty
        if (adapter.search) {
          const results = await adapter.search({ text: name, take: 1 }).catch(() => null);
          const first = results?.items?.[0];
          if (first?.thumbnail) {
            item.thumbnail = first.thumbnail;
            return;
          }
        }

        // Last resort: try listing root to grab any thumbnail
        if (adapter.getList) {
          const listItems = await adapter.getList('').catch(() => []);
          const withThumb = (Array.isArray(listItems) ? listItems : []).find(i => i.thumbnail);
          if (withThumb?.thumbnail) {
            item.thumbnail = withThumb.thumbnail;
          }
        }
      } catch {
        // Best effort — leave thumbnail/childCount as null
      }
    }));

    const items = baseItems.map(b => b.item);
    items.sort((a, b) => (a.title || '').localeCompare(b.title || ''));

    const parent = {
      id: 'query:*',
      title: 'Saved Queries',
      source: 'query',
      thumbnail: null,
      parentId: null,
      libraryId: null,
    };

    return { parent, items };
  }

  getSearchCapabilities() {
    return { canonical: ['text'], specific: [] };
  }

  /**
   * Search saved queries by name and title.
   * @param {Object} query
   * @param {string} [query.text] - Search text to match against name/title
   * @param {number} [query.take=50] - Max results
   * @returns {Promise<{items: Array, total: number}>}
   */
  async search(query) {
    const { text, take = 50 } = query;
    const searchText = (text || '').toLowerCase();
    const allNames = this.#savedQueryService.listQueries();
    const items = [];

    for (const name of allNames) {
      const def = this.#savedQueryService.getQuery(name);
      // Titles to look at (On display) cannot be played from a search hit.
      if (!def || holdsOnlyTitleLines(def)) continue;

      const nameMatch = name.toLowerCase().includes(searchText);
      const titleMatch = def.title?.toLowerCase().includes(searchText);

      if (nameMatch || titleMatch || !searchText) {
        const firstContent = (def.items || []).find(e => e.source && e.type !== 'titlecard');
        const defSource = firstContent?.source || 'query';
        items.push({
          id: `query:${name}`,
          title: def.title || name,
          source: 'query',
          type: defSource,
          metadata: {
            type: defSource,
            queryType: firstContent?.source,
            // A saved query is one of the household's own lists: it ranks with them. Found by
            // its name alone (the title does not carry the words), it is vouched for as such.
            category: 'list',
            ...(!titleMatch && searchText && { match: { kind: 'listKeyword' } }),
          },
        });
        if (items.length >= take) break;
      }
    }

    return { items, total: items.length };
  }

  getCapabilities() {
    return ['playable'];
  }
}
