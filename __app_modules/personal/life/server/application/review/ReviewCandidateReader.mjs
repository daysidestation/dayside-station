import { candidatesFromDays, coverageOf, noteCandidates } from "../../domain/review/reviewCandidates.mjs";
import { addDays, refKey } from "../../domain/review/reviewRules.mjs";

/**
 * Reads a person's own records for a review: the aggregator for the period,
 * and resonance notes when the signed-in account is the configured Notes
 * owner. Nothing here is written and nothing read here is logged.
 */
export class ReviewCandidateReader {
  #aggregator;
  #notes;
  #notesOwner;
  #logger;

  /**
   * @param {Object} deps
   * @param {Object} deps.aggregator - { aggregateRange(username, start, end), getAvailableSources() }
   * @param {Object|null} [deps.notesSource] - IReviewNotesSource
   * @param {string|null} [deps.notesOwner] - the account name Notes is configured for
   * @param {Object} [deps.logger]
   */
  constructor({ aggregator, notesSource = null, notesOwner = null, logger = null }) {
    this.#aggregator = aggregator;
    this.#notes = notesSource;
    this.#notesOwner = notesOwner;
    this.#logger = logger;
  }

  /** Whether resonance notes may be offered to this account, before any call to Notes. */
  notesAccess(sub) {
    if (!this.#notes) return { offered: false, reason: 'not_configured' };
    if (!this.#notesOwner || this.#notesOwner !== sub) return { offered: false, reason: 'not_owner' };
    return { offered: true };
  }

  /**
   * @param {{ ownerKey: string, sub: string, period: { start: string, end: string, zone: string } }} query
   * @returns {Promise<{ candidates: Object[], coverage: Object[], notes: Object }>}
   */
  async read({ ownerKey, sub, period }) {
    // The period's end date is not part of it; the aggregator's range is inclusive.
    const range = await this.#aggregator.aggregateRange(ownerKey, period.start, addDays(period.end, -1));
    const candidates = candidatesFromDays(range?.days);
    const sources = [...(this.#aggregator.getAvailableSources?.() ?? [])];

    let notes = this.notesAccess(sub);
    if (notes.offered) {
      try {
        const listed = await this.#notes.listNotebookNotes();
        if (listed === null) notes = { offered: false, reason: 'no_notebook' };
        else {
          candidates.push(...noteCandidates(listed, period));
          sources.push('notes');
        }
      } catch (error) {
        this.#logger?.warn?.('life.review.notes-unavailable', { reason: error?.name ?? 'Error' });
        notes = { offered: false, reason: 'unavailable' };
      }
    }
    return { candidates, coverage: coverageOf(sources, candidates), notes };
  }

  /**
   * Which of a review's materials can no longer be opened at their source.
   * A source that could not be checked marks nothing.
   * @returns {Promise<number[]>} indexes into `materials`
   */
  async unavailable({ ownerKey, sub, materials }) {
    const items = (materials ?? []).map((material, index) => ({ index, ref: material?.ref ?? {} }));
    const gone = new Set();

    const lifelog = items.filter((item) => item.ref.context === 'lifelog');
    if (lifelog.length) {
      const dates = lifelog.map((item) => item.ref.date).sort();
      try {
        const range = await this.#aggregator.aggregateRange(ownerKey, dates[0], dates[dates.length - 1]);
        const present = new Set(candidatesFromDays(range?.days).map((candidate) => refKey(candidate.ref)));
        for (const item of lifelog) if (!present.has(refKey(item.ref))) gone.add(item.index);
      } catch (error) {
        this.#logger?.warn?.('life.review.availability-unchecked', { context: 'lifelog', reason: error?.name ?? 'Error' });
      }
    }

    const noted = items.filter((item) => item.ref.context === 'notes');
    if (noted.length) {
      if (!this.notesAccess(sub).offered) {
        for (const item of noted) gone.add(item.index);
      } else {
        try {
          const present = await this.#notes.existingIds(noted.map((item) => item.ref.key));
          for (const item of noted) if (!present.has(item.ref.key)) gone.add(item.index);
        } catch (error) {
          this.#logger?.warn?.('life.review.availability-unchecked', { context: 'notes', reason: error?.name ?? 'Error' });
        }
      }
    }
    return [...gone].sort((a, b) => a - b);
  }
}
