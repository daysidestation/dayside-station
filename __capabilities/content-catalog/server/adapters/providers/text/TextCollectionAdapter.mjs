// __capabilities/content-catalog/server/adapters/providers/text/TextCollectionAdapter.mjs
import { isNonTalkTitle, canonicalTextId, textKindOf, scriptureProgressKey } from '../../../domain/text/textIds.mjs';
import { conferenceLabel, CONFERENCE_SERIES_TITLES } from '../../../domain/text/conferenceNames.mjs';
import { mapBounded } from '../../boundedMap.mjs';
import { titleCase } from '../../../domain/text/scriptureBooks.mjs';
import { speakerName, speakerSlug } from '../../../domain/text/speakers.mjs';

/** How long a built level is served before it is built again (stale answers while it rebuilds). */
const LEVEL_TTL_MS = 10 * 60 * 1000;

/** After a failed or empty build, how long before the level is built again. */
const RETRY_MS = 60 * 1000;

/** Children read at once when a level is built (chapters, talks, poems). */
const CHILD_READS = 8;

/** The words-in-the-text search's own budget inside home (spec 10.5, 15). */
const TEXT_SEARCH_BUDGET_MS = 150;

/** Results a text search answers when the query names no `take`. */
const TEXT_SEARCH_TAKE = 20;

/** Lowercase words, "&" as "and", apostrophes dropped (TextIndex folds the same way). */
function queryWords(text) {
  const s = String(text ?? '').toLowerCase().replace(/&/g, ' and ').replace(/['‘’ʼ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return s ? s.split(' ') : [];
}

/**
 * The adapter and local id that answer a text item's canonical id with its playable
 * item (a talk through readalong, as the browse levels read it: spec B7).
 */
function childOf(id) {
  const s = String(id);
  if (s.startsWith('talk:')) return { adapter: 'readalong', localId: `talks/${s.slice('talk:'.length)}` };
  if (s.startsWith('readalong:')) return { adapter: 'readalong', localId: s.slice('readalong:'.length) };
  if (s.startsWith('singalong:')) return { adapter: 'singalong', localId: s.slice('singalong:'.length) };
  return null;
}

/**
 * A level whose source answered nothing it should have (a scripture index with no
 * chapters, a conference whose videos are all missing: a mount away). Never cached:
 * a build that ends here is a failed build.
 */
class EmptyLevel extends Error {
  constructor(id) { super(`empty level ${id}`); this.name = 'EmptyLevel'; }
}

const ROOT_TITLES = { scripture: 'Scripture', hymn: 'Hymns', poem: 'Poems' };

/** Progress files that held scripture before scriptures.yml (ReadalongAdapter._collectProgress). */
const OLDER_SCRIPTURE_PROGRESS = ['readalong', 'narrated'];

/** A path segment that can name a folder: no traversal, no separators. */
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9_-]*$/i;

/** "genesis@esv" → ["genesis", "esv"]: a canon level's edition rides on its id's last segment (spec 2026-12-15). */
function splitEdition(localId) {
  const at = localId.lastIndexOf('@');
  return at < 0 ? [localId, null] : [localId.slice(0, at), localId.slice(at + 1)];
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const minutes = (sec) => `${Math.max(1, Math.round(sec / 60))} min`;
const lineOf = (...parts) => parts.filter(Boolean).join(' · ');

/** A canon level's edition switch (spec 2026-12-15): the edition it shows, the editions that hold it, their scope. */
export function editionFields(level) {
  return level?.editions ? { edition: level.edition, editionScope: level.editionScope, editions: level.editions } : {};
}

function container(id, title, line2, kind, metadata = null) {
  return { id, title, line2, kind, playable: false, browsable: true, ...(metadata ? { metadata } : {}) };
}

/** The media facts (kind, words, place, relations, picture shape) an item's source gave it. */
const MEDIA_FACT_KEYS = ['mediaKind', 'mediaTerms', 'itemIndex', 'itemCount', 'parentIndex', 'relations', 'artShape'];
function mediaFactsOf(item) {
  const meta = item?.metadata ?? {};
  const facts = {};
  for (const key of MEDIA_FACT_KEYS) if (meta[key] != null) facts[key] = meta[key];
  return facts;
}

/** A collection's own media facts (its manifest's kind and terms), or null. */
function collectionMediaOf(adapter, collection) {
  try { return typeof adapter?.collectionMedia === 'function' ? adapter.collectionMedia(collection) : null; } catch { return null; }
}

/** The row with `thumbnail` when there is one; no field otherwise. */
function withThumbnail(row, thumbnail) {
  return thumbnail ? { ...row, thumbnail } : row;
}

/** `<vol>/<verseId>` for a scripture progress key in any of its forms (textIds). */
const scriptureKey = scriptureProgressKey;

/** 0..1 heard from a progress record (`percent`, else playhead over duration). */
function heardFraction(state) {
  if (!state) return 0;
  let fraction = state.percent == null ? NaN : Number(state.percent) / 100;
  if (!Number.isFinite(fraction) && state.duration > 0) fraction = Number(state.playhead) / state.duration;
  return Number.isFinite(fraction) ? fraction : 0;
}

const roundFraction = (fraction) => Math.min(1, Math.round(fraction * 1000) / 1000);

/** An item with metadata.match set, the original left untouched (same prototype, so isPlayable stays). */
function withMatch(item, match) {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(item)), item);
  copy.metadata = { ...(item.metadata || {}), match };
  // A talk row's second line is the cleaned speaker (spec 10.2), as local-content search answers it.
  if (copy.metadata.textKind === 'talk' && copy.metadata.speaker) copy.subtitle = copy.metadata.speaker;
  return copy;
}

