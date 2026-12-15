/**
 * The id of an agenda item: one a series carries on every meeting, or one
 * added to a single meeting. The only module that builds or parses an item id.
 *
 * Canonical spelling: a series item is its bare slug; a single-meeting item is
 * `once-<slug>`. The `once-` prefix is reserved, so a series slug may not start with it.
 */
import { ValidationError } from '../ids.mjs';

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const ONCE = 'once-';

function invalid(value, message = 'Invalid item id') {
  return new ValidationError(message, { code: 'invalid_item_id', field: 'itemId', value });
}

export class ItemId {
  #scope;
  #slug;

  constructor(scope, slug) {
    this.#scope = scope;
    this.#slug = slug;
    Object.freeze(this);
  }

  /** An item every meeting of the series carries. */
  static series(slug) {
    if (typeof slug !== 'string' || !SLUG.test(slug)) throw invalid(slug);
    if (slug.startsWith(ONCE)) throw invalid(slug, `A series item id may not start with "${ONCE}"`);
    return new ItemId('series', slug);
  }

  /** An item added to one meeting only. */
  static occurrence(slug) {
    if (typeof slug !== 'string' || !SLUG.test(slug)) throw invalid(`${ONCE}${slug}`);
    return new ItemId('occurrence', slug);
  }

  /** The canonical spelling: `once-<slug>` or a bare series slug. */
  static parse(text) {
    if (typeof text !== 'string') throw invalid(text);
    return text.startsWith(ONCE) ? ItemId.occurrence(text.slice(ONCE.length)) : ItemId.series(text);
  }

  /** `parse`, or null for text that is not an item id. */
  static tryParse(text) {
    try {
      return ItemId.parse(text);
    } catch (error) {
      if (error instanceof ValidationError) return null;
      throw error;
    }
  }

  /** `series` or `occurrence`. */
  get scope() { return this.#scope; }
  get slug() { return this.#slug; }

  toString() { return this.#scope === 'occurrence' ? `${ONCE}${this.#slug}` : this.#slug; }

  equals(other) {
    return other instanceof ItemId && other.scope === this.#scope && other.slug === this.#slug;
  }
}
