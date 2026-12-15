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
/** A minted slug keeps the title's first words: long enough to read, short enough for a file key. */
const MINT_LENGTH = 48;
/** The slug of a title with no letters or digits. */
const MINT_FALLBACK = 'item';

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

  /**
   * A new id in `scope` from a title (O2): its words as a slug, suffixed
   * `-2`, `-3`, … while the canonical spelling is in `taken`. The domain mints
   * every new id; nothing else does.
   */
  static mint(scope, title, taken = new Set()) {
    if (scope !== 'series' && scope !== 'occurrence') throw invalid(scope, 'Invalid item scope');
    let base = String(title ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MINT_LENGTH).replace(/-+$/, '');
    if (!base) base = MINT_FALLBACK;
    if (scope === 'series' && base.startsWith(ONCE)) base = `${MINT_FALLBACK}-${base}`;
    const build = (slug) => (scope === 'series' ? ItemId.series(slug) : ItemId.occurrence(slug));
    let candidate = build(base);
    for (let suffix = 2; taken.has(candidate.toString()); suffix += 1) candidate = build(`${base}-${suffix}`);
    return candidate;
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
