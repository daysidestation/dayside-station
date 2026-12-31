import { sequenceQueue } from '../domain/utils/stationSequence.mjs';
import { inPlaceOf, isUnopened, titleOfPart } from '../domain/queries/unopened.mjs';
import { withMore } from '../domain/queries/incomplete.mjs';
import { nameInLog } from '../domain/queries/query.mjs';
import { libraryKindsMap, audioFamilyOf } from '../domain/media/mediaKinds.mjs';

/** How often one text collection's failure is logged. */
const TEXT_FAILURE_LOG_MS = 60 * 1000;

/** The Read along rows when play_on_demand.text_collections names none (spec 8.1). */
const DEFAULT_TEXT_COLLECTIONS = Object.freeze([
  { id: 'text:scripture', title: 'Scripture' },
  { id: 'text:talk/ldsgc', title: 'General Conference' },
  { id: 'text:hymn', title: 'Hymns' },
  { id: 'text:poem', title: 'Poems' },
]);

/** Semantic content resolution facade for display, info, and queue queries. */
/**
 * A station's sequenced queue begun at `start`: shuffled, the item goes first (ahead of
 * the pinned head); in order, `startIndex` points at it. An id not in it is ignored.
 */
const VIDEO_TYPES = new Set(['video', 'hls_video', 'dash_video']);
const QUALITY_OPTIONS_CONCURRENCY = 4;

/** A copy of a playable carrying its options; keeps the playable's own prototype (getters). */
function withQualityOptions(item, qualityOptions) {
  return Object.assign(Object.create(Object.getPrototypeOf(item)), item, { qualityOptions });
}

function startStation(items, start, shuffle) {
  if (typeof start !== 'string' || !start) return items;
  const at = items.findIndex((item) => item?.id === start
    || (item?.localId != null && `${item.source}:${item.localId}` === start));
  if (at < 0) return items;
  if (shuffle) return Object.assign([items[at], ...items.slice(0, at), ...items.slice(at + 1)], { startIndex: 0 });
  return Object.assign(items, { startIndex: at });
}

export class ContentAccessService {
  /** Text collection id → when its failure was last logged. */
  #textFailureLoggedAt = new Map();

  /**
   * @param {Object} deps
   * @param {Object} [deps.sequenceStore] - ISequenceStore; station sequences apply only when present
   * @param {() => number} [deps.random] - Injected entropy for station-ID spacing; required with sequenceStore
   * @param {Object} [deps.openTitles] - OpenTitles by the rule of a play: opens the titles a query leaves for
   *   their turn. Absent = they are left out, but for a caller that opens them itself
   * @param {Object} [deps.logger]
   */
  constructor({ contentIdResolver, contentCatalog, queueService = null, audioListConfig = () => null, sequenceStore = null, random = null, openTitles = null, logger = null }) {
    if (!contentIdResolver?.resolve) throw new Error('ContentAccessService requires contentIdResolver');
    if (!contentCatalog?.getItem) throw new Error('ContentAccessService requires contentCatalog');
    this.resolver = contentIdResolver; this.catalog = contentCatalog; this.queueService = queueService;
    if (sequenceStore && typeof random !== 'function') throw new Error('ContentAccessService: sequenceStore requires an injected random');
    this.audioListConfig = audioListConfig;
    this.openTitles = openTitles;
    this.sequenceStore = sequenceStore; this.random = random; this.logger = logger;
  }

  async display(compoundId, parsedSource, parsedLocalId) {
    const resolved = this.resolver.resolve(compoundId);
    const sourceName = resolved?.source ?? parsedSource;
    const localId = resolved?.localId ?? parsedLocalId;
    if (!resolved) return { kind: 'unknown_source', source: sourceName };
    if (!localId) return { kind: 'missing_id' };
    try {
      let thumbnailUrl = await this.catalog.getThumbnailUrl(resolved);
      let title;
      if (!thumbnailUrl) {
        const item = await this.catalog.getItem(resolved, compoundId);
        thumbnailUrl = item?.thumbnail || item?.imageUrl; title = item?.title;
      }
      return { kind: 'found', source: sourceName, localId, thumbnailUrl, title };
    } catch (error) { return { kind: 'failed', error }; }
  }

