/**
 * ReadTimeline: a user's stays (named with household places where they match)
 * and, when asked, the trail between them, for a window.
 *
 * `execute` answers Dayside Station's own shape (the location API); `history` answers
 * the published location history contract (Life's day view, the lifelog
 * harvest). Any failure to read is `unavailable`; a user without a store account
 * is `unconfigured`.
 *
 * @module location/application/usecases/ReadTimeline
 */
import { sortStays, stayOverlaps } from '../../domain/Stay.mjs';
import { withPlaceIds } from '../../domain/StayPlaceMatcher.mjs';
import { toLocationHistoryResult } from '../contracts/locationHistory.mjs';

export class ReadTimeline {
  #timeline; #places; #logger;

  /**
   * @param {Object} deps
   * @param {import('../ports/ILocationTimelineSource.mjs').ILocationTimelineSource} deps.timeline
   * @param {import('../ports/IPlaceRepository.mjs').IPlaceRepository} [deps.places]
   * @param {Object} [deps.logger]
   */
  constructor({ timeline, places = null, logger = console }) {
    if (!timeline) throw new TypeError('ReadTimeline requires timeline');
    this.#timeline = timeline; this.#places = places; this.#logger = logger;
  }

  /**
   * @param {{user: string, from: string, to: string, includeTrail?: boolean}} query
   * @returns {Promise<{kind: 'ok', sourceKey: string, stays: Object[], trail: Object[][]} | {kind: 'unconfigured'|'unavailable'}>}
   */
  async execute({ user, from, to, includeTrail = false }) {
    try {
      const [stays, trail] = await Promise.all([
        this.#timeline.stays({ user, from, to }),
        includeTrail ? this.#timeline.trail({ user, from, to }) : { kind: 'ok', segments: [] },
      ]);
      if (stays.kind === 'unconfigured') return { kind: 'unconfigured' };
      if (stays.kind !== 'ok' || trail.kind !== 'ok') return { kind: 'unavailable' };
      const inWindow = sortStays(stays.stays.filter((stay) => stayOverlaps(stay, from, to)));
      return {
        kind: 'ok',
        sourceKey: stays.sourceKey,
        stays: withPlaceIds(inWindow, this.#readPlaces(), user),
        trail: trail.segments,
      };
    } catch (error) {
      this.#logger.warn?.('location.timeline.read_failed', { user, error: error?.message });
      return { kind: 'unavailable' };
    }
  }

  /**
   * The published location history contract.
   * @type {import('../contracts/locationHistory.mjs').ReadLocationHistory}
   */
  async history({ username, from, to, includeRoutes }) {
    return toLocationHistoryResult(await this.execute({ user: username, from, to, includeTrail: Boolean(includeRoutes) }));
  }

  #readPlaces() {
    if (!this.#places) return [];
    try {
      return this.#places.load().places;
    } catch (error) {
      this.#logger.warn?.('location.places.unreadable', { error: error?.message });
      return [];
    }
  }
}

export default ReadTimeline;
