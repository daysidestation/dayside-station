import { yesNo } from '#apps/common/ports/IDecisionGateway.mjs';
import { SELECTION } from "../../domain/review/reviewSelection.mjs";
import { refKey } from "../../domain/review/reviewRules.mjs";

const INSTRUCTIONS = 'Is the moment under this key likely to help the person answer the question in `question`?';

/**
 * Ranks candidates against the review question through the typed-decision
 * gateway: one yes/no question per candidate, in chunks of 20 sent in
 * parallel, each with a 5 second timeout and no model name, so the gateway's
 * default model answers. A timer here ends the wait after the same 5 seconds,
 * so a gateway that never settles cannot hold a load open.
 *
 * What is sent: the question and, per candidate, its caption, date and source
 * name. What is logged: counts, the model id the gateway reported, and a
 * reason name. Any failure, timeout or missing answer gives null, and the
 * caller falls back to a spread draw.
 */
export class ReviewRanker {
  #gateway;
  #logger;
  #timers;

  /**
   * @param {Object} deps
   * @param {Object|null} deps.decisionGateway
   * @param {Object} [deps.logger]
   * @param {{ set(fire: Function, ms: number): any, clear(handle: any): void }} deps.timers - the host's timer; the composition passes setTimeout and clearTimeout
   */
  constructor({ decisionGateway = null, logger = null, timers = null } = {}) {
    this.#gateway = decisionGateway?.isConfigured?.() === false ? null : decisionGateway;
    this.#logger = logger;
    if (this.#gateway && (typeof timers?.set !== 'function' || typeof timers?.clear !== 'function')) {
      throw new TypeError('ReviewRanker needs timers when a gateway is configured');
    }
    this.#timers = timers;
  }

  /**
   * @param {string} question
   * @param {Object[]} pool - candidates from rankedPool
   * @returns {Promise<{ ranks: Map<string, number>, model: string|null }|null>}
   */
  async rank(question, pool) {
    if (!this.#gateway || !pool?.length) return null;
    const chunks = [];
    for (let start = 0; start < pool.length; start += SELECTION.chunk) chunks.push(pool.slice(start, start + SELECTION.chunk));
    let timer;
    const expired = new Promise((_resolve, reject) => {
      timer = this.#timers.set(
        () => reject(Object.assign(new Error('ranking timed out'), { name: 'RankingTimeout' })),
        SELECTION.timeoutMs,
      );
    });
    try {
      const asked = Promise.all(chunks.map((chunk) => {
        const state = { question };
        const questions = {};
        chunk.forEach((candidate, index) => {
          const key = `c${index + 1}`;
          state[key] = { caption: candidate.caption, date: candidate.date, source: candidate.source };
          questions[key] = yesNo(INSTRUCTIONS);
        });
        return this.#gateway.evaluate(state, questions, { timeout: SELECTION.timeoutMs });
      }));
      // A late failure, after the timer has already answered, must not go unhandled.
      asked.catch(() => {});
      const results = await Promise.race([asked, expired]);
      const ranks = new Map();
      let model = null;
      chunks.forEach((chunk, chunkIndex) => {
        const result = results[chunkIndex];
        model = result?.model ?? model;
        chunk.forEach((candidate, index) => {
          const probability = result?.answers?.[`c${index + 1}`]?.probability;
          if (typeof probability !== 'number' || Number.isNaN(probability)) {
            throw Object.assign(new Error('missing answer'), { name: 'MissingAnswer' });
          }
          ranks.set(refKey(candidate.ref), probability);
        });
      });
      this.#logger?.info?.('life.review.ranked', { candidates: pool.length, chunks: chunks.length, model });
      return { ranks, model };
    } catch (error) {
      this.#logger?.warn?.('life.review.ranking-failed', {
        candidates: pool.length, chunks: chunks.length, reason: error?.name ?? 'Error',
      });
      return null;
    } finally {
      this.#timers.clear(timer);
    }
  }
}