  async info(compoundId, fallbackSource) {
    const resolved = this.resolver.resolve(compoundId);
    if (!resolved) return { kind: 'unknown_source', source: fallbackSource };
    const { item, presence } = await this.catalog.findItem(resolved);
    if (presence === 'missing') return { kind: 'not_found', source: resolved.source, localId: resolved.localId };
    if (!item) return { kind: 'unreachable', source: resolved.source, localId: resolved.localId };
    return {
      kind: 'found', item, source: resolved.source, localId: resolved.localId,
      format: this.catalog.describeItem(item, resolved).format,
      capabilities: this.catalog.capabilities(item, resolved),
    };
  }

  audioListSources() {
    const available = this.catalog.audioListSources?.() ?? [];
    const configured = this.audioListConfig()?.sources;
    if (!Array.isArray(configured)) return available;
    const known = new Map(available.map(source => [source.id, source]));
    return configured.flatMap(entry => {
      const source = known.get(typeof entry === 'string' ? entry : entry?.id);
      if (!source) return [];
      // `default: true`: the playlist picker opens on this source (the household's music, not every list).
      return [{ ...source, title: entry?.title || source.title, ...(entry?.default === true ? { default: true } : {}) }];
    });
  }

  audioBrowse() {
    const entries = this.audioListConfig()?.browse;
    if (!Array.isArray(entries)) return [];
    return entries.flatMap(entry => {
      if (typeof entry?.id !== 'string' || typeof entry?.title !== 'string'
          || !entry.title.trim() || !this.resolver.resolve(entry.id)) return [];
      return [{ id: entry.id, title: entry.title.trim() }];
    });
  }

  /**
   * The audio libraries and what each holds. The household media config's
   * `play_on_demand.library_kinds` names a library (by its title or its Plex section id)
   * and its media kind; a library not named is music. `kind` is the older audio family
   * (music, books or talks: mediaKinds.audioFamilyOf), `mediaKind` the kind itself.
   * This is the one place the phone learns a library's kind: it never reads it from a title.
   * @returns {Promise<Array<{id:string, title:string, sectionId:string|null, kind:string, mediaKind:string}>>}
   */
  async audioLibraries() {
    const kinds = libraryKindsMap(this.audioListConfig()?.library_kinds);
    const resolution = this.resolver.resolve('plex:audio');
    const result = resolution ? await this.catalog.getList(resolution, 'audio') : [];
    const libraries = Array.isArray(result) ? result : result?.items ?? result?.children ?? [];
    const plexLibraries = libraries.flatMap((library) => {
      if (!library?.id || !library?.title) return [];
      const sectionId = library.metadata?.sectionId != null ? String(library.metadata.sectionId) : null;
      const mediaKind = (sectionId && kinds.get(sectionId.toLowerCase())) || kinds.get(String(library.title).trim().toLowerCase()) || 'music';
      return [{ id: library.id, title: library.title, sectionId, kind: audioFamilyOf(mediaKind), mediaKind }];
    });
    // Installed Starter Library albums are listed one by one after the libraries.
    const starter = this.resolver.resolve('starter:');
    if (starter?.source !== 'starter') return plexLibraries;
    const installed = await this.catalog.getList(starter, 'starter:');
    const items = Array.isArray(installed) ? installed : installed?.items ?? installed?.children ?? [];
    return [...plexLibraries, ...items.filter(item => item.metadata?.type === 'album').map(item => ({
      id: item.id, title: item.title, sectionId: null, kind: 'music', mediaKind: 'music',
    }))];
  }

  /**
   * The phone's Read along section (spec 8.1): `play_on_demand.text_collections` (an
   * ordered `{id, title}` list of `text:` ids; a row without a title takes the default
   * row's) or the four defaults. A row is answered only when its level has items, with
   * `count` = how many; one that does not resolve, is empty or fails is left out.
   * @returns {Promise<Array<{id: string, title: string, kind: 'collection', count: number}>>}
   */
  async textCollections() {
    const configured = this.audioListConfig()?.text_collections;
    const defaults = new Map(DEFAULT_TEXT_COLLECTIONS.map(row => [row.id, row.title]));
    const entries = Array.isArray(configured) ? configured : DEFAULT_TEXT_COLLECTIONS;
    const rows = entries.flatMap((entry) => {
      const id = typeof entry === 'string' ? entry : entry?.id;
      if (typeof id !== 'string' || !id.startsWith('text:')) return [];
      const title = (typeof entry?.title === 'string' && entry.title.trim()) || defaults.get(id);
      return title ? [{ id, title }] : [];
    });
    const answered = await Promise.all(rows.map(async (row) => {
      try {
        const resolution = this.resolver.resolve(row.id);
        if (!resolution) return null;
        const list = await this.catalog.getList(resolution, row.id);
        const items = Array.isArray(list) ? list : list?.items ?? [];
        return items.length ? { ...row, kind: 'collection', count: items.length } : null;
      } catch (error) {
        // Once a minute per collection: the phone asks this on every library open.
        const now = Date.now();
        const last = this.#textFailureLoggedAt.get(row.id);
        if (last == null || now - last >= TEXT_FAILURE_LOG_MS) {
          this.#textFailureLoggedAt.set(row.id, now);
          this.logger?.warn?.('queue.catalog.text_collection_failed', { id: row.id, error: error?.message });
        }
        return null;
      }
    }));
    return answered.filter(Boolean);
  }

