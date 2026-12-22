import { normalizeText, singularize } from "../../domain/services/RelevanceScoringService.mjs";

const DEFAULT_MODEL = 'gpt-5.6-luna';
const BATCH = 100;
const CALL_TIMEOUT_MS = 60_000;
const MAX_WORDS = 6;

const INSTRUCTIONS = 'You index the genres of a home media library so that a search for an everyday word finds the right genre. '
  + 'For each genre name given, list up to 6 other words or short names a person might type when they want exactly that genre: '
  + 'synonyms, common short forms, and the main thing it holds (a "Holiday" genre of music holds "christmas"). '
  + 'Never list a neighbouring genre, a broader one, a mood, or an artist. An empty list is right when there is no other common word. '
  + 'Answer with JSON: {"genres": {"<genre name exactly as given>": ["word", ...]}}.';

const fold = (text) => singularize(normalizeText(text));

/**
 * The everyday words for the library's genres ("christmas" finds "Holiday"). A small language
 * model is asked about the genre names once, in the background, and the answers are kept; a
 * search only looks them up, so it never waits and its words are never sent anywhere.
 * With no gateway, or switched off, nothing is asked and kept answers are not used.
 */
export class GenreVocabulary {
  #gateway;
  #store;
  #enabled;
  #model;
  #logger;
  #words = null; // genre name -> words
  #index = new Map(); // folded word -> Set of folded genre names
  #asking = null;

  constructor({ aiGateway, store, enabled = () => true, model = DEFAULT_MODEL, logger = console }) {
    this.#gateway = aiGateway;
    this.#store = store;
    this.#enabled = enabled;
    this.#model = model;
    this.#logger = logger;
  }

  /** Whether typing `text` means the genre `name`. */
  means(text, name) {
    if (!this.#enabled() || !this.#words) return false;
    return this.#index.get(fold(text))?.has(fold(name)) ?? false;
  }

  /** Reads what is kept, then asks about the names not known yet. One run at a time. */
  prepare(names) {
    if (!this.#enabled()) return Promise.resolve();
    this.#asking ??= this.#fill(names)
      .catch((error) => { this.#logger.warn?.('search.genre-words.failed', { error: String(error?.message ?? error) }); })
      .finally(() => { this.#asking = null; });
    return this.#asking;
  }

  async #fill(names) {
    if (!this.#words) this.#use(this.#store.load());
    const unknown = [...new Set(names)].filter((name) => name && !Object.hasOwn(this.#words, name));
    if (unknown.length === 0 || !this.#gateway?.isConfigured?.()) return;
    for (let at = 0; at < unknown.length; at += BATCH) {
      const batch = unknown.slice(at, at + BATCH);
      const answer = await this.#gateway.chatStructured(
        [{ role: 'system', content: INSTRUCTIONS }, { role: 'user', content: JSON.stringify(batch) }],
        { model: this.#model, maxTokens: 8000, reasoningEffort: 'low', timeout: CALL_TIMEOUT_MS },
      );
      const genres = answer?.genres;
      if (!genres || typeof genres !== 'object') throw new Error('no genres in the answer');
      const learned = Object.fromEntries(batch.map((name) => [name, this.#clean(genres[name])]));
      this.#use({ ...this.#words, ...learned });
      this.#store.save(this.#words);
    }
    this.#logger.info?.('search.genre-words.learned', { genres: unknown.length });
  }

  #clean(words) {
    if (!Array.isArray(words)) return [];
    return words.filter((word) => typeof word === 'string' && word.trim()).map((word) => word.trim()).slice(0, MAX_WORDS);
  }

  #use(words) {
    this.#words = words;
    this.#index = new Map();
    for (const [name, list] of Object.entries(words)) {
      for (const word of Array.isArray(list) ? list : []) {
        const key = fold(word);
        if (!this.#index.has(key)) this.#index.set(key, new Set());
        this.#index.get(key).add(fold(name));
      }
    }
  }
}
