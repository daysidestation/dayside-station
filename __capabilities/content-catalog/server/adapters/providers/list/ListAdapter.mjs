// __backend/src/1_adapters/content/list/ListAdapter.mjs
import path from 'path';
import { ListableItem } from "../../../domain/capabilities/Listable.mjs";
import { listItemParts, listItemThumbnail, makeListItem } from "../../../domain/utils/listItemProjection.mjs";
import { ContentCategory } from "../../../domain/value-objects/ContentCategory.mjs";
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import {
  dirExists,
  listEntries,
  fileExists,
  loadYaml,
  getStats
} from '#system/utils/FileIO.mjs';
import { normalizeListItem, extractContentId, normalizeListConfig, applyCascade } from "./ListConfigCodec.mjs";
import { getCurrentDate } from '#system/utils/time.mjs';
import { localDay } from '#shared/calendar/seasonCalendar.mjs';
import { daysIn } from "../../../domain/services/dayWords.mjs";
import { isShownNow } from "../../../domain/services/ListVisibility.mjs";
import { QueueService } from "../../../domain/services/QueueService.mjs";
import { sequenceQueue, shuffleItems } from "../../../domain/utils/stationSequence.mjs";
import { markByChance, picksByChance } from "./chancePick.mjs";
import { ItemSelectionService } from "../../../domain/services/ItemSelectionService.mjs";
import {
  listItemMatchesDay,
  watchlistPriority,
  shouldSkipListPlayback,
  compareScheduled,
  compareWatchlistItems,
} from "../../../domain/services/ListPlaybackPolicy.mjs";

/**
 * Put a list item's params on its open action.
 * Item-level params win over any params already on the open action.
 * @param {Object} openAction
 * @param {Object|undefined} params - normalized item params (plain object or absent)
 * @returns {Object}
 */
export function withParams(openAction, params) {
  if (!params) return openAction;
  return { ...openAction, params: { ...openAction.params, ...params } };
}

/**
 * Give app playables resolved from a list item that item's params, so a queued
 * or program app opens with the same params a menu selection would. Copies;
 * the resolving adapter's objects are left untouched.
 * @param {Array} playables
 * @param {Object|undefined} params
 * @returns {Array}
 */
function withAppParams(playables, params) {
  if (!params || !Array.isArray(playables)) return playables;
  return playables.map(p => (p && p.format === 'app' ? { ...p, params: { ...p.params, ...params } } : p));
}

/** Wrap a resolution task so the app playables it yields carry `params`. */
function withAppParamsTask(task, params) {
  return async () => withAppParams(await task(), params);
}

/** A search index older than this is rebuilt in the background (the search still answers from it). */
const SEARCH_INDEX_STALE_MS = 15000;

/** Lower-case, "&" as "and", no apostrophes, punctuation as single spaces: the form search compares in. */
function foldForMatch(text) {
  if (!text || typeof text !== 'string') return '';
  return text.toLowerCase().replace(/&/g, ' and ').replace(/['\u2018\u2019\u02bc]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

/** Every token appears somewhere in the folded field. */
function containsAll(field, tokens) {
  return !!field && tokens.every(t => field.includes(t));
}

/** Every token is a whole word of the folded field. */
function wholeWords(field, tokens) {
  if (!field) return false;
  const words = field.split(' ');
  return tokens.every(t => words.includes(t));
}

/** Every token starts some word of the folded field (typeahead against a keyword). */
function wordsStartWith(field, tokens) {
  if (!field) return false;
  const words = field.split(' ');
  return tokens.every(t => words.some(w => w.startsWith(t)));
}

/** At most this many lists found only by an entry inside them, when a list matched by title or keyword is also found. */
const LIST_ITEM_CAP_WITH_STRONG = 2;
/** At most this many entry-only list hits otherwise. */
const LIST_ITEM_CAP = 5;

/**
 * Whether every dated entry of the list is past (`skip_after` before today): a season
 * that is over, such as last year's study plan. Undated lists are never ended.
 */
function listHasEnded(listData, today) {
  const dates = (listData?.sections || []).flatMap(sec => (sec.items || []).map(it => it?.skip_after))
    .filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d));
  return dates.length > 0 && dates.every(d => d.slice(0, 10) < today);
}

/** A list's declared keywords (`metadata.keywords`: a list or one string), folded. */
function keywordsOf(listData) {
  const raw = listData?.metadata?.keywords;
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : []);
  return list.map(foldForMatch).filter(Boolean);
}

/**
 * Format a kebab-case or camelCase name to human-readable title
 * @param {string} name - Raw name like "comefollowme2025" or "morning-program"
 * @returns {string} Formatted title
 */
function formatListTitle(name) {
  if (!name) return 'Untitled';

  // Known patterns to expand (add more as needed)
  const expansions = {
    'comefollowme': 'Come Follow Me',
    'cfm': 'Come Follow Me',
    'dailynews': 'Daily News',
    'morningprogram': 'Morning Program',
    'kidsqueue': 'Kids Queue'
  };

  // Check for known patterns first (case-insensitive)
  const lowerName = name.toLowerCase();
  for (const [pattern, expansion] of Object.entries(expansions)) {
    if (lowerName.startsWith(pattern)) {
      const suffix = name.slice(pattern.length);
      // Format suffix (usually a year like "2025")
      const formattedSuffix = suffix ? ` ${suffix}` : '';
      return expansion + formattedSuffix;
    }
  }

  // Split on hyphens or camelCase boundaries
  let formatted = name
    .replace(/-/g, ' ')  // Replace hyphens with spaces
    .replace(/([a-z])([A-Z])/g, '$1 $2')  // Insert space before capitals
    .replace(/(\d+)/g, ' $1')  // Insert space before numbers
    .trim();

  // Capitalize first letter of each word
  formatted = formatted.replace(/\b\w/g, c => c.toUpperCase());

  return formatted;
}

/** How long a slot waits for titles of a query to be opened. */
const SLOT_MS = 9000;

/**
 * ListAdapter - Exposes menus, programs, and watchlists as content sources.
 *
 * Prefixes and paths:
 * | Prefix      | Path                                           |
 * |-------------|------------------------------------------------|
 * | menu:       | data/content/lists/menus/{name}.yml            |
 * | program:    | data/content/lists/programs/{name}.yml         |
 * | watchlist:  | data/content/lists/watchlists/{name}.yml       |
 *
 * ID format: {prefix}:{name}
 * Examples: menu:fhe, program:music-queue, watchlist:kids-movies
 */
export class ListAdapter {
  /** getItem answers null only for an item that does not exist: lists are household files, never unreachable. */
  reportsMissing = true;

  /**
   * @param {Object} config
   * @param {string} config.dataPath - Base data path
   * @param {string} [config.householdId] - Household ID
   * @param {Object} [config.registry] - ContentSourceRegistry for resolving list items
   * @param {Object} [config.mediaProgressMemory] - MediaProgressMemory for watch state
   * @param {Object} [config.configService] - ConfigService for reading household config
   * @param {string[]} [config.nomusicLabels] - Array of Plex label strings for nomusic detection
   * @param {string} [config.musicOverlayPlaylist] - Plex ID for music overlay playlist
   * @param {() => Date} [config.now] - Clock for show_when visibility (default: new Date())
   * @param {import('../../../application/queries/OpenTitles.mjs').OpenTitles} [config.openTitles] - opens a query's titles by `nextOf`
   */
  constructor(config) {
    if (!config.dataPath) {
      throw new InfrastructureError('ListAdapter requires dataPath', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataPath'
      });
    }