  /** @param {number} [args.withinMs] - as for `queue` */
  async audioListCatalog({ source, skip, take, withinMs }) {
    const since = this.openTitles?.now();
    const id = source.includes(':') ? source : `${source}:`;
    if (!this.audioListSources().some(entry => entry.id === id)) return null;
    const resolution = this.resolver.resolve(id);
    if (!resolution) return null;
    const specialized = await this.catalog.audioListPage?.(resolution, { skip, take });
    const result = specialized ? null : await this.catalog.getList(resolution, id);
    const candidates = Array.isArray(result) ? result : result?.items ?? result?.children ?? [];
    const ordered = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
    const page = specialized?.items ?? ordered.slice(skip, skip + take);
    const items = await Promise.all(page.map(async candidate => {
      try {
        if (specialized && !candidate.checkAudio) {
          return { id: candidate.id, title: candidate.title, thumbnail: candidate.thumbnail || null };
        }
        const resolution = this.resolver.resolve(candidate.id);
        let sequenced;
        if (resolution) {
          const ref = `${resolution.source}:${resolution.localId}`;
          try { sequenced = this.sequenceStore?.lookup(ref); } catch { sequenced = true; }
          if (!sequenced) {
            const sample = await this.catalog.findAudioListItem?.(resolution, ref,
              async item => (await this.#opened([item], ref, { since, withinMs, limit: 1, profile: 'audio-only' })).items[0]);
            if (sample !== undefined) {
              return sample ? {
                id: candidate.id, title: candidate.title,
                thumbnail: candidate.thumbnail || sample.thumbnail || null,
              } : null;
            }
          }
        }
        const queue = await this.queue({ compoundId: candidate.id, profile: 'audio-only', limit: 1, since, withinMs });
        if (!queue.items?.length) return null;
        return {
          id: candidate.id,
          title: candidate.title,
          thumbnail: candidate.thumbnail || queue.thumbnail || queue.items[0].thumbnail || null,
          // A radio-station playlist (a station sequence: station IDs between songs) plays whole.
          ...(sequenced && sequenced !== true ? { station: true } : {}),
        };
      } catch (error) {
        this.logger?.warn?.('queue.catalog.list_failed', { id: candidate.id, error: error.message });
        return null;
      }
    }));
    return { items: items.filter(Boolean), total: specialized?.total ?? ordered.length };
  }

  /**
   * @param {string|null} [args.start] - a content id to begin at (QueueService.resolveQueue
   *   `start`): a show restarted at an episode plays on in the show's order from there.
   * @param {number|null} [args.limit] - how many of the queue the caller wants, from its start: no more titles
   *   are opened than that. The answer still holds what comes after
   * @param {boolean} [args.opens] - the caller opens a title of a query itself when its turn comes: only what it
   *   starts with is opened, and nothing is left out. Else as many as there is time for, and those that play
   * @param {number} [args.withinMs] - how long the caller waits for titles to be opened, counted from `since`, by
   *   default from now; none said: as long as it takes
   * @returns {Promise<Object>} `incomplete`: what of it could not be read, as counts (domain/queries/incomplete.mjs);
   *   `unreachable` when for that reason there is nothing
   */
  async queue({ compoundId, parsedSource, localId, shuffle, profile, start = null, limit = null, opens = false, withinMs, since = this.openTitles?.now() }) {
    let resolved = this.resolver.resolve(compoundId);
    if (!resolved && !localId && parsedSource) resolved = this.resolver.resolve(parsedSource);
    if (!resolved && !localId && parsedSource) resolved = this.resolver.resolve(`query:${parsedSource}`);
    const source = resolved?.source ?? parsedSource;
    if (!resolved) return { kind: 'unknown_source', source };
    const finalId = `${resolved.source}:${resolved.localId}`;
    // The container itself (its title and type), read beside its playables: the queue
    // echoes it as each item's launch source (media kinds spec, relations.source).
    // Best effort; a source that cannot describe it leaves the source without a title.
    const containerRead = Promise.resolve()
      .then(() => this.catalog.getItem(resolved, finalId))
      .catch(() => null);
    const playables = await this.catalog.resolvePlayables(resolved, finalId);
    if (playables === null) return { kind: 'unsupported', source };
    const container = await containerRead;
    const { items, startId, late, failed } = await this.#opened(await this.#orderQueue(await this.#withStart(playables, start), source, finalId, shuffle, start), finalId, { since, withinMs, limit, opens, profile });
    const incomplete = withMore(playables.incomplete, { late, failed });
    if (incomplete && !items?.length) return { kind: 'unreachable', source, incomplete };
    return {
      kind: 'found', source, finalId, audio: playables.audio || null,
      thumbnail: playables.thumbnail || null,
      container: container ?? null,
      items: profile === 'audio-only' ? items : await this.#withQualityOptions(items),
      ...(startId ? { startId } : {}),
      ...(incomplete ? { incomplete } : {}),
    };
  }

  /**
   * The playables, with `start` in the place of the title it is a part of: a queue that was handed over, or is asked
   * for again, begins at the part that played and not at the one that is next by now.
   */
  async #withStart(playables, start) {
    if (!start || !Array.isArray(playables) || !playables.some(isUnopened) || playables.some(({ id }) => id === start)) return playables;
    const resolved = this.resolver.resolve(start);
    const found = resolved ? await Promise.resolve().then(() => this.catalog.resolvePlayables(resolved, start)).catch(() => null) : null;
    const part = found?.length === 1 && found[0].id === start ? found[0] : null;
    const at = part ? titleOfPart(playables, part) : -1;
    if (at < 0) return playables;
    // What a source says of its list as a whole is on the list itself.
    return Object.assign([...playables], playables, { [at]: inPlaceOf(playables[at], part) });
  }

  /**
   * An ordered queue as the caller can play it (see `queue`): titles opened, each at its saved
   * place, and for `audio-only` as sound. `startId`: what an ordered or started queue begins at,
   * by id, so that the audio projection and the presentation (limit, surround) can keep it.
   */
  async #opened(ordered, finalId, { since, withinMs, limit = null, opens = false, profile }) {
    const audio = profile === 'audio-only';
    const from = Number.isInteger(ordered?.startIndex) ? ordered.startIndex : null;
    const startIdOf = (item) => (from === null ? null : item?.id ?? null);
    if (!ordered?.some(isUnopened)) return { items: audio ? await this.#projectAudio(ordered) : ordered, startId: startIdOf(ordered?.[from]) };
    const keep = opens && !audio;
    const use = async (item) => (audio ? (await this.#projectAudio([item]))[0] ?? null : keep || item.mediaUrl ? item : null);
    const open = async (items, how) => (this.openTitles ? this.openTitles.open(items, { since, withinMs, use, keep, opening: [finalId], ...how })
      : { items: items.filter((item) => keep || !isUnopened(item)), rest: [], opened: [] });
    // What the caller starts with comes first in time too.
    const after = await open(ordered.slice(from ?? 0), { want: keep ? 1 : limit ?? Infinity });
    const earlier = ordered.slice(0, from ?? 0);
    const before = keep || limit !== null ? { items: earlier, opened: [] } : await open(earlier);
    // A title that is kept is not lacking: whoever plays it asks for it again.
    const lacks = keep ? {} : { late: (before.left ?? 0) + (after.left ?? 0), failed: (before.failed ?? 0) + (after.failed ?? 0) };
    if (!after.items.length && limit !== null) return { items: [], startId: null, ...lacks };
    const opened = [...before.opened, ...after.opened];
    const placed = await this.queueService.resolveQueue(Object.assign([...opened], { preserveOrder: true }), finalId.split(':')[0]);
    const atPlace = new Map(opened.map((item, i) => [item, placed[i]]));
    const items = [...before.items, ...after.items, ...after.rest].map((item) => atPlace.get(item) ?? item);
    return { items: audio ? await this.#projectAudio(items) : items, startId: startIdOf(after.items[0]), ...lacks };
  }

  /**
   * Each video item with the qualities it announces (spec S5), a few sources at a time.
   * A failing source leaves its item as is.
   */
  async #withQualityOptions(items) {
    if (typeof this.catalog.qualityOptions !== 'function' || !Array.isArray(items)) return items;
    const out = [...items];
    const videos = out.map((item, index) => [item, index])
      .filter(([item]) => VIDEO_TYPES.has(item?.mediaType) && typeof item?.id === 'string');
    let next = 0;
    const worker = async () => {
      while (next < videos.length) {
        const [item, index] = videos[next++];
        try {
          const resolution = this.catalog.resolve?.(item.id);
          const options = resolution ? await this.catalog.qualityOptions(item, resolution) : null;
          if (Array.isArray(options) && options.length) out[index] = withQualityOptions(item, options);
        } catch (error) {
          this.logger?.warn?.('queue.quality-options.failed', { contentId: item.id, error: error?.message });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(QUALITY_OPTIONS_CONCURRENCY, videos.length) }, worker));
    return out;
  }

  async #projectAudio(items) {
    const audioItems = [];
    for (const item of items) {
      // A talk: spoken, with a picture (spec 7.1, B5). Kept whole (mp4 url, video,
      // resumable) so the phone can listen and still show the picture; never an
      // audio rendition, which would drop the resume spot.
      if (item.metadata?.picture === true) {
        if (item.mediaUrl) audioItems.push(item);
        continue;
      }
      if (item.mediaType === 'audio' && item.mediaUrl) {
        audioItems.push(item);
      } else if (['video', 'hls_video', 'dash_video'].includes(item.mediaType)) {
        const rendition = item.metadata?.audioRendition ?? await this.catalog.audioRendition?.(item);
        if (rendition?.mediaUrl && rendition.format) {
          audioItems.push({
            ...item,
            mediaType: 'audio',
            mediaUrl: rendition.mediaUrl,
            resumable: false, resumePosition: null,
            metadata: { ...item.metadata, contentFormat: rendition.format },
          });
        }
      }
    }
    return audioItems;
  }

  /**
   * Order a resolved container. A container with a station sequence (see
   * YamlSequenceStore) keeps its head pinned and gets station IDs between songs;
   * only the songs go through the queue policy, so watch-aware ordering can
   * never bury the jingle. Fails open: any fault returns the plain queue.
   */
  async #orderQueue(playables, source, finalId, shuffle, start = null) {
    // A source may mark its playables an ordered work (a scripture book, a conference:
    // TextCollectionAdapter): kept in order with a start, whatever the library kinds say.
    const ordered = playables?.orderedWork === true ? { ordered: true } : {};
    const plain = () => this.queueService.resolveQueue(playables, source, { shuffle, ...(start ? { start } : {}), ...ordered });
    let sequence = null;
    try {
      if (Array.isArray(playables) && playables.length) sequence = this.sequenceStore?.lookup(finalId) ?? null;
    } catch { sequence = null; }
    if (!sequence) return plain();

    try {
      const { items, stats } = await sequenceQueue({
        items: playables,
        sequence,
        random: this.random,
        // The songs keep the container's own flags (a program's preserveOrder).
        orderRest: (rest) => this.queueService.resolveQueue(
          Object.assign(rest, playables.preserveOrder ? { preserveOrder: true } : {}, playables.inOrder ? { inOrder: true } : {}), source, { shuffle }),
        resolveIds: (ids) => this.#resolveIds(ids),
      });
      const { unresolved, ...counts } = stats;
      for (const id of unresolved) this.logger?.warn?.('station.ident.unresolved', { containerId: nameInLog(finalId), id });
      this.logger?.info?.('station.sequence.applied', { containerId: nameInLog(finalId), path: 'queue', shuffle, ...counts });
      return startStation(items, start, shuffle);
    } catch (error) {
      this.logger?.warn?.('station.sequence.failed', { containerId: nameInLog(finalId), error: error?.message });
      return plain();
    }
  }

  /**
   * Resolve each id to its playables (a container gives all of them; the
   * sequence takes a head id's first and a pool id's every item); null for
   * anything that does not resolve.
   */
  async #resolveIds(ids) {
    const entries = await Promise.all(ids.map(async (id) => {
      try {
        const resolved = this.resolver.resolve(id);
        if (!resolved) return [id, null];
        const found = await this.catalog.resolvePlayables(resolved, id);
        const list = Array.isArray(found) ? found : found?.items;
        return [id, list?.length ? [...list] : null];
      } catch {
        return [id, null];
      }
    }));
    return new Map(entries);
  }
}

export default ContentAccessService;
