/**
 * MediaSuggestionsService — the start page's suggestions, built server-side
 * (RQ-FIND-16, FIND.7a): Carry on → Favourites (carry on wins a duplicate). Rules:
 * #domains/media/mediaSuggestions.mjs. ("Usually at this time" and "New" were
 * removed 2026-12-01; picks for now are MediaPicksService.)
 *
 * Nothing is held between requests: carry on is built from progress and the
 * ledger as they are now (HouseholdMediaMemoryService.carryOnBuild) and ranked for
 * the asking screen (its own spots rank a little higher). Favourites, anything
 * playing anywhere right now and anything removed from the household list (left
 * out) are read on every request too; then rows are cut to 12 each / 24 in all.
 */
import { assembleSuggestions } from "../domain/mediaSuggestions.mjs";
import { withArt } from "../../../../../__capabilities/content-catalog/server/media-terms.mjs";
import { isEphemeralContentId } from "../../../../../__capabilities/playback/server/ephemeral-content.mjs";
import { itemName } from "#shared/contracts/media/itemName.mjs";
const SCREEN_ID = /^(fleet|browser|screen):[A-Za-z0-9._-]{1,96}$/;
const CANDIDATES_PER_ROW = 12;
const NO_CARRY_ON = Object.freeze({ items: [], unresolved: 0 });

/** Catalog parent ids arrive bare (`123`); suggestions compare qualified ids (`plex:123`). */
function qualify(id, contentId) {
  if (id === undefined || id === null || id === '') return null;
  const value = String(id);
  return value.includes(':') ? value : `${String(contentId).split(':')[0]}:${value}`;
}

export class MediaSuggestionsService {
  #memory;
  #clock;
  #logger;

  /**
   * @param {Object} deps
   * @param {Object} deps.memory - HouseholdMediaMemoryService (favourites, carryOnBuild + rankCarryOnBuild, removed, describeMany, nowPlaying)
   */
  constructor({ memory, clock = Date, logger = console }) {
    if (!memory) throw new TypeError('MediaSuggestionsService requires memory');
    this.#memory = memory;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * @param {{householdId?: string, deviceId?: string|null}} q
   * @returns {Promise<{deviceId, generatedAt, rows, empty}>}
   */
  async suggest({ householdId, deviceId = null } = {}) {
    if (deviceId !== null && !SCREEN_ID.test(String(deviceId))) {
      const error = new Error(`Not a screen id: ${deviceId}`);
      error.code = 'INVALID_SCREEN_ID';
      throw error;
    }
    const build = await this.#section('carry-on', () => this.#memory.carryOnBuild({ householdId, limit: CANDIDATES_PER_ROW }), null);
    const [favourites, exclude, carryOn] = await Promise.all([
      this.#section('favourites', () => this.#favourites(householdId)),
      this.#excluded(householdId, build?.reading?.latestRow),
      this.#section('carry-on', () => this.#rankCarryOn(build, householdId, deviceId), NO_CARRY_ON),
    ]);
    const { rows, empty } = assembleSuggestions({ favourites, carryOn: carryOn.items, exclude });
    for (const row of rows) row.items = row.items.map((item) => withArt(item));
    // `degraded`: carry on is missing or not complete, so ask again shortly;
    // `unresolved`: how many of its rows wait for their title.
    return {
      deviceId, generatedAt: new Date(this.#clock.now()).toISOString(), rows, empty, degraded: build?.degraded !== false, unresolved: carryOn.unresolved,
    };
  }

  async #section(name, fn, onFail = []) {
    try {
      return await fn();
    } catch (error) {
      this.#logger.warn?.('media.suggestions.section_failed', { section: name, error: error.message });
      return onFail;
    }
  }

  async #favourites(householdId) {
    const { items } = await this.#memory.listFavourites(householdId);
    return (items || []).filter((f) => !isEphemeralContentId(f?.id) && itemName(f)).slice(0, CANDIDATES_PER_ROW).map((f) => ({
      id: f.id, kind: f.kind ?? 'item', type: f.type ?? null, title: f.title ?? null, thumbnail: f.thumbnail ?? null,
    }));
  }

  async #rankCarryOn(build, householdId, deviceId) {
    if (!build) return NO_CARRY_ON;
    const { items, unresolved = 0 } = await this.#memory.rankCarryOnBuild(build, { householdId, deviceId, limit: CANDIDATES_PER_ROW });
    return { unresolved, items: (items || []).map((e) => ({
      id: e.contentId, kind: 'item', type: e.type ?? null, title: e.title ?? null, thumbnail: e.thumbnail ?? null, art: e.art ?? null,
      reason: e.reason ?? null, percent: e.percent ?? null, playhead: e.playhead ?? null, duration: e.duration ?? null,
      playedOn: e.playedOn?.deviceId ?? null, lastPlayed: e.lastPlayed ?? null,
      parentId: qualify(e.parentId, e.contentId),
      grandparentId: qualify(e.grandparentId, e.contentId),
      parentTitle: e.parentTitle ?? null, grandparentTitle: e.grandparentTitle ?? null,
    })) };
  }

  /** `latestRow`: item → its newest ledger row, for the show or album of what is playing. */
  async #excluded(householdId, latestRow = new Map()) {
    const out = new Set();
    try {
      const live = await this.#memory.nowPlaying?.();
      for (const np of live?.list || []) {
        if (!np?.contentId) continue;
        out.add(np.contentId);
        const row = latestRow.get(np.contentId);
        for (const parent of [row?.parentId, row?.grandparentId]) if (parent) out.add(parent);
      }
    } catch (error) {
      this.#logger.warn?.('media.suggestions.now_playing_failed', { error: error.message });
    }
    try {
      const { items } = await this.#memory.listRemoved(householdId);
      for (const r of items || []) if (r?.id) out.add(r.id);
    } catch (error) {
      this.#logger.warn?.('media.suggestions.removed_read_failed', { error: error.message });
    }
    return out;
  }
}

export default MediaSuggestionsService;
