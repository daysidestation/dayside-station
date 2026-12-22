import { normalizeText } from "../../../domain/services/RelevanceScoringService.mjs";

const KEEP_MS = 60 * 60_000;
const RETRY_MS = 60_000;
const LIST_DEADLINE_MS = 15_000;
const SIZE_DEADLINE_MS = 1500;
const READS_AT_ONCE = 3;
const SECTION_TYPES = new Set(['movie', 'show', 'artist']);
const MAX_MATCHES = 8;

/**
 * Finds a library's genres by name. Plex's own search never returns a genre as something to
 * open, so typing "christmas" could not reach the Christmas genre of the music library. The
 * genre names of every library are read in the background once an hour (Plex takes seconds over
 * them), so a search uses what is there and never waits; a genre's size is read when it matches.
 */
export class PlexGenreSearch {
  #client;
  #sections;
  #clock;
  #logger;
  #index = null; // { at, genres, complete }
  #loading = null;
  #vocabulary = null; // { means(text, name), prepare(names) }: other words for a genre
  #sizes = new Map(); // localId -> { at, size }

  constructor({ client, sections, clock = () => Date.now(), logger = null }) {
    this.#client = client;
    this.#sections = sections;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * Genres whose name holds the typed words, biggest first, one per name (the library that
   * has most of it).
   * @param {string} text
   * @param {{ signal?: AbortSignal, libraryIds?: string[] }} [options]
   * @returns {Promise<Array<{localId: string, title: string, size: number, section: {id: string, title: string, type: string}}>>}
   */
  async find(text, { signal, libraryIds = [] } = {}) {
    const words = normalizeText(text);
    if (words.length < 3) return [];
    try {
      const wanted = new Set(libraryIds.map(String));
      const matches = this.#genres()
        .map((g) => ({ ...g, named: ` ${g.name} `.includes(` ${words} `) }))
        .filter((g) => (g.named || this.#vocabulary?.means(words, g.title)) && (wanted.size === 0 || wanted.has(g.section.id)))
        .sort((a, b) => (b.name === words) - (a.name === words) || a.named - b.named || a.name.length - b.name.length)
        .slice(0, MAX_MATCHES);
      const sized = await Promise.all(matches.map(async (g) => ({ ...g, size: await this.#sizeOf(g.localId, signal) })));
      const byName = new Map();
      for (const g of sized.filter(({ size }) => size !== 0).sort((a, b) => (b.size ?? 0) - (a.size ?? 0))) {
        if (!byName.has(g.name)) byName.set(g.name, g);
      }
      return [...byName.values()].map(({ localId, title, size, section, named }) => ({
        localId, title, size: size ?? 0, section, ...(named ? {} : { synonym: true }),
      }));
    } catch (error) {
      if (!signal?.aborted) this.#logger?.warn?.('plex.search.genres-failed', { error: error?.message });
      return [];
    }
  }

  /** Lets a genre be found by other words for it. */
  useVocabulary(vocabulary) {
    this.#vocabulary = vocabulary;
  }

  /** Reads the genre names now, when they are missing or old. One read at a time. */
  prepare() {
    const age = this.#index ? this.#clock() - this.#index.at : Infinity;
    if (age < (this.#index?.complete ? KEEP_MS : RETRY_MS)) return Promise.resolve();
    this.#loading ??= this.#load()
      .catch((error) => {
        this.#index = { at: this.#clock(), genres: this.#index?.genres ?? [], complete: false };
        this.#logger?.warn?.('plex.search.genres-failed', { error: error?.message });
      })
      .finally(() => { this.#loading = null; });
    return this.#loading;
  }

  #genres() {
    this.prepare();
    return this.#index?.genres ?? [];
  }

  async #load() {
    const queue = (await this.#sections()).filter(({ type }) => SECTION_TYPES.has(type));
    const genres = [];
    let failed = queue.length === 0 ? 1 : 0;
    const worker = async () => {
      for (let section = queue.shift(); section; section = queue.shift()) {
        const { key, title: library, type } = section;
        try {
          const data = await this.#client.getContainer(`/library/sections/${key}/genre`, { deadline: { timeoutMs: LIST_DEADLINE_MS } });
          for (const entry of data?.MediaContainer?.Directory ?? []) {
            genres.push({
              // Music by album: a genre's artists are few and say little of what it holds.
              localId: `library/sections/${key}/all?${type === 'artist' ? 'type=9&' : ''}genre=${entry.key}`,
              title: entry.title,
              name: normalizeText(entry.title),
              section: { id: String(key), title: library, type },
            });
          }
        } catch {
          failed += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: READS_AT_ONCE }, worker));
    this.#index = { at: this.#clock(), genres: genres.length ? genres : (this.#index?.genres ?? []), complete: failed === 0 };
    this.#logger?.info?.('plex.search.genres-read', { genres: genres.length, failed });
    this.#vocabulary?.prepare(this.#index.genres.map(({ title }) => title)); // in the background
  }

  async #sizeOf(localId, signal) {
    const kept = this.#sizes.get(localId);
    if (kept && this.#clock() - kept.at < KEEP_MS) return kept.size;
    let data;
    try {
      data = await this.#client.getContainer(
        `/${localId}&X-Plex-Container-Start=0&X-Plex-Container-Size=0`,
        { ...(signal ? { signal } : {}), deadline: { timeoutMs: SIZE_DEADLINE_MS } },
      );
    } catch {
      return null; // found, its size unknown
    }
    const size = Number(data?.MediaContainer?.totalSize ?? data?.MediaContainer?.size ?? 0);
    this.#sizes.set(localId, { at: this.#clock(), size });
    return size;
  }
}