    this.dataPath = config.dataPath;
    this.householdId = config.householdId;
    this.registry = config.registry || null;
    this.mediaProgressMemory = config.mediaProgressMemory || null;
    this.configService = config.configService || null;
    this.now = typeof config.now === 'function' ? config.now : () => new Date();
    // Station sequences (pinned jingle + station IDs) for Queue items that
    // expand a container — see YamlSequenceStore. Optional: absent, Queue
    // items expand exactly as before.
    this.sequenceStore = config.sequenceStore || null;
    this.openTitles = config.openTitles || null;
    this.logger = config.logger || null;

    // Overlay config for nomusic items (ported from FolderAdapter)
    this.nomusicLabels = config.nomusicLabels || [];
    this.musicOverlayPlaylist = config.musicOverlayPlaylist || null;
    this._nomusicCache = {};

    // Cache for loaded lists
    this._listCache = new Map();

    /** Words in `days:` that nobody knows, said once each. */
    this._oddDays = new Set();

    // In-memory search index (see prepareSearch)
    this._searchIndex = null;
    this._searchIndexBuiltAt = 0;
    this._searchIndexBuild = null;
  }

  /** Build one show_when visibility context (clock, household tz, warn sink). */
  _visibilityCtx() {
    return {
      now: this.now(),
      timeZone: this.configService?.getHouseholdTimezone?.(this.householdId) ?? 'UTC',
      warn: (e, d) => this.logger?.warn?.(e, d),
    };
  }

  get source() {
    return 'list';
  }

  async findAudioListItem(contentRef, firstMatch) {
    const id = contentRef.replace(/^list:/, '');
    if (!id.startsWith('menu:')) return undefined;
    return (await this.resolvePlayables(contentRef, { firstMatch }))[0] ?? null;
  }

  audioListSources() {
    return [
      { id: 'program:', title: 'Programs' },
      { id: 'watchlist:', title: 'Watchlists' },
      { id: 'menu:', title: 'Custom lists' },
    ];
  }

  get prefixes() {
    return [
      { prefix: 'menu', idTransform: (id) => `menu:${id}` },
      { prefix: 'program', idTransform: (id) => `program:${id}` },
      { prefix: 'watchlist', idTransform: (id) => `watchlist:${id}` }
    ];
  }

  /**
   * Derive capabilities for a list item.
   * Domain knowledge: lists (menus, programs, watchlists) are always queueable if listable.
   *
   * @param {Object} item - The item to analyze
   * @returns {string[]} Array of capability strings
   */
  getCapabilities(item) {
    const capabilities = [];

    // playable: has media URL
    if (item.mediaUrl) {
      capabilities.push('playable');
    }

    // displayable: has visual representation
    if (item.thumbnail || item.imageUrl) {
      capabilities.push('displayable');
    }

    // listable: is a container with children
    const isListable = item.items || item.itemType === 'container';
    if (isListable) {
      capabilities.push('listable');
    }

    // queueable: all list containers are queueable by design
    // Domain knowledge: menus, programs, and watchlists all resolve to playable items
    if (isListable) {
      capabilities.push('queueable');
    }

    return capabilities;
  }

  /**
   * Get the list type from a prefix
   * @param {string} prefix
   * @returns {'menus'|'programs'|'watchlists'|'queries'|null}
   */
  _getListType(prefix) {
    const map = {
      menu: 'menus',
      program: 'programs',
      watchlist: 'watchlists',
    };
    return map[prefix] || null;
  }

  /**
   * Parse a compound ID into prefix and name
   * @param {string} id - e.g., "menu:fhe" or "program:music-queue" or "query:dailynews"
   * @returns {{prefix: string, name: string}|null}
   */
  _parseId(id) {
    const match = id.match(/^(menu|program|watchlist|list):(.+)$/);
    if (!match) return null;
    const prefix = match[1] === 'list' ? 'menu' : match[1];
    return { prefix, name: match[2] };
  }

  /**
   * Get the file path for a list
   * @param {string} listType - 'menus', 'programs', 'watchlists'
   * @param {string} name - List name
   * @returns {string}
   */
  _getListPath(listType, name) {
    // content/lists is a top-level tree, sibling to household/ — NOT
    // household-scoped, so there is a single lookup path (no per-household
    // fallback loop).
    const exact = path.join(this.dataPath, 'content', 'lists', listType, `${name}.yml`);
    if (fileExists(exact)) return exact;

    // Try case-insensitive match in the target directory
    const caseMatch = this._findFileInsensitive(listType, name);
    if (caseMatch) return caseMatch;

    // For watchlist: prefix, fall back to menus/ directory (backward compat with FolderAdapter)
    if (listType === 'watchlists') {
      const menuPath = path.join(this.dataPath, 'content', 'lists', 'menus', `${name}.yml`);
      if (fileExists(menuPath)) return menuPath;
      const menuCaseMatch = this._findFileInsensitive('menus', name);
      if (menuCaseMatch) return menuCaseMatch;
    }

    // Return default path (will fail gracefully in _loadList).
    return exact;
  }

  /**
   * Case-insensitive file lookup in a list type directory
   * @param {string} listType - 'menus', 'programs', 'watchlists'
   * @param {string} name - List name to find
   * @returns {string|null} Full path if found, null otherwise
   * @private
   */
  _findFileInsensitive(listType, name) {
    const nameLower = name.toLowerCase();
    const dir = path.join(this.dataPath, 'content', 'lists', listType);
    if (!dirExists(dir)) return null;

    const entries = listEntries(dir);
    for (const entry of entries) {
      if (entry.toLowerCase() === `${nameLower}.yml` || entry.toLowerCase() === `${nameLower}.yaml`) {
        return path.join(dir, entry);
      }
    }
    return null;
  }

  /**
   * Get the directory path for a list type
   * @param {string} listType - 'menus', 'programs', 'watchlists'
   * @returns {string}
   */
  _getListDir(listType) {
    // content/lists is a top-level tree, sibling to household/ — NOT
    // household-scoped.
    return path.join(
      this.dataPath,
      'content',
      'lists',
      listType
    );
  }

  /**
   * Load a list from YAML file
   * @param {string} listType - 'menus', 'programs', 'watchlists'
   * @param {string} name - List name
   * @returns {Object|null}
   */
  _loadList(listType, name) {
    // The name is the caller's content id. It may name a subfolder of the type
    // directory, never a way out of it.
    if (/\\|\0|(^|\/)\.\.(\/|$)/.test(name)) return null;
    const cacheKey = `${listType}:${name}`;
    const filePath = this._getListPath(listType, name);
    if (!filePath || !fileExists(filePath)) {
      this._listCache.delete(cacheKey);
      return null;
    }

    const mtime = getStats(filePath)?.mtimeMs;
    const cached = this._listCache.get(cacheKey);
    if (cached && cached.mtime === mtime) {
      return cached.data;
    }

    try {
      const raw = loadYaml(filePath.replace(/\.yml$/, ''));
      const data = normalizeListConfig(raw, name);
      this._listCache.set(cacheKey, { data, mtime });
      return data;
    } catch (err) {
      console.warn(`Failed to load list ${listType}/${name}:`, err.message);
      return null;
    }
  }

  /**
   * Get all list names for a type
   * @param {string} listType - 'menus', 'programs', 'watchlists'
   * @returns {string[]}
   */
  _getAllListNames(listType) {
    const dir = this._getListDir(listType);
    if (!dirExists(dir)) return [];

    return listEntries(dir)
      .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))
      .map(f => f.replace(/\.(yml|yaml)$/, ''));
  }

  /**
   * Check if an item matches today's schedule
   * @param {Object} item - List item with optional 'days' field
   * @returns {boolean}
   */
  _matchesToday(item) {
    const { unknown } = daysIn(item?.days);
    const said = JSON.stringify(unknown);
    if (unknown.length && !this._oddDays.has(said)) {
      this._oddDays.add(said);
      this.logger?.warn?.('list.days.unknown', { words: unknown });
    }
    return listItemMatchesDay(item, localDay(this.now(), this._timeZone()).weekday);
  }

  /** The household's; undefined when nobody says, and then the server's counts. */
  _timeZone() { return this.configService?.getHouseholdTimezone?.(this.householdId); }

  /**
   * @param {string} id - Compound ID like "menu:fhe" or just the prefix "menu:"
   * @returns {Promise<Item|ListableItem|null>}
   */
  async getItem(id, { resolveThumbnail = true } = {}) {
    const parsed = this._parseId(id);
    if (!parsed) return null;

    const listType = this._getListType(parsed.prefix);
    if (!listType) return null;

    const listData = this._loadList(listType, parsed.name);
    if (!listData) return null;

    // Return list metadata
    const items = listData.sections.flatMap(s => s.items);

    // Get title: prefer explicit title, then format from name
    const title = listData.title && listData.title !== parsed.name ? listData.title : formatListTitle(parsed.name);

    // Try to get thumbnail from first item in list (if available)
    let thumbnail = listData.image || null;
    if (!thumbnail && items.length > 0 && items[0].image) {
      thumbnail = items[0].image;
    }

    // Resolve thumbnail from first child's content source when no explicit image
    // (Search skips this: it asks another adapter, which can be a network call.)
    if (resolveThumbnail && !thumbnail && items.length > 0 && this.registry) {
      const firstInput = extractContentId(items[0]);
      if (firstInput) {
        const resolved = this.registry.resolve(firstInput);
        if (resolved?.adapter?.getItem) {
          try {
            const canonicalId = `${resolved.adapter.source}:${resolved.localId}`;
            const childItem = await resolved.adapter.getItem(canonicalId, { inheritKind: false });
            if (childItem?.thumbnail) thumbnail = childItem.thumbnail;
          } catch { /* thumbnail is decorative */ }
        }
      }
    }

    // Build parent/library label for UI display
    const typeLabels = {
      watchlist: 'Watchlists',
      program: 'Programs',
      menu: 'Menus',
      query: 'Queries'
    };
    const librarySectionTitle = listData.metadata?.group || typeLabels[parsed.prefix] || 'Lists';
    const canonicalId = `${parsed.prefix}:${parsed.name}`;

    return new ListableItem({
      id: canonicalId,
      source: 'list',
      localId: canonicalId,
      title,
      type: parsed.prefix,  // 'watchlist', 'query', 'program', 'menu'
      thumbnail,
      itemType: 'container',
      childCount: items.length,
      metadata: {
        category: ContentCategory.LIST,
        type: parsed.prefix,  // Also in metadata for frontend compatibility
        listType: parsed.prefix,
        description: listData.description,
        childCount: items.length,
        librarySectionTitle
      }
    });
  }

  /**
   * Resolve the progress-tracking namespace for a watchlist by name.
   * Used by the play/log endpoint to determine storage path from a listId.
   * @param {string} listName - Watchlist file name (e.g., 'kidsscriptures2026')
   * @returns {Promise<string|null>} The namespace from list metadata, or null
   */
  async getListNamespace(listName) {
    const listData = this._loadList('watchlists', listName);
    return listData?.metadata?.namespace || null;
  }

  /**
   * @param {string} id - Compound ID or just prefix for browsing all lists
   * @returns {Promise<ListableItem[]|ListableItem|null>}
   */
  async getList(id) {
    // Strip source prefix only when it wraps a known list prefix
    const strippedId = id.replace(/^list:(?=(menu|program|watchlist|query):)/, '');

    // Handle "menu:", "program:", "watchlist:", "query:" - return all lists of that type
    const prefixMatch = strippedId.match(/^(menu|program|watchlist|query):$/);
    if (prefixMatch) {
      const prefix = prefixMatch[1];
      const listType = this._getListType(prefix);
      const names = this._getAllListNames(listType);

      return names.map(name => {
        const listData = this._loadList(listType, name);
        const items = listData?.sections?.flatMap(s => s.items) || [];
        const title = listData?.title && listData.title !== name ? listData.title : formatListTitle(name);

        // Try to get thumbnail from list config or first item
        let thumbnail = listData?.image || null;
        if (!thumbnail && items.length > 0 && items[0].image) {
          thumbnail = items[0].image;
        }

        return new ListableItem({
          id: `${prefix}:${name}`,
          source: 'list',
          localId: `${prefix}:${name}`,
          title,
          type: prefix,
          thumbnail,
          itemType: 'container',
          childCount: items.length,
          metadata: {
            category: ContentCategory.LIST,
            type: prefix,
            listType: prefix
          }
        });
      });
    }

    // Handle specific list "menu:fhe" - return items within
    const parsed = this._parseId(strippedId);
    if (!parsed) return null;

    const listType = this._getListType(parsed.prefix);
    if (!listType) return null;

    const listData = this._loadList(listType, parsed.name);
    if (!listData) return null;

    const ctx = this._visibilityCtx();
    const config = listData.metadata?.versions ? applyCascade(listData) : listData;
    const items = config.sections.filter(s => isShownNow(s, ctx)).flatMap(s => s.items);
    const menuFixedOrder = listData.metadata?.fixed_order;
    const children = await this._buildListItems(items, parsed.prefix, parsed.name, listData.metadata, ctx);

    // Propagate menu-level fixed_order to all children
    if (menuFixedOrder) {
      for (const child of children) {
        if (child.metadata) child.metadata.fixedOrder = true;
      }
    }

    const title = listData.title && listData.title !== parsed.name ? listData.title : formatListTitle(parsed.name);

    // Try to get thumbnail from list config or first item
    let thumbnail = listData.image || null;
    if (!thumbnail && items.length > 0 && items[0].image) {
      thumbnail = items[0].image;
    }

    const canonicalId = `${parsed.prefix}:${parsed.name}`;

    return new ListableItem({
      id: canonicalId,
      source: 'list',
      localId: canonicalId,
      title,
      type: parsed.prefix,
      thumbnail,
      itemType: 'container',
      children,
      metadata: {
        category: ContentCategory.LIST,
        type: parsed.prefix,
        listType: parsed.prefix
      }
    });
  }

  // ─── Watch-state helpers (ported from FolderAdapter) ─────────────────

  /**
   * Calculate priority for an item based on watch state and scheduling
   * @param {Object} item - Watchlist item
   * @param {Object} watchState - Watch state for this item
   * @returns {string} Priority: 'in_progress', 'urgent', 'high', 'medium', 'low'
   */
  _calculatePriority(item, watchState) {
    return watchlistPriority(item, watchState, this.now().getTime());
  }

  /**
   * Check if an enriched child item should be skipped for playback.
   * Used by resolvePlayables() to filter items based on watch state and scheduling.
   * @param {Object} child - Enriched Item from getList()
   * @returns {boolean} True if item should be skipped for playback
   */
  _shouldSkipForPlayback(child) {
    const tz = this.configService?.getTimezone?.() || 'America/Los_Angeles';
    return shouldSkipListPlayback(child.metadata, { today: getCurrentDate(tz, this.now()), nowMs: this.now().getTime() });
  }

  /**
   * Check if a Plex item has a nomusic label
   * @param {string} plexId - Plex rating key
   * @returns {Promise<boolean>}
   */
  async _hasNomusicLabel(plexId) {
    if (!this.nomusicLabels?.length || !plexId || !this.registry) return false;

    if (!this._nomusicCache) this._nomusicCache = {};
    if (plexId in this._nomusicCache) return this._nomusicCache[plexId];

    try {
      const adapter = this.registry.get('plex');
      if (!adapter?.getItem) return false;

      const item = await adapter.getItem(`plex:${plexId}`, { inheritKind: false });
      const labels = item?.metadata?.labels || [];

      const normalizedLabels = labels
        .map(l => (typeof l === 'string' ? l.toLowerCase().trim() : ''))
        .filter(Boolean);

      const nomusicSet = new Set(this.nomusicLabels.map(l => l.toLowerCase().trim()));
      const result = normalizedLabels.some(l => nomusicSet.has(l));

      this._nomusicCache[plexId] = result;
      return result;
    } catch (err) {
      this._nomusicCache[plexId] = false;
      return false;
    }
  }

  /**
   * What a program's or watchlist's slot plays of a title: itself, or the part of a container
   * that is next by the rule of a slot (of a series, new before begun). Null when there is none.
   * A play has another rule: PlaybackReadService.nextOf.
   * @param {string} contentId
   * @param {{opening?: string[], withinMs?: number}} [how] - `opening`: lists being opened already: one of them holds
   *   itself, and gives null; `withinMs`: how long to wait for titles of a query to be opened
   * @returns {Promise<Object|null>} it throws when that could not be read
   */
  async nextOf(contentId, { opening = [], withinMs } = {}) {
    const resolved = this.registry?.resolve(contentId);
    if (!resolved?.adapter || opening.includes(`${resolved.adapter.source}:${resolved.localId}`)) return null;
    return this._getNextPlayableFromChild({ id: contentId, source: contentId.split(':')[0] }, resolved, { opening, withinMs, strict: true });
  }

  /**
   * Get the single "next up" playable from a child source.
   * Uses watch state to find: in_progress > unwatched > first
   *
   * @param {Object} child - Child item from watchlist
   * @param {Object} resolved - Resolved registry entry {adapter, localId}
   * @param {{opening?: string[], withinMs?: number, strict?: boolean}} [how] - as for `nextOf`; `strict`: throw when it
   *   could not be read, in place of null
   * @returns {Promise<Object|null>}
   * @private
   */
  async _getNextPlayableFromChild(child, resolved, { opening = [], withinMs = SLOT_MS, strict = false } = {}) {
    const { adapter } = resolved;

    // Build canonical ID from resolved info so legacy prefixes (e.g. "scriptures:")
    // are translated to the adapter's expected format (e.g. "readalong:scripture/...")
    const canonicalId = `${adapter.source}:${resolved.localId}`;

    // Fast path: adapter with built-in smart selection (PlexAdapter)
    // Uses drill-down (show→season→episode) + bulk history instead of resolving ALL episodes
    if (adapter.loadPlayableItemFromKey) {
      const storagePath = (adapter.getStoragePath ? await adapter.getStoragePath(child.id) : null) || child.source || 'plex';
      const item = await adapter.loadPlayableItemFromKey(child.id, { storagePath, ...(strict && { strict }) });
      return item || null;
    }

    let items = [];
    if (adapter.resolvePlayables) {
      // Only need a few items to find next playable (in-progress > unwatched > first)
      items = await adapter.resolvePlayables(canonicalId, { limit: 10, ...(strict && adapter.reportsListFailure === true && { strict }) });
    } else if (adapter.getItem) {
      const item = await adapter.getItem(canonicalId);
      if (item?.mediaUrl || item?.isPlayable?.()) {
        items = [item];
      }
    }

    if (!items || items.length === 0) return null;
    // Titles of a query: the first that plays, each opened as a slot of its own would be.
    if (this.openTitles?.needed(items)) {
      const { item, unread } = await this.openTitles.first(items, { withinMs, opening: [...opening, canonicalId] });
      if (!item && unread && strict) throw Object.assign(new Error('Titles could not be read'), { code: 'source_unreachable' });
      return item;
    }
    if (items.length === 1) return items[0];

    const storagePath = (adapter.getStoragePath ? await adapter.getStoragePath(canonicalId) : null) || child.source || 'files';

    if (!this.mediaProgressMemory) {
      return items[0];
    }

    // Bulk-load progress for this storage path (1 read instead of 2N sequential .get() calls)
    const allProgress = await this.mediaProgressMemory.listProgress(storagePath);
    const progressMap = new Map();
    for (const p of allProgress) {
      progressMap.set(p.contentId, p);
    }

    // First pass: find any in-progress item.
    // Uses QueueService.isWatched (duration-aware) so a 28s poem stuck at
    // 71% isn't treated as in-progress forever — see SHORT_WATCHED_THRESHOLD.
    for (const item of items) {
      const state = progressMap.get(item.id);
      const percent = state?.percent || 0;
      if (percent > 1 && !QueueService.isWatched({ duration: item.duration, percent, skipped: state?.skipped })) {
        return item;
      }
    }

    // Second pass: find first unwatched item
    for (const item of items) {
      const state = progressMap.get(item.id);
      const percent = state?.percent || 0;
      if (!QueueService.isWatched({ duration: item.duration, percent, skipped: state?.skipped })) {
        return item;
      }
    }

    // All watched - return first item as fallback
    return items[0];
  }

  /**
   * Pick playables via an explicit ItemSelectionService strategy.
   * Used by program slots that declare `strategy:` in YAML — e.g.
   * `strategy: rotation` for shuffle-without-repeat.
   *
   * Enriches items with watch-state percent so `filter: ['watched']`
   * (used by rotation, freshvideo, etc.) actually filters.
   *
   * @param {string} strategyName
   * @param {Object} resolved - { adapter, localId } from registry.resolve
   * @param {Object} child - { id, source } describing the source prefix
   * @returns {Promise<Array>}
   * @private
   */
  async _pickViaStrategy(strategyName, resolved, child) {
    const { adapter } = resolved;
    const canonicalId = `${adapter.source}:${resolved.localId}`;
    const allItems = await adapter.resolvePlayables(canonicalId);
    if (!allItems?.length) return [];

    let enriched = allItems;
    if (this.mediaProgressMemory) {
      const storagePath = (adapter.getStoragePath ? await adapter.getStoragePath(canonicalId) : null)
        || child.source
        || 'files';
      const allProgress = await this.mediaProgressMemory.listProgress(storagePath);
      const map = new Map(allProgress.map(p => [p.contentId, p]));
      // lastPlayed lets an exhausted `rotation` play the least recently heard
      // item (and keeps a recently started one out of the cycle); a stored
      // skip counts as heard; duration (when the source item lacks one) lets
      // the watched rule apply its short-item threshold.
      enriched = allItems.map(it => {
        const p = map.get(it.id);
        return {
          ...it,
          percent: p?.percent || 0,
          lastPlayed: p?.lastPlayed ?? null,
          ...(p?.skipped ? { skipped: true, skippedAt: p.skippedAt ?? null } : {}),
          ...(it.duration == null && p?.duration ? { duration: p.duration } : {}),
        };
      });
    }

    const selected = ItemSelectionService.select(
      enriched,
      { now: this.now(), timeZone: this._timeZone() },
      { strategy: strategyName, allowFallback: true, random: Math.random }
    );
    if (!this.openTitles?.needed(selected)) return selected;
    // A picked title of a query may play nothing: then another, by the same strategy's order.
    const { item } = await this.openTitles.first([...selected, ...enriched.filter((it) => !selected.includes(it))], { withinMs: SLOT_MS, opening: [canonicalId] });
    return item ? [item] : [];
  }

  // ─── List building ─────────────────────────────────────────────────

  /**
   * Build Item objects from list items
   * @param {Array} items - Raw items from YAML
   * @param {string} listPrefix - 'menu', 'program', 'watchlist'
   * @returns {Promise<Item[]>}
   */
  async _buildListItems(items, listPrefix, listName, listMetadata = {}, ctx = this._visibilityCtx()) {
    const isWatchlist = listPrefix === 'watchlist';

    const results = [];
    const versionCache = new Map();
    if (typeof listMetadata?.resume === 'boolean' || Number.isFinite(listMetadata?.seconds)) {
      this.logger?.debug?.('list.playback-start-policy', {
        listName, listPrefix, resume: listMetadata.resume ?? null, seconds: listMetadata.seconds ?? null,
      });
    }

    // Saved places are keyed by the owning source's full id (`files:a/b.mp4`), so an
    // alias prefix in the list is resolved first. Each store is loaded once, not once
    // per child: a 447-child scripture watchlist re-read its file 447 times (~4.3 s).
    const loadedProgress = new Map(); // store -> Promise<Map(contentId -> MediaProgress)>
    const loadProgress = (store, load) => {
      if (!loadedProgress.has(store)) {
        loadedProgress.set(store, load().then(all => new Map(all.map(p => [p.contentId, p]))));
      }
      return loadedProgress.get(store);
    };
    const findWatchState = async (source, assetId) => {
      const resolved = this.registry?.resolve(`${source}:${assetId}`);
      const owner = resolved?.adapter?.source ?? source;
      const id = `${owner}:${resolved?.localId ?? assetId}`;
      const memory = this.mediaProgressMemory;
      // Plex keeps one store per library, and asking which one costs a request per item.
      if (!listMetadata?.namespace && owner === 'plex') {
        return (await loadProgress('source:plex', () => memory.listSourceProgress('plex'))).get(id) ?? null;
      }
      const store = listMetadata?.namespace || await resolved?.adapter?.getStoragePath?.(id) || owner;
      return (await loadProgress(store, () => memory.listProgress(store))).get(id) ?? null;
    };

    for (const item of items) {
      if (item.active === false || !isShownNow(item, ctx)) continue;

      // Android items are client-side only (kiosk app launch) — pass through without content resolution
      if (item.android) {
        results.push({
          id: `android:${item.android.package}/${item.android.activity}`,
          title: item.title,
          thumbnail: item.image,
          itemType: 'leaf',
          metadata: { uid: item.uid },
          android: item.android
        });
        continue;
      }

      const { contentId, source, localId, assetId, actionType, normalizedSrc, playAction, queueAction, listAction, openAction, displayAction } = listItemParts(item, listMetadata);

      // Watch-state enrichment for watchlist items
      let percent = 0;
      let playhead = 0;
      let lastPlayed = null;
      let priority = item.priority || 'medium';

      // Version-aware enrichment — delegates to adapter if it supports version context
      let versionState = null;
      let contentIdOverride = null;
      if (isWatchlist && listMetadata?.versions && this.registry) {
        const resolvedAdapter = this.registry.resolve(contentId);
        if (resolvedAdapter?.adapter?.resolveVersionContext) {
          const vCtx = await resolvedAdapter.adapter.resolveVersionContext(
            resolvedAdapter.localId,
            {
              versions: listMetadata.versions, namespace: listMetadata.namespace,
              translationStrategy: listMetadata.translationStrategy, cache: versionCache,
            }
          );
          if (vCtx) {
            percent = vCtx.percent;
            versionState = vCtx.versionState;
            contentIdOverride = vCtx.contentIdOverride;
          }
        }
      }

      if (isWatchlist && this.mediaProgressMemory) {
        // A version context has already judged the item's progress.
        const watchState = versionState ? null : await findWatchState(source, assetId);
        if (watchState) ({ percent, playhead, lastPlayed } = watchState);
        priority = this._calculatePriority(item, watchState);
      }

      // Nomusic overlay for watchlist plex items
      let finalPlayAction = playAction;
      let finalQueueAction = queueAction;

      if (isWatchlist) {
        const plexId = playAction.plex || queueAction.plex;
        if (plexId && this.musicOverlayPlaylist) {
          const hasNomusic = await this._hasNomusicLabel(plexId);
          if (hasNomusic) {
            const overlay = {
              queue: { plex: this.musicOverlayPlaylist },
              shuffle: true
            };
            if (playAction.plex && !playAction.overlay) {
              finalPlayAction = { ...playAction, overlay };
            }
            if (queueAction.plex && !queueAction.overlay) {
              finalQueueAction = { ...queueAction, overlay };
            }
          }
        }
      }

      const actions = {
        play: Object.keys(finalPlayAction).length > 0 ? finalPlayAction : undefined,
        queue: Object.keys(finalQueueAction).length > 0 ? finalQueueAction : undefined,
        list: Object.keys(listAction).length > 0 ? listAction : undefined,
        // Item params belong to the item's type; for an app they ride on the open action.
        open: Object.keys(openAction).length > 0 ? withParams(openAction, item.params) : undefined,
        display: Object.keys(displayAction).length > 0 ? displayAction : undefined
      };

      // Override play action contentId when version enrichment provides a rewrite
      if (contentIdOverride && actions.play) {
        actions.play = { ...actions.play, contentId: contentIdOverride };
      }

      // Build compound ID (version enrichment may override)
      const compoundId = contentIdOverride || `${source}:${localId}`;

      // Build metadata - enriched for watchlists, minimal for other list types
      const metadata = isWatchlist ? {
        category: ContentCategory.LIST,
        listType: listPrefix,
        // Watch state
        percent,
        playhead,
        lastPlayed,
        priority,
        // Scheduling fields
        hold: item.hold || false,
        watched: item.watched || false,
        skipAfter: item.skip_after || null,
        waitUntil: item.wait_until || null,
        // Grouping
        program: item.program || listName,
        // Legacy fields
        shuffle: item.shuffle,
        continuous: item.continuous,
        playable: item.playable,
        uid: item.uid,
        // Original source for reference
        src: normalizedSrc,
        assetId: assetId,
        versionState: versionState || null,
        listId: listName || null,
        // Display fields
        folder: listName,
        fixedOrder: item.fixed_order || false
      } : {
        category: ContentCategory.LIST,
        listType: listPrefix,
        uid: item.uid,
        days: item.days,
        applySchedule: item.applySchedule,
        fixedOrder: item.fixed_order || false
      };

      const thumbnail = await listItemThumbnail(item, contentId, {
        registry: this.registry,
        artworkForUid: this.configService ? uid => {
          const imgPath = path.join(this.configService.getMediaDir(), 'img', 'lists', `${uid}.jpg`);
          return fileExists(imgPath) ? `/media/img/lists/${uid}.jpg` : null;
        } : null,
      });

      results.push(makeListItem({ item, listPrefix, source, localId, compoundId, thumbnail, metadata, actions, actionType }));
    }

    // Priority sorting for watchlist items
    if (isWatchlist) {
      const hasFixedOrder = results.some(item => item.metadata?.fixedOrder);
      if (!hasFixedOrder && !results.some(item => item.metadata?.versionState)) {
        results.sort(compareWatchlistItems);
      }
    }

    // For programs: resolve thumbnails from would-play items
    if (listPrefix === 'program' && this.registry) {
      await Promise.all(results.map(async (item) => {
        if (item.thumbnail) return;
        const resolved = this.registry.resolve(item.id);
        if (!resolved?.adapter) return;
        try {
          const child = { id: item.id, source: item.source };
          const playable = await this._getNextPlayableFromChild(child, resolved);
          if (playable?.thumbnail) {
            item.thumbnail = playable.thumbnail;
          }
        } catch {
          // Thumbnail is decorative — skip on failure
        }
      }));
    }

    return results;
  }

  /**
   * Resolve list to playable items.
   *
   * For watchlists, applies watchlist-style filtering:
   * - Filters out: watched (>90%), on hold, past skipAfter, waitUntil >2 days
   * - play action: returns ONE playable (next up) for variety
   * - queue action: returns ALL playables for binge watching
   * - open/list actions: skipped (not playable)
   *
   * @param {string} id
   * @param {Object} options
   * @param {boolean} [options.applySchedule=true] - Apply schedule filtering for programs
   * @param {boolean} [options.forceAll=false] - If true, get all playables regardless of action type
   * @returns {Promise<Array>}
   */
  async resolvePlayables(id, options = {}) {
    const { applySchedule = true, forceAll = false, limit = 0, firstMatch = null } = options;

    // Strip source prefix only when it wraps a known list prefix (same as getList)
    const strippedId = id.replace(/^list:(?=(menu|program|watchlist|query):)/, '');

    const parsed = this._parseId(strippedId);
    if (!parsed) return [];

    const listType = this._getListType(parsed.prefix);
    if (!listType) return [];

    const isWatchlist = listType === 'watchlists';

    // For watchlists, use getList() to get enriched items with watch state,
    // then apply playback filtering (same approach as FolderAdapter)
    if (isWatchlist && this.registry) {
      const list = await this.getList(id);
      if (!list) return [];

      // Cascade sort for version-rotation watchlists
      // Current week: source order ASC (count up)
      // Past items: reverse source order DESC (countdown from where current week starts)
      if (list?.children?.some(c => c.metadata?.versionState)) {
        const tz = this.configService?.getTimezone?.() || 'America/Los_Angeles';
        const todayStr = getCurrentDate(tz, this.now());
        const indexed = new Map(list.children.map((child, index) => [child, { ...child.metadata, index }]));
        list.children.sort((a, b) => compareScheduled(indexed.get(a), indexed.get(b), todayStr));
      }

      // Build resolution tasks (preserving order) then run in parallel batches
      const tasks = [];
      const chapters = new Set();

      for (const child of list.children) {
        // Determine action type from child's actions object
        const hasPlayAction = child.actions?.play && Object.keys(child.actions.play).length > 0;
        const hasQueueAction = child.actions?.queue && Object.keys(child.actions.queue).length > 0;
        const hasOpenAction = child.actions?.open && Object.keys(child.actions.open).length > 0;

        // Skip open/list actions - they're not playable.
        // App item params are intentionally not carried on this watchlist path.
        if (hasOpenAction && !hasPlayAction && !hasQueueAction) {
          continue;
        }

        // Skip items that shouldn't play (watched, on hold, past skipAfter, etc.)
        if (this._shouldSkipForPlayback(child)) {
          continue;
        }

        if (child.metadata?.versionState) {
          if (chapters.has(child.id)) continue;
          chapters.add(child.id);
        }
        const resolved = this.registry.resolve(child.id);
        if (!resolved?.adapter) continue;

        if (!forceAll && hasPlayAction && !hasQueueAction) {
          // Play action: get SINGLE next playable
          tasks.push(() => this._getNextPlayableFromChild(child, resolved).then(item => item ? [item] : []));
        } else {
          // Queue action: get ALL playables
          if (resolved.adapter.resolvePlayables) {
            const canonicalId = `${resolved.adapter.source}:${resolved.localId}`;
            tasks.push(async () => {
              const items = await resolved.adapter.resolvePlayables(canonicalId);
              return (await this._applySequence(canonicalId, items, false)) ?? items;
            });
          }
        }
      }

      // Run in parallel batches to avoid overwhelming external APIs
      const BATCH_SIZE = 10;
      const playables = [];
      for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
        const batch = tasks.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map(fn => fn()));
        for (const items of batchResults) {
          if (items?.length) playables.push(...items);
        }
        if (limit > 0 && playables.length >= limit) break;
      }

      // A finished entry's next-up pick is a restart (see PlexAdapter
      // loadPlayableItemFromKey). While any entry still has something new,
      // finished ones are dropped so the list moves on instead of replaying.
      if (playables.some(item => item?.restarted) && playables.some(item => !item?.restarted)) {
        for (let i = playables.length - 1; i >= 0; i--) {
          if (playables[i]?.restarted) playables.splice(i, 1);
        }
      }

      // Watchlist "never empty" fallback: if all items were filtered out
      // but the list has children, resolve the first child as fallback
      if (playables.length === 0 && list.children?.length > 0) {
        const firstChild = list.children[0];
        const resolved = this.registry.resolve(firstChild.id);
        if (resolved?.adapter) {
          const fallback = await this._getNextPlayableFromChild(firstChild, resolved);
          if (fallback) playables.push(fallback);
        }
      }

      // Inject list identity into resolved playables so queue items carry listId
      for (const item of playables) {
        if (item.metadata) item.metadata.listId = parsed.name;
        else item.metadata = { listId: parsed.name };
      }

      return playables;
    }

    // Non-watchlist: original behavior (programs, menus)
    const listData = this._loadList(listType, parsed.name);
    if (!listData) return [];

    const ctx = this._visibilityCtx();
    const items = listData.sections.filter(s => isShownNow(s, ctx)).flatMap(s => s.items);

    // Build resolution tasks (preserving order) then run sequentially for programs
    const tasks = [];

    for (const item of items) {
      if (item.active === false || !isShownNow(item, ctx)) continue;

      // Apply schedule filtering for programs (if not overridden)
      if (applySchedule && listType === 'programs') {
        // Check item-level applySchedule override
        const shouldApply = item.applySchedule !== false;
        if (shouldApply && !this._matchesToday(item)) {
          continue;
        }
      }

      // Extract content ID from normalized item (play/list/queue/display action keys or legacy input)
      const input = extractContentId(item);
      if (!input) continue;

      // Resolve through registry
      if (this.registry) {
        const resolved = this.registry.resolve(input);
        if (!resolved?.adapter) continue;

        let task = null;
        if (listType === 'programs' && !item.queue) {
          // Programs with play action: pick ONE "next up" item per slot
          const colonIdx = input.indexOf(':');
          const child = { id: input, source: colonIdx !== -1 ? input.substring(0, colonIdx) : 'files' };
          // `shuffle: true` on a single-pick slot means rotation. It used to be
          // read only by queue slots and was ignored here, so the slot served
          // the same next-up item on every run.
          const strategy = item.strategy || (item.shuffle ? 'rotation' : null);
          if (strategy && resolved.adapter.resolvePlayables) {
            // Slot opted into an explicit selection strategy — bypass the
            // default in-progress / first-unwatched cascade and let
            // ItemSelectionService apply the named strategy. allowFallback
            // recycles the pool when fully watched so the slot never goes empty.
            task = () => this._pickViaStrategy(strategy, resolved, child);
          } else {
            task = () => this._getNextPlayableFromChild(child, resolved).then(item => item ? [item] : []);
          }
        } else {
          // Queue action (programs) or menus: return ALL playables
          if (resolved.adapter.resolvePlayables) {
            const canonicalId = `${resolved.adapter.source}:${resolved.localId}`;
            const shouldShuffle = !!item.shuffle;
            task = async () => {
              const resolved_items = await resolved.adapter.resolvePlayables(canonicalId);
              const sequenced = await this._applySequence(canonicalId, resolved_items, shouldShuffle);
              if (sequenced) return sequenced;
              // A source that owns its order (a surround-segments clip shuffle
              // keeping two clips of one concert apart) already shuffled itself.
              if (shouldShuffle && !resolved_items?.preserveOrder && resolved_items?.length > 1) {
                for (let i = resolved_items.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [resolved_items[i], resolved_items[j]] = [resolved_items[j], resolved_items[i]];
                }
              }
              return resolved_items;
            };
          }
        }

        if (task && picksByChance(item)) task = markByChance(task);
        // Params belong to this item's own type, so they go only to an item that is itself
        // an app; an item pointing at a nested list never stamps them onto that list's apps.
        const isApp = resolved.adapter.source === 'app';
        if (task) tasks.push(item.params && isApp ? withAppParamsTask(task, item.params) : task);
      }
    }

    if (firstMatch && listType === 'menus') {
      for (const task of tasks) {
        const entries = await task();
        for (const item of entries ?? []) {
          const match = await firstMatch(item);
          if (match) return [match];
        }
      }
      return [];
    }

    // Run resolution tasks — sequential for programs (order matters), batched for menus
    const BATCH_SIZE = 10;
    const playables = [];
    if (listType === 'programs') {
      // Sequential: program queue order must match config order
      for (let t = 0; t < tasks.length; t++) {
        const items = await tasks[t]();
        if (items?.length) playables.push(...items);
        if (limit > 0 && playables.length >= limit) break;
      }
    } else {
      for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
        const batch = tasks.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map(fn => fn()));
        for (const items of batchResults) {
          if (items?.length) playables.push(...items);
        }
        if (limit > 0 && playables.length >= limit) break;
      }
    }

    // Programs are pre-ordered sequences — flag to skip watch-state reordering
    if (listType === 'programs') {
      playables.preserveOrder = true;
    }

    return playables;
  }

  /**
   * Apply a container's station sequence to its expanded items: pinned head,
   * shuffled (or ordered) songs, station IDs between them. Returns null when
   * the container has no sequence or anything fails, so the caller falls back
   * to its plain expansion.
   * @private
   */
  async _applySequence(containerId, items, shuffle) {
    if (!this.sequenceStore || !Array.isArray(items) || !items.length) return null;
    let sequence = null;
    try { sequence = this.sequenceStore.lookup(containerId); } catch { return null; }
    if (!sequence) return null;
    try {
      const { items: ordered, stats } = await sequenceQueue({
        items,
        sequence,
        random: Math.random,
        // A source that owns its order (a clip shuffle) is never shuffled again.
        orderRest: async (rest) => (shuffle && !items.preserveOrder ? shuffleItems(rest, Math.random) : rest),
        resolveIds: (ids) => this._resolveIdsToPlayables(ids),
      });
      const { unresolved, ...counts } = stats;
      for (const id of unresolved) this.logger?.warn?.('station.ident.unresolved', { containerId, id });
      this.logger?.info?.('station.sequence.applied', { containerId, path: 'list', shuffle, ...counts });
      return ordered;
    } catch (error) {
      this.logger?.warn?.('station.sequence.failed', { containerId, error: error?.message });
      return null;
    }
  }

  /**
   * Resolve each id to its playables through the registry (a container gives
   * all of them); null for anything that does not resolve.
   * @private
   */
  async _resolveIdsToPlayables(ids) {
    const entries = await Promise.all(ids.map(async (id) => {
      try {
        const resolved = this.registry?.resolve(id);
        if (!resolved?.adapter?.resolvePlayables) return [id, null];
        const found = await resolved.adapter.resolvePlayables(`${resolved.adapter.source}:${resolved.localId}`);
        return [id, Array.isArray(found) && found.length ? [...found] : null];
      } catch {
        return [id, null];
      }
    }));
    return new Map(entries);
  }

  /**
   * Resolve a query definition to playable items.
   * Supports query types: freshvideo
   * @param {string} queryName - Query name (e.g., "dailynews")
   * @returns {Promise<Array>}
   * @private
   */
  // Note: Query resolution (query:dailynews etc.) is now handled by QueryAdapter.
  // See __backend/src/1_adapters/content/query/QueryAdapter.mjs

  /**
   * What a search may ask of the lists: free text. Without this the query service
   * treats the source as unable to answer a text search and skips it.
   * @returns {{canonical: string[], specific: string[]}}
   */
  getSearchCapabilities() {
    return { canonical: ['text'], specific: [] };
  }

  /**
   * Search the household's own lists (watchlists, programs, menus) from memory.
   *
   * Lists are few and hand-made, so a hit is the likeliest thing the person meant.
   * Everything read here is already cached by file mtime (_loadList), and nothing
   * asks another adapter, so this answers in about a millisecond.
   *
   * A list is found by, best first:
   *  - its title: no match kind is set; the relevance scorer rates the title and
   *    lifts the list above other sources (RelevanceScoringService LIST_TITLE_BAND)
   *  - its file name or a keyword declared in the list's `metadata.keywords`:
   *    vouched as `listKeyword`, because the title need not carry the words
   *  - an entry inside it (every word a whole word of one entry's title):
   *    vouched as `listItem`, ranked below an exact title elsewhere
   *
   * @param {Object} query
   * @param {string} query.text - Search text
   * @returns {Promise<{items: Array, total: number}>} the shape every source's search answers
   */
  async search({ text }) {
    const q = foldForMatch(text);
    if (q.length < 2) return { items: [], total: 0 };
    const tokens = q.split(' ');
    const compact = q.replace(/ /g, '');

    // Answer from the prebuilt index: no directory scan, no stat, no YAML parse on the
    // request. Only a search that beats the boot build pays for building it, once.
    const index = this._searchIndex ?? await this.prepareSearch().then(() => this._searchIndex);
    if (Date.now() - this._searchIndexBuiltAt > SEARCH_INDEX_STALE_MS) this._refreshSearchIndexInBackground();

    const strong = [];
    const byEntry = [];
    for (const entry of index) {
      let kind = null;
      if (containsAll(entry.title, tokens)) kind = undefined;               // the scorer rates the title
      else if (containsAll(entry.fileName, tokens) || entry.fileName.replace(/ /g, '').includes(compact)
               || entry.keywords.some(k => wordsStartWith(k, tokens))) kind = 'listKeyword';
      else if (entry.itemTitles.some(t => wholeWords(t, tokens))) kind = 'listItem';
      else continue;

      const metadata = { ...entry.item.metadata };
      if (kind) metadata.match = { kind };
      // An ended list (every dated entry past) still shows, below the current ones.
      if (entry.ended) metadata.listEnded = true;
      const result = (kind || entry.ended) ? { ...entry.item, metadata } : entry.item;
      (kind === 'listItem' ? byEntry : strong).push(result);
    }
    // A list that merely holds an entry with these words is clutter beside a list the
    // person named: keep a few, current lists first.
    byEntry.sort((x, y) => Number(!!x.metadata?.listEnded) - Number(!!y.metadata?.listEnded));
    const items = [...strong, ...byEntry.slice(0, strong.length ? LIST_ITEM_CAP_WITH_STRONG : LIST_ITEM_CAP)];
    return { items, total: items.length };
  }

  /**
   * Build the in-memory search index of every watchlist, program and menu: folded
   * title, file name, keywords and entry titles, plus the result item itself. Boot
   * calls this without waiting (ContentQueryService.prepareSearch), so a search never
   * waits on file IO. The index swaps in whole; a failed rebuild keeps the old one.
   * @returns {Promise<{entries: number}>}
   */
  async prepareSearch() {
    if (this._searchIndexBuild) return this._searchIndexBuild;
    this._searchIndexBuild = (async () => {
      const entries = [];
      const today = getCurrentDate(this._visibilityCtx().timeZone, this.now());
      for (const prefix of ['watchlist', 'program', 'menu']) {
        const listType = this._getListType(prefix);
        for (const name of this._getAllListNames(listType)) {
          const listData = this._loadList(listType, name);
          if (!listData) continue;
          const item = await this.getItem(`${prefix}:${name}`, { resolveThumbnail: false });
          if (!item) continue;
          entries.push({
            item,
            title: foldForMatch(listData.title && listData.title !== name ? listData.title : formatListTitle(name)),
            fileName: foldForMatch(name),
            keywords: keywordsOf(listData),
            itemTitles: (listData.sections || []).flatMap(sec => (sec.items || []).map(it => foldForMatch(it.title || it.label))).filter(Boolean),
            ended: listHasEnded(listData, today),
          });
        }
      }
      this._searchIndex = entries;
      this._searchIndexBuiltAt = Date.now();
      return { entries: entries.length };
    })().finally(() => { this._searchIndexBuild = null; });
    return this._searchIndexBuild;
  }

  /** Rebuild the index off the request path so an edited list shows up in later searches. */
  _refreshSearchIndexInBackground() {
    this._searchIndexBuiltAt = Date.now(); // one refresh per window, even if it fails
    this.prepareSearch().catch((err) => this.logger?.warn?.('list.search-index.refresh-failed', { error: err?.message }));
  }

  /**
   * Clear cached data
   */
  clearCache() {
    this._listCache.clear();
    this._nomusicCache = {};
    this._searchIndex = null;
  }

  /**
   * @param {string} id
   * @returns {Promise<string>}
   */
  async getStoragePath(id) {
    const parsed = this._parseId(id);
    if (!parsed) return 'list';

    // For watchlist prefix, use folder-style storage path for backward compatibility
    if (parsed.prefix === 'watchlist') {
      return `folder_${parsed.name.replace(/[^a-zA-Z0-9]/g, '_')}`;
    }

    return `list_${parsed.prefix}`;
  }

  // ---------------------------------------------------------------------------
  // Sibling resolution (ISiblingsCapable)
  // ---------------------------------------------------------------------------

  /** @type {Set<string>} Known list type prefixes */
  static #LIST_PREFIXES = new Set(['menu', 'program', 'watchlist', 'query', 'list']);

  /**
   * Resolve siblings for list items.
   * When the request targets a list-type prefix root (e.g., "menu:"),
   * returns all lists of that type as siblings.
   * Returns null for specific list items to let the default fallback handle them.
   *
   * @param {string} compoundId - e.g., "menu:fhe", "menu:", "watchlist:"
   * @returns {Promise<{parent: Object, items: Array}|null>}
   */
  async resolveSiblings(compoundId) {
    const colonIdx = compoundId.indexOf(':');
    const prefix = colonIdx !== -1 ? compoundId.substring(0, colonIdx) : compoundId;
    const name = colonIdx !== -1 ? compoundId.substring(colonIdx + 1) : '';

    if (!ListAdapter.#LIST_PREFIXES.has(prefix)) {
      return null; // Not a recognized list prefix
    }

    // Normalize 'list' → 'menu'
    const listPrefix = prefix === 'list' ? 'menu' : prefix;

    // If a specific list name is given, find its siblings (other lists of same type)
    // If no name (root request), list all of this type
    const listResult = await this.getList(`${listPrefix}:`);
    const listItems = Array.isArray(listResult) ? listResult : (listResult?.children || []);
    const titleized = listPrefix.charAt(0).toUpperCase() + listPrefix.slice(1);
    const parent = {
      id: `${listPrefix}:`,
      title: `${titleized}s`,
      source: 'list',
      thumbnail: listItems[0]?.thumbnail || null,
      parentId: null,
      libraryId: null
    };

    return { parent, items: listItems };
  }
}

export default ListAdapter;
