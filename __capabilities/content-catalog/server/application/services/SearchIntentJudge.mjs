import { choice, score } from "#apps/common/ports/IDecisionGateway.mjs";
import { STEP, isShareable, sizeOf } from "../../domain/services/SearchIntentRanking.mjs";

const DEFAULT_TIMEOUT_MS = 300;
/** The provider may still answer after the search moved on; that answer serves the next search. */
const PROVIDER_TIMEOUT_MS = 3000;
const KEEP_MS = 24 * 60 * 60_000;
const MAX_KEPT = 500;
const MAX_CANDIDATES = 14;
const MAX_PER_STEP_AND_KIND = 3;

const DOMAINS = Object.freeze({
  watch: 'something to watch: a film, show, course or video collection',
  music: 'music to listen to: an artist, album, genre, playlist or song',
  book: 'a book or audiobook',
  text: 'a hymn, poem, talk or scripture',
  list: "one of the household's own hand-made lists",
});

const FIT_LEVELS = Object.freeze([
  'Not what they meant',
  'Possible, but not the first thing they would want',
  'A good answer',
  'Exactly the first thing they would want',
]);

const KIND_WORDS = Object.freeze({
  genre: 'whole genre', show: 'show or course', textcollection: 'poem collection',
  program: "household's own list", query: "household's own list", watchlist: "household's own list",
});

/**
 * Asks a typed-decision provider how well each leading candidate fits the typed words. It
 * sees the words, the date and each candidate's title, kind, library and size; never people,
 * play history, file names or photo albums. Its answer reorders results inside the rules'
 * steps only (SearchIntentRanking). No answer in time is null: the rules' order stands.
 */
export class SearchIntentJudge {
  #gateway;
  #deadline;
  #enabled;
  #clock;
  #logger;
  #timeoutMs;
  #kept = new Map();

  constructor({ decisionGateway, deadline, enabled = () => true, clock = () => Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS, logger = console }) {
    this.#gateway = decisionGateway;
    this.#deadline = deadline;
    this.#enabled = enabled;
    this.#clock = clock;
    this.#timeoutMs = timeoutMs;
    this.#logger = logger;
  }

  /**
   * @param {string} text - The typed words
   * @param {Array<{item: Object, kind: string, step: number}>} ranked - The rules' order
   * @returns {Promise<{fits: Map<string, number>, domains: Object<string, number>}|null>}
   */
  async judge(text, ranked) {
    if (!this.#gateway?.isConfigured?.() || !this.#enabled()) return null;
    if (ranked[0] && ranked[0].step <= STEP.OWN_LIST) return null;
    const candidates = this.#candidates(ranked);
    if (candidates.length < 2) return null;

    const today = new Date(this.#clock()).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
    const key = JSON.stringify([text.trim().toLowerCase(), today, candidates.map(({ item }) => item.id)]);
    const kept = this.#kept.get(key);
    if (kept && this.#clock() - kept.at < KEEP_MS) return kept.verdict;

    const startedAt = this.#clock();
    const asked = this.#ask(text, today, candidates).then((verdict) => {
      this.#keep(key, verdict);
      return verdict;
    });
    try {
      const verdict = await this.#deadline.run(asked, { timeoutMs: this.#timeoutMs, message: 'search intent judge timed out' });
      this.#logger.debug?.('search.intent.judged', { ms: this.#clock() - startedAt, candidates: candidates.length });
      return verdict;
    } catch (error) {
      asked.catch(() => {});
      this.#logger.info?.('search.intent.unjudged', { ms: this.#clock() - startedAt, error: String(error?.message ?? error) });
      return null;
    }
  }

  #candidates(ranked) {
    const seen = new Map();
    const out = [];
    for (const entry of ranked) {
      if (out.length >= MAX_CANDIDATES) break;
      if (!isShareable(entry.kind)) continue;
      const bucket = `${entry.step}|${entry.kind}`;
      const n = seen.get(bucket) ?? 0;
      if (n >= MAX_PER_STEP_AND_KIND) continue;
      seen.set(bucket, n + 1);
      out.push(entry);
    }
    return out;
  }

  async #ask(text, today, entries) {
    const candidates = {};
    const questions = {
      kind: choice('A person typed `query` into the search box of their home media library. What are they most likely after?', DOMAINS),
    };
    entries.forEach(({ item, kind }, i) => {
      const id = `c${i}`;
      const library = item.metadata?.librarySectionTitle;
      const size = sizeOf(item);
      candidates[id] = { title: item.title, kind: KIND_WORDS[kind] ?? kind, ...(library ? { library } : {}), ...(size ? { items: size } : {}) };
      questions[id] = score(`A person typed \`query\` into the search box of their home media library on \`today\`. How likely is \`candidates.${id}\` to be what they meant to find?`, FIT_LEVELS);
    });
    const { answers } = await this.#gateway.evaluate({ query: text, today, candidates }, questions, { timeout: PROVIDER_TIMEOUT_MS });
    const fits = new Map();
    entries.forEach(({ item }, i) => {
      const fit = answers?.[`c${i}`]?.score;
      if (Number.isFinite(fit)) fits.set(item.id, fit);
    });
    return { fits, domains: answers?.kind?.probabilities ?? {} };
  }

  #keep(key, verdict) {
    this.#kept.delete(key);
    this.#kept.set(key, { at: this.#clock(), verdict });
    if (this.#kept.size > MAX_KEPT) this.#kept.delete(this.#kept.keys().next().value);
  }
}