/** An item with metadata.listId set, the original left untouched (same prototype, so isPlayable stays). */
function withListId(item, listId) {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(item)), item);
  copy.metadata = { ...(item.metadata || {}), listId };
  return copy;
}

/**
 * The `text:` content source (plan P12, spec 8.2): the phone's Read along library.
 *
 * | id | kind | rows |
 * |---|---|---|
 * | `text:scripture` | collection | the volumes in canon order, "66 books" |
 * | `text:scripture/<vol>` | collection | its books in canonical order, "22 chapters" |
 * | `text:scripture/<vol>/<book>` | book | chapters in the volume's default text version |
 * | `text:talk/<series>` | collection | conferences newest first, "33 talks" |
 * | `text:talk/<series>/<conf>` | series | talks in file-number order, "<speaker> · <m> min" |
 * | `text:talk/speaker/<slug>` | series | a speaker's talks, newest conference first, "<conference> · <m> min" |
 * | `text:hymn` | collection | hymns by number (they play alone) |
 * | `text:poem` | collection | poem collections, "<n> poems" |
 * | `text:poem/<coll>` | series | poems, "<author> · <m> min" |
 *
 * Rows come from the readalong adapter (scripture chapter index, talks, poems) and the
 * singalong adapter (hymns), looked up in the registry per call. Non-talks
 * (isNonTalkTitle) are left out. A level's rows are built once and served for
 * LEVEL_TTL_MS (a stale level is answered while the next one builds); progress is
 * read on every answer. A book, a conference and a poem collection are containers:
 * their playables carry `metadata.listId` = the container id, so speed memory and
 * Continue treat them as one collection, and they queue in their own order.
 */
export class TextCollectionAdapter {
  #registry;
  #progress;
  #logger;
  #now;
  #ttlMs;
  #retryMs;
  #textIndex;
  /** The household's edition per canon collection and volume (/admin): `{scripture: {ot: 'esv'}}`, or null. */
  #editionDefaults;
  /** @type {WeakMap<object, Map<string, string>>} `<vol>/<unit key>` → book level id, per canon answer */
  #bookByKey = new WeakMap();
  /** @type {Map<string, {level?: object, builtAt?: number, building?: Promise, failedAt?: number, error?: Error}>} */
  #levels = new Map();

  /**
   * @param {object} deps
   * @param {{get: Function, resolve: Function}} deps.registry - the content source registry
   * @param {{findProgress: Function}} [deps.mediaProgressMemory]
   * @param {object} [deps.logger]
   * @param {() => number} [deps.now]
   * @param {number} [deps.ttlMs]
   * @param {{build: Function, query: Function, ready: boolean}} [deps.textIndex] - the
   *   words-in-the-text index (TextSearchIndex); without it the source searches nothing
   */
  constructor({ registry, mediaProgressMemory = null, logger = null, now = Date.now, ttlMs = LEVEL_TTL_MS, retryMs = RETRY_MS, textIndex = null, editionDefaults = null } = {}) {
    if (!registry?.get) throw new TypeError('TextCollectionAdapter requires registry');
    this.#registry = registry;
    this.#progress = mediaProgressMemory;
    this.#logger = logger;
    this.#now = now;
    this.#ttlMs = ttlMs;
    this.#retryMs = retryMs;
    this.#textIndex = textIndex;
    this.#editionDefaults = typeof editionDefaults === 'function' ? editionDefaults : () => null;
  }

  get source() { return 'text'; }

  get prefixes() { return [{ prefix: 'text' }]; }

  canResolve(id) { return String(id).startsWith('text:'); }

  /** Ordered like a readalong collection. */
  getContainerType() { return 'watchlist'; }

  /**
   * A level as a container item (`/info`, `/display`), or null.
   * @param {string} id
   */
  async getItem(id) {
    const level = await this.#level(this.#localId(id));
    if (!level) return null;
    return {
      id: level.id, source: 'text', title: level.title, itemType: 'container', type: level.kind,
      ...(level.thumbnail ? { thumbnail: level.thumbnail } : {}),
      ...(level.metadata ? { metadata: level.metadata } : {}),
    };
  }

