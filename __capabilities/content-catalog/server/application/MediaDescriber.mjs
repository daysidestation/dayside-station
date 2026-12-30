/**
 * Describes catalog items for the wire: `terms`, `relations` and `art`, with the
 * household's media config (`play_on_demand.library_kinds`, `default_terms`) read
 * on every call so a config reload applies.
 *
 * The routes that answer items (content list, play, queue, household continue)
 * receive one of these from composition and attach its answer to each item and
 * container they send.
 *
 * @module content-catalog/application/MediaDescriber
 */
import { libraryKindsMap, resolveKind } from '../domain/media/mediaKinds.mjs';
import { describeMedia } from '../domain/media/describeMedia.mjs';
import { validateTermsOverride } from '../domain/media/mediaTerms.mjs';
import { launchSource } from '../domain/media/mediaRelations.mjs';

/** Types whose picture is whatever someone chose for it. */
const ANY_SHAPE_TYPES = new Set(['program', 'query']);

export class MediaDescriber {
  #readConfig;
  #logger;
  #cachedConfig = undefined;
  #cachedKinds = new Map();
  #warnedDefaultTerms = false;
  #artShapes;

  /**
   * @param {Object} [deps]
   * @param {() => Object|null} [deps.readConfig] - the household media config's `play_on_demand`
   * @param {Object} [deps.logger]
   * @param {import('./ArtShapes.mjs').ArtShapes|null} [deps.artShapes] - measures the pictures
   *   whose shape no kind can tell; absent: those take the default shape
   */
  constructor({ readConfig = () => null, logger = null, artShapes = null } = {}) {
    this.#artShapes = artShapes;
    this.#readConfig = typeof readConfig === 'function' ? readConfig : () => null;
    this.#logger = logger;
  }

  #config() {
    try { return this.#readConfig() ?? null; } catch { return null; }
  }

  #kinds(config) {
    const raw = config?.library_kinds ?? null;
    if (raw !== this.#cachedConfig) {
      this.#cachedConfig = raw;
      this.#cachedKinds = libraryKindsMap(raw);
    }
    return this.#cachedKinds;
  }

  #defaultTerms(config) {
    const raw = config?.default_terms ?? null;
    if (raw == null) return null;
    const { terms, invalid } = validateTermsOverride(raw);
    if (invalid.length && !this.#warnedDefaultTerms) {
      this.#warnedDefaultTerms = true;
      this.#logger?.warn?.('content.default_terms.invalid', { keys: invalid });
    }
    return terms;
  }

  /** The kind of an item, with the current config. */
  kindOf(item) {
    return resolveKind(item, this.#kinds(this.#config()));
  }

  /**
   * A container's kind: its own, else (when it resolves to nothing) the one kind
   * every child that resolves shares. Null children list → its own.
   */
  containerKindOf(container, children = []) {
    const own = container ? this.kindOf(container) : 'unknown';
    if (own !== 'unknown' || !Array.isArray(children) || !children.length) return own;
    const kinds = new Set(children.map((child) => this.kindOf(child)).filter((k) => k !== 'unknown'));
    return kinds.size === 1 ? [...kinds][0] : own;
  }

  /**
   * @param {Object} item
   * @param {{context?: {index: number, count: number}, source?: {kind?: string, id: string,
   *   title?: string, ordinal?: number, count?: number}, kind?: string}} [opts] - `source`
   *   is where it was started from (relations.source); empties are left out
   * @returns {{terms: Object, relations: Object, art: Object}}
   */
  describe(item, { context = null, source = null, kind = null } = {}) {
    const config = this.#config();
    const described = describeMedia(item, {
      libraryKinds: this.#kinds(config),
      defaultTerms: this.#defaultTerms(config),
      context, source: source ? launchSource(source) : null, kind,
    });
    if (this.#artShapes && this.#anyShape(item, kind)) described.art = this.#artShapes.artOf(item);
    return described;
  }

  /** Whether an item's picture can have any shape: a programme, a saved query, or no kind at all. */
  #anyShape(item, kind) {
    return ANY_SHAPE_TYPES.has(item?.metadata?.type ?? item?.type) || (kind ?? this.kindOf(item)) === 'unknown';
  }

  /** `target` with the description of `item` assigned onto it (returns target). */
  attach(target, item, opts = {}) {
    if (!target || typeof target !== 'object' || !item) return target;
    return Object.assign(target, this.describe(item, opts));
  }
}

/** A describer that reads no config (every kind from the item, the shipped default row). */
export const plainMediaDescriber = new MediaDescriber();

export default MediaDescriber;
