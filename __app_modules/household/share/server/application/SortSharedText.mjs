import { choice } from '#apps/common/ports/IDecisionGateway.mjs';

const TIMEOUT_MS = 2000;
// The start of a long text says what it is, and the rest need not leave the house.
const LIMIT = 2000;

/** The places the share page can keep words, as the decision model reads them. */
export const SORT_DESTINATIONS = {
  note: 'A note to keep: a task, reminder, idea, list, plan, question, reference, or anything that fits nowhere else',
  journal: 'A diary entry: what happened in the writer’s day, how it went, or how they feel about it',
  food: 'A food log entry: food or drink the writer has eaten or drunk, such as "two eggs and toast"',
};

/**
 * Guesses where a person's typed words belong. It only suggests: the person
 * confirms or changes it before anything is saved. No answer is a normal result.
 */
export class SortSharedText {
  #gateway; #logger;

  constructor({ decisionGateway = null, logger = console } = {}) {
    this.#gateway = decisionGateway?.isConfigured?.() ? decisionGateway : null;
    this.#logger = logger;
  }

  /** @returns {Promise<string|null>} a key of SORT_DESTINATIONS */
  async sort(text) {
    if (!this.#gateway) return null;
    try {
      const { answers, model } = await this.#gateway.evaluate({ text: text.slice(0, LIMIT) }, {
        destination: choice('Someone typed `text` to save it for themselves. Where does it belong?', SORT_DESTINATIONS),
      }, { timeout: TIMEOUT_MS });
      const { choice: picked, confidence } = answers.destination;
      // Never the words themselves: they can be a private diary entry.
      this.#logger.info?.('share.sorted', { destination: picked, confidence, model, length: text.length });
      return Object.hasOwn(SORT_DESTINATIONS, picked) ? picked : null;
    } catch (error) {
      this.#logger.warn?.('share.sort-unavailable', { error: error?.name ?? 'Error', code: error?.code ?? null });
      return null;
    }
  }
}