  /**
   * A browse level (spec 8.2): `{ id, title, kind, parents, items, total }`, or null
   * for an id that is not one.
   * @param {string} id - `text:<path>` or the local `<path>`
   */
  async getList(id) {
    const level = await this.#level(this.#localId(id));
    if (!level) return null;
    const heard = level.kind === 'book' ? await this.#scriptureHeard(level) : null;
    const items = await Promise.all(level.rows.map(row => this.#withProgress(row, heard)));
    return {
      id: level.id,
      source: 'text',
      itemType: 'container',
      title: level.title,
      kind: level.kind,
      ...(level.thumbnail ? { thumbnail: level.thumbnail } : {}),
      ...(level.metadata ? { metadata: level.metadata } : {}),
      parents: level.parents,
      items,
      total: items.length,
      ...editionFields(level),
    };
  }

  /**
   * The playables of a book, a conference or a poem collection, in order, each with
   * `metadata.listId` = this id. Anything else (hymns, the upper levels) is not a
   * container: []. The array is marked `orderedWork`, so the queue keeps its order.
   * @param {string} id
   */
  async resolvePlayables(id) {
    const localId = this.#localId(id);
    const level = await this.#level(localId);
    if (!level?.children) return [];
    const items = (await mapBounded(level.children, ref => this.#child(ref), { limit: CHILD_READS }))
      .filter(item => item && (typeof item.isPlayable !== 'function' || item.isPlayable()))
      .map(item => withListId(item, level.id));
    return Object.assign(items, { orderedWork: true });
  }

  /**
   * The collection a text item belongs to, for Continue listening (spec 8.4, B9): a
   * scripture chapter's book (`text:scripture/<vol>/<book>`, found in the chapter index
   * by volume and first verse, so a chapter heard in any text version or recording
   * names the same book), a talk's conference (`text:talk/<series>/<conf>`), a poem's
   * collection (`text:poem/<coll>`). Hymns, containers and anything else: null.
   * @param {string} contentId - any id form (canonicalTextId)
   * @returns {Promise<string|null>}
   */
  async containerOf(contentId) {
    const id = canonicalTextId(contentId);
    const kind = textKindOf(id);
    if (kind === 'talk') {
      const parts = id.slice('talk:'.length).split('/');
      return parts.length === 3 && parts.every(p => SAFE_SEGMENT.test(p)) ? `text:talk/${parts[0]}/${parts[1]}` : null;
    }
    if (kind === 'poem') {
      const parts = id.slice('readalong:poetry/'.length).split('/');
      return parts.length === 2 && SAFE_SEGMENT.test(parts[0]) ? `text:poem/${parts[0]}` : null;
    }
    const key = kind === 'scripture' ? scriptureKey(id) : null;
    if (!key) return null;
    const collection = id.slice('readalong:'.length).split('/')[0];
    return this.#booksByKey(collection)?.get(key) ?? null;
  }

  /** `<vol>/<unit key>` → the book level holding it, from the canon outline (a chapter in any edition names one book). */
  #booksByKey(collection) {
    const canon = this.#canonOf(collection);
    if (!canon) return null;
    let books = this.#bookByKey.get(canon);
    if (!books) {
      books = new Map();
      for (const volume of canon.volumes) {
        for (const book of volume.books) {
          for (const key of book.first) books.set(`${volume.id}/${key}`, `text:${collection}/${volume.id}/${book.id}`);
        }
      }
      this.#bookByKey.set(canon, books);
    }
    return books;
  }

  #canonOf(collection) {
    const readalong = this.#readalong();
    try { return typeof readalong?.canon === 'function' ? readalong.canon(collection) : null; } catch { return null; }
  }

  /**
   * Builds every level ahead of the first browse (called once at boot, in the
   * background): the roots, then each level below them, one sibling at a time so the
   * chapter and video reads stay few at once. A book or a conference read cold takes
   * one to four seconds (each chapter or talk is read for its length); warmed, every
   * level answers from memory, and a stale level is answered while it rebuilds.
   * Then the hymns' lengths are read from their audio (singalong songDurations, a few
   * at a time, kept) and the hymn level is built again with its minutes; the request
   * path never reads a hymn's audio.
   * Logged `text.browse.warmed {levels, hymnLengths, ms}`. The words-in-the-text index
   * (when one is given) is built at the same time, and the scripture chapter-heading
   * cache is filled (readalong warmHeadingCache, yielding per chapter); see `search`.
   * @returns {Promise<{entries: number}>}
   */
  async prepareSearch() {
    // The words-in-the-text index builds beside the browse warm-up (both bounded and
    // yielding); a failed build is logged and leaves search answering nothing.
    const indexing = this.#textIndex
      ? this.#textIndex.build().catch((error) => {
        this.#logger?.warn?.('text.index.failed', { error: String(error?.message ?? error) });
      })
      : Promise.resolve();
    // The scripture chapter headings too: a cold heading search reads every chapter file.
    const readalong = this.#readalong();
    const headings = typeof readalong?.warmHeadingCache === 'function'
      ? Promise.resolve().then(() => readalong.warmHeadingCache()).catch((error) => {
        this.#logger?.warn?.('text.headings.warm-failed', { error: String(error?.message ?? error) });
      })
      : Promise.resolve();
    const warmed = await this.#warmBrowse();
    await Promise.all([indexing, headings]);
    return warmed;
  }

  /**
   * The words in the text (spec 10.4): only for a query of two or more words; each hit
   * is its chapter, talk, hymn or poem item with `metadata.match = {kind: 'phrase' |
   * 'words', block, snippet, verse?}`, one per item, exact phrases first. Answers
   * nothing until the index is built. Logs `text.search` (debug: word count, hits by
   * kind, ms, indexMs) and `text.search.slow` (warn) when the index scan passed its
   * 150 ms budget or was cut short; never the query.
   * @param {{text?: string, take?: number}} query
   * @returns {Promise<{items: Array, total: number}>}
   */
  async search(query = {}) {
    const words = queryWords(query.text);
    const collections = await this.#poemCollectionsNamed(query.text);
    if (words.length < 2 || !this.#textIndex) return { items: collections, total: collections.length };
    const started = performance.now();
    const take = Number(query.take) > 0 ? Number(query.take) : TEXT_SEARCH_TAKE;
    const { hits, truncated } = await this.#textIndex.query(words, { limit: take, budgetMs: TEXT_SEARCH_BUDGET_MS });
    const indexMs = Math.round(performance.now() - started);
    const built = await mapBounded(hits, async (hit) => {
      const item = await this.#child(childOf(hit.docId) ?? {});
      if (!item) return null;
      const match = {
        kind: hit.phrase ? 'phrase' : 'words',
        block: hit.block,
        ...(hit.label ? { verse: hit.label } : {}),
        ...(hit.snippet ? { snippet: hit.snippet } : {}),
      };
      return withMatch(item, match);
    }, { limit: CHILD_READS });
    const items = built.filter(Boolean);
    const ms = Math.round(performance.now() - started);
    const counts = { scripture: 0, talk: 0, hymn: 0, poem: 0 };
    for (const item of items) {
      const kind = item.metadata?.textKind;
      if (kind in counts) counts[kind] += 1;
    }
    this.#logger?.debug?.('text.search', { words: words.length, hits: counts, ms, indexMs, truncated });
    // Slow is the index's own budget (spec 10.5): its scan, not the item reads after it.
    if (indexMs > TEXT_SEARCH_BUDGET_MS || truncated) {
      this.#logger?.warn?.('text.search.slow', { ms, indexMs, truncated, words: words.length });
    }
    return { items: [...collections, ...items], total: collections.length + items.length };
  }

  /** Poem collections whose name holds the typed words ("remedy"). */
  async #poemCollectionsNamed(text) {
    const typed = String(text ?? '').trim().toLowerCase();
    if (typed.length < 3) return [];
    const level = await this.#level('poem').catch(() => null);
    return (level?.rows ?? []).filter((row) => row.title.toLowerCase().includes(typed)).map((row) => ({
      id: row.id,
      source: 'text',
      localId: this.#localId(row.id),
      title: row.title,
      itemType: 'container',
      childCount: parseInt(row.line2, 10) || 0,
      thumbnail: row.thumbnail ?? null,
      metadata: { ...(row.metadata ?? {}), type: 'collection', textKind: 'poem' },
    }));
  }

  /** Search capabilities for the content query service. */
  getSearchCapabilities() {
    return { canonical: ['text'], specific: [] };
  }

  async #warmBrowse() {
    const started = this.#now();
    let built = 0;
    const warm = async (localId) => {
      const level = await this.#level(localId).catch(() => null);
      if (!level) return;
      built += 1;
      for (const row of level.rows) {
        if (row.browsable && row.id.startsWith('text:')) await warm(this.#localId(row.id));
      }
    };
    await Promise.all(['scripture', 'talk/ldsgc', 'hymn', 'poem'].map(warm));
    let hymnLengths = 0;
    const singalong = this.#singalong();
    if (typeof singalong?.songDurations === 'function') {
      try {
        hymnLengths = (await singalong.songDurations('hymn'))?.size ?? 0;
        this.#levels.delete('hymn');
        await this.#level('hymn').catch(() => null);
      } catch (error) {
        this.#logger?.warn?.('text.browse.hymn-lengths-failed', { error: String(error?.message ?? error) });
      }
      // Every other songbook's lengths too (Primary, sacred): a book queued whole on a screen reads them
      // from this cache, not from each song's audio.
      try {
        const books = ((await singalong.getList?.(''))?.items ?? [])
          .map((item) => String(item?.id ?? '').replace(/^singalong:/, ''))
          .filter((book) => book && book !== 'hymn' && !book.includes('/'));
        for (const book of books) await singalong.songDurations(book);
      } catch (error) {
        this.#logger?.warn?.('text.browse.song-lengths-failed', { error: String(error?.message ?? error) });
      }
    }
    this.#logger?.info?.('text.browse.warmed', { levels: built, hymnLengths, ms: Math.round(this.#now() - started) });
    return { entries: built };
  }

  // ---------------------------------------------------------------------------

  #localId(id) {
    return String(id ?? '').replace(/^text:/, '').replace(/\/+$/, '');
  }

  #readalong() { return this.#registry.get('readalong') ?? null; }

  #singalong() { return this.#registry.get('singalong') ?? null; }

  /**
   * A built level from the cache: fresh, or stale while the next one builds. A failed
   * or empty build keeps the previous good level, is logged once, and is not tried
   * again for retryMs (a level never built answers that failure meanwhile).
   */
  async #level(localId) {
    const [plain, edition] = splitEdition(localId);
    const segments = plain.split('/');
    if (!plain || !segments.every(s => SAFE_SEGMENT.test(s)) || (edition != null && !SAFE_SEGMENT.test(edition))) return null;
    const now = this.#now();
    const entry = this.#levels.get(localId) ?? {};
    if (entry.level && now - entry.builtAt < this.#ttlMs) return entry.level;
    if (entry.building) return entry.level ?? entry.building;
    if (entry.failedAt != null && now - entry.failedAt < this.#retryMs) {
      if (entry.level) return entry.level;
      throw entry.error;
    }
    const building = this.#build(segments, edition).then((level) => {
      if (level) this.#levels.set(localId, { level, builtAt: this.#now() });
      else this.#levels.delete(localId);
      return level;
    }, (error) => {
      const kept = this.#levels.get(localId) ?? {};
      this.#levels.set(localId, { level: kept.level, builtAt: kept.builtAt, failedAt: this.#now(), error });
      if (error instanceof EmptyLevel) this.#logger?.warn?.('text.browse.empty-level', { id: `text:${localId}` });
      else this.#logger?.warn?.('text.browse.build-failed', { path: localId, error: String(error?.message ?? error) });
      throw error;
    });
    this.#levels.set(localId, { level: entry.level, builtAt: entry.builtAt, building });
    if (entry.level) {
      building.catch(() => {});
      return entry.level;
    }
    return building;
  }

  async #build([root, ...rest], edition = null) {
    if (this.#canonOf(root)) return this.#canon(root, rest, edition);
    if (edition != null) return null;
    if (root === 'talk') return this.#talks(rest);
    if (root === 'hymn' && rest.length === 0) return this.#hymns();
    if (root === 'poem') return this.#poems(rest);
    return null;
  }

  // ----- canon texts (spec 2026-12-15) --------------------------------------------
  //
  // A collection whose manifest says `presentation: canon` (scripture today; a play or a constitution the same way):
  // volumes → books → numbered units, all from its outline (data). The edition is a setting, not a level: a volume or
  // a book level takes `@<edition>` on its id, answers the editions that hold its volume, and lists that edition's
  // units. Nothing here names a text, a book or a volume.

  /** The edition a volume level shows: the one asked for when the volume holds it, else the household's, else the volume's. */
  #editionFor(collection, volume, asked) {
    const held = (id) => id && volume.editions.some((e) => e.id === id);
    if (held(asked)) return asked;
    const household = this.#editionDefaults()?.[collection]?.[volume.id];
    if (held(household)) return household;
    return volume.defaultEdition;
  }

  async #canon(collection, rest, asked) {
    if (rest.length > 2) return null;
    const readalong = this.#readalong();
    const canon = this.#canonOf(collection);
    const media = collectionMediaOf(readalong, collection);
    const unitWord = (book) => String(book?.unit || canon.levels[canon.levels.length - 1] || 'chapter').toLowerCase();
    const unitWords = (book, n) => plural(n, unitWord(book), `${unitWord(book)}s`);
    // A book is listed when some edition of its volume holds one of its units; a volume when it has such a book.
    const heldBooks = (volume) => volume.books.filter((b) => b.first.some((k) => volume.editions.some((e) => e.keys.has(k))));
    const rootTitle = readalong?._loadManifest?.(collection)?.title || ROOT_TITLES[collection] || titleCase(collection);
    const root = { id: `text:${collection}`, title: rootTitle, ...(media ? { metadata: media } : {}) };

    // A volume's cover (its folder's cover.jpg, else the collection's), on its row, its books' rows and its pages.
    const coverOf = async (volumeId) => {
      if (typeof readalong?.volumeThumbnail !== 'function') return null;
      try { return (await readalong.volumeThumbnail(collection, volumeId)) || null; } catch { return null; }
    };

    if (rest.length === 0) {
      if (asked != null) return null;
      const covers = await Promise.all(canon.volumes.map((v) => coverOf(v.id)));
      const rows = canon.volumes.map((v, i) => {
        const n = heldBooks(v).length;
        return n ? withThumbnail(container(`text:${collection}/${v.id}`, v.title, plural(n, 'book', 'books'), 'collection', media), covers[i]) : null;
      }).filter(Boolean);
      if (!rows.length) throw new EmptyLevel(root.id);
      return { ...root, kind: 'collection', parents: [], rows };
    }

    const volume = canon.volumes.find((v) => v.id === rest[0]);
    if (!volume || !volume.editions.length) return null;
    const edition = this.#editionFor(collection, volume, asked);
    const chosen = volume.editions.find((e) => e.id === edition);
    // The level says which edition it shows and which it could: the phone's switch in the bar (spec §5).
    const editions = {
      edition,
      editionScope: `text:${collection}/${volume.id}`,
      editions: volume.editions.map((e) => ({ id: e.id, title: e.title, ...(e.textOnly ? { textOnly: true } : {}) })),
    };
    const suffix = asked != null ? `@${edition}` : '';
    const volumeRef = { id: `text:${collection}/${volume.id}`, title: volume.title, ...(media ? { metadata: media } : {}) };
    const cover = await coverOf(volume.id);

    if (rest.length === 1) {
      const rows = heldBooks(volume).map((b) => withThumbnail(container(`text:${collection}/${volume.id}/${b.id}${suffix}`, b.title,
        unitWords(b, b.first.length), 'book', media), cover));
      return withThumbnail({ ...volumeRef, id: `${volumeRef.id}${suffix}`, kind: 'collection', parents: [root], rows, ...editions }, cover);
    }

    const book = volume.books.find((b) => b.id === rest[1]);
    if (!book || !heldBooks(volume).includes(book)) return null;
    const id = `text:${collection}/${volume.id}/${book.id}`;
    const localIdOf = (key) => `${collection}/${volume.id}/${edition}/${key}`;
    const units = book.first.map((key, i) => ({ n: i + 1, key, held: chosen.keys.has(key) }));
    // Each held unit is read for its length, a few at a time, so the reads never hold the event loop.
    const items = await mapBounded(units, (u) => (u.held ? readalong.getItem(localIdOf(u.key)).catch(() => null) : null), { limit: CHILD_READS });
    if (units.some((u) => u.held) && items.every((item) => !item)) throw new EmptyLevel(id);
    const rows = units.map((u, i) => {
      const item = items[i];
      const title = `${book.title} ${u.n}`;
      if (!item) {
        // Not in this edition: shown, not playable, so the grid keeps its numbers (spec §5).
        return { id: `readalong:${localIdOf(u.key)}`, title, line2: `Not in ${chosen.title}`, kind: 'scripture',
          playable: false, browsable: false, unavailable: true, chapter: u.n };
      }
      const durationSec = Number(item?.duration) > 0 ? Math.round(item.duration) : null;
      return this.#playableRow({
        id: `readalong:${localIdOf(u.key)}`,
        title,
        line2: durationSec ? minutes(durationSec) : (chosen.textOnly ? 'Text only' : ''),
        kind: 'scripture',
        listId: id,
        durationSec,
        chapter: u.n,
        metadata: { ...mediaFactsOf(item), itemIndex: u.n, itemCount: book.first.length },
      });
    });
    return {
      id: `${id}${suffix}`,
      title: book.title,
      kind: 'book',
      ...(cover ? { thumbnail: cover } : {}),
      ...(media ? { metadata: media } : {}),
      parents: [root, { ...volumeRef, id: `${volumeRef.id}${suffix}` }],
      rows,
      children: units.filter((u, i) => items[i]).map((u) => ({ adapter: 'readalong', localId: localIdOf(u.key) })),
      ...editions,
    };
  }

  // ----- talks ---------------------------------------------------------------

  async #talkEntries(readalong, folder) {
    return ((await readalong.talkEntries(folder)) || []).filter(entry => !isNonTalkTitle(entry.title));
  }

  async #talks(rest) {
    const readalong = this.#readalong();
    if (typeof readalong?.talkEntries !== 'function' || rest.length < 1 || rest.length > 2) return null;
    if (rest[0] === 'speaker') return rest.length === 2 ? this.#speakerTalks(readalong, rest[1]) : null;
    const [series, conf] = rest;
    const media = collectionMediaOf(readalong, 'talks');
    const seriesLevel = { id: `text:talk/${series}`, title: CONFERENCE_SERIES_TITLES[series] || titleCase(series), ...(media ? { metadata: media } : {}) };

    if (!conf) {
      const conferences = readalong.talkConferences?.(series) || [];
      if (!conferences.length) return null;
      const rows = [];
      for (const name of conferences) {
        const n = (await this.#talkEntries(readalong, `${series}/${name}`)).length;
        if (n) rows.push(container(`text:talk/${series}/${name}`, conferenceLabel(name) || name, plural(n, 'talk', 'talks'), 'series', media));
      }
      if (!rows.length) return this.#noTalks(readalong, series, seriesLevel.id);
      return { ...seriesLevel, kind: 'collection', parents: [], rows };
    }

    const id = `text:talk/${series}/${conf}`;
    const entries = await this.#talkEntries(readalong, `${series}/${conf}`);
    if (!entries.length) return this.#noTalks(readalong, series, id);
    const items = await mapBounded(entries, e => readalong.getItem(`talks/${e.localId}`).catch(() => null), { limit: CHILD_READS });
    const rows = [];
    const children = [];
    entries.forEach((entry, i) => {
      const item = items[i];
      if (!item) return;
      const durationSec = Number(item.duration) > 0 ? Math.round(item.duration) : null;
      // The byline from the talk's own YAML (metadata.speaker is the byline alone).
      const speaker = item.metadata?.speaker || null;
      // Session only when the talk's YAML names one (plan P2, as metadata.session).
      const session = item.metadata?.session || entry.session || null;
      rows.push(this.#playableRow({
        id: item.id,
        title: entry.title,
        line2: lineOf(speaker, durationSec ? minutes(durationSec) : null),
        kind: 'talk',
        listId: id,
        durationSec,
        ...(session ? { session } : {}),
        metadata: { ...mediaFactsOf(item), itemIndex: rows.length + 1, itemCount: entries.length },
      }));
      children.push({ adapter: 'readalong', localId: `talks/${entry.localId}` });
    });
    if (!rows.length) return this.#noTalks(readalong, series, id);
    return { id, title: conferenceLabel(conf) || conf, kind: 'series', ...(media ? { metadata: media } : {}), parents: [seriesLevel], rows, children };
  }

  /**
   * A speaker's talks (`text:talk/speaker/<slug>`, the search's speaker row, spec 10.2,
   * 10.3): every series' conferences newest first, each in file-number order, the
   * talks whose byline is this person (speakerSlug, whatever the office title), from
   * the same entries as a conference (non-talks and talks without video left out).
   * Queues as a container (children), each talk with listId = this level.
   */
  async #speakerTalks(readalong, slug) {
    const id = `text:talk/speaker/${slug}`;
    const seriesList = typeof readalong.talkSeries === 'function' ? readalong.talkSeries() : ['ldsgc'];
    const found = [];
    for (const series of seriesList) {
      for (const conf of readalong.talkConferences?.(series) || []) {
        for (const entry of await this.#talkEntries(readalong, `${series}/${conf}`)) {
          if (entry.speaker && speakerSlug(entry.speaker) === slug) found.push({ entry, conf });
        }
      }
    }
    if (!found.length) return null;
    const items = await mapBounded(found, ({ entry }) => readalong.getItem(`talks/${entry.localId}`).catch(() => null), { limit: CHILD_READS });
    const rows = [];
    const children = [];
    found.forEach(({ entry, conf }, i) => {
      const item = items[i];
      if (!item) return;
      const durationSec = Number(item.duration) > 0 ? Math.round(item.duration) : null;
      rows.push(this.#playableRow({
        id: item.id,
        title: entry.title,
        line2: lineOf(conferenceLabel(conf) || conf, durationSec ? minutes(durationSec) : null),
        kind: 'talk',
        listId: id,
        durationSec,
        metadata: mediaFactsOf(item),
      }));
      children.push({ adapter: 'readalong', localId: `talks/${entry.localId}` });
    });
    if (!rows.length) return null;
    return { id, title: speakerName(found[0].entry.speaker), kind: 'series', parents: [], rows, children };
  }

  /**
   * A series or conference with no talk to play. With no video anywhere under the
   * series the media mount is away: a failed build (EmptyLevel). Otherwise the
   * videos are not downloaded yet, or it holds only non-talks: no level (404).
   */
  async #noTalks(readalong, series, id) {
    let present = true;
    try { present = (await readalong.talkVideosPresent?.(series)) ?? true; } catch { present = true; }
    if (!present) throw new EmptyLevel(id);
    return null;
  }

  // ----- hymns ---------------------------------------------------------------

  async #hymns() {
    const singalong = this.#singalong();
    if (typeof singalong?.songEntries !== 'function') return null;
    const songs = await singalong.songEntries('hymn');
    if (!songs.length) {
      // A household with no hymn folder has no hymns: absent, not failed.
      if (singalong.hasCollection?.('hymn') === false) return null;
      throw new EmptyLevel('text:hymn');
    }
    const media = collectionMediaOf(singalong, 'hymn');
    // A hymn's length is read from its audio by the boot warm-up (songDurations), never
    // here; until then a row shows no minutes (the phone then shows none).
    const rows = songs.map((song) => {
      const durationSec = Number(singalong.songDuration?.('hymn', song.number)) > 0
        ? Math.round(singalong.songDuration('hymn', song.number)) : null;
      return this.#playableRow({
        id: song.id, title: song.title, line2: durationSec ? minutes(durationSec) : '', kind: 'hymn', durationSec, number: song.number,
        metadata: { ...(media || {}), itemIndex: song.number },
      });
    });
    return { id: 'text:hymn', title: ROOT_TITLES.hymn, kind: 'collection', ...(media ? { metadata: media } : {}), parents: [], rows };
  }

  // ----- poems ---------------------------------------------------------------

  async #poems(rest) {
    const readalong = this.#readalong();
    if (typeof readalong?.poemCollections !== 'function' || rest.length > 1) return null;
    const media = collectionMediaOf(readalong, 'poetry');
    const root = { id: 'text:poem', title: ROOT_TITLES.poem, ...(media ? { metadata: media } : {}) };
    if (rest.length === 0) {
      const rows = await Promise.all(readalong.poemCollections()
        .filter(c => c.count > 0)
        .map(async (c) => withThumbnail(
          container(`text:poem/${c.collection}`, titleCase(c.collection), plural(c.count, 'poem', 'poems'), 'series', media),
          await this.#poemCollectionThumbnail(readalong, c.collection),
        )));
      if (!rows.length) {
        // A household with no poetry folder has no poems: absent, not failed.
        if (readalong.hasCollection?.('poetry') === false) return null;
        throw new EmptyLevel(root.id);
      }
      return { ...root, kind: 'collection', parents: [], rows };
    }
    const [collection] = rest;
    const ids = readalong.poemIds(collection);
    if (!ids.length) return null;
    const id = `text:poem/${collection}`;
    const items = await mapBounded(ids, pid => readalong.getItem(pid).catch(() => null), { limit: CHILD_READS });
    const rows = [];
    const children = [];
    items.forEach((item) => {
      if (!item) return;
      const durationSec = Number(item.duration) > 0 ? Math.round(item.duration) : null;
      rows.push(this.#playableRow({
        id: item.id,
        title: item.title,
        line2: lineOf(item.metadata?.author || null, durationSec ? minutes(durationSec) : null),
        kind: 'poem',
        listId: id,
        durationSec,
        ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
        metadata: mediaFactsOf(item),
      }));
      children.push({ adapter: 'readalong', localId: item.id });
    });
    if (!rows.length) throw new EmptyLevel(id);
    const thumbnail = await this.#poemCollectionThumbnail(readalong, collection);
    return { id, title: titleCase(collection), kind: 'series', ...(media ? { metadata: media } : {}), ...(thumbnail ? { thumbnail } : {}), parents: [root], rows, children };
  }

  /** A poem collection's picture (a cover file, else its first track's embedded one), or null. */
  async #poemCollectionThumbnail(readalong, collection) {
    if (typeof readalong?.poemCollectionThumbnail !== 'function') return null;
    try { return (await readalong.poemCollectionThumbnail(collection)) || null; } catch { return null; }
  }

  // ---------------------------------------------------------------------------

  /** A playable row: the browse fields, durationSec only when known. */
  #playableRow({ id, title, line2, kind, listId = null, durationSec = null, ...extra }) {
    return {
      id, title, line2, kind, playable: true, browsable: false,
      ...(listId ? { listId } : {}),
      ...(durationSec ? { durationSec } : {}),
      ...extra,
    };
  }

  async #child({ adapter, localId }) {
    try {
      return (await this.#registry.get(adapter)?.getItem(localId)) ?? null;
    } catch {
      return null;
    }
  }

  /** The row with `progress` (0..1 heard) when the listener has started it. */
  async #withProgress(row, heard = null) {
    if (!row.playable) return row;
    if (heard) {
      const fraction = heard.get(scriptureKey(row.id));
      return fraction > 0 ? { ...row, progress: roundFraction(fraction) } : row;
    }
    if (typeof this.#progress?.findProgress !== 'function') return row;
    try {
      const state = await this.#progress.findProgress(row.id, this.#namespace(row.id));
      const fraction = heardFraction(state);
      return fraction > 0 ? { ...row, progress: roundFraction(fraction) } : row;
    } catch {
      return row;
    }
  }

  #namespace(id) {
    const owner = this.#registry.resolve?.(id)?.adapter;
    return owner?.getStoragePath?.(id) ?? id.slice(0, id.indexOf(':'));
  }

  /**
   * How much of each chapter of a book's volume was heard, in any text version or
   * recording (a chapter heard in the ESV on a screen is heard): `<vol>/<verseId>` →
   * the most heard. Read from the scripture progress file and the two older files
   * ReadalongAdapter._collectProgress also reads (`readalong`, `narrated`).
   */
  async #scriptureHeard(level) {
    const first = level.rows.find(row => row.playable);
    if (!first || typeof this.#progress?.listProgress !== 'function') return null;
    const namespaces = [...new Set([this.#namespace(first.id), ...OLDER_SCRIPTURE_PROGRESS])];
    const heard = new Map();
    for (const namespace of namespaces) {
      let records = [];
      try { records = await this.#progress.listProgress(namespace); } catch { records = []; }
      for (const record of records || []) {
        const key = scriptureKey(record?.contentId);
        const fraction = key ? heardFraction(record) : 0;
        if (fraction > 0 && !(heard.get(key) >= fraction)) heard.set(key, fraction);
      }
    }
    return heard;
  }
}

export default TextCollectionAdapter;
