/**
 * Applies the current caller's content limits to one content source. The
 * registry wraps every source it holds, so a new screen or service that reads
 * through the registry cannot skip the limits.
 *
 * Only results that leave the source are checked. A source's calls to its own
 * methods stay unfiltered, so lookups such as an item's parents keep working.
 */
const listReads = new Set(['getList', 'getFilms', 'resolvePlayables', 'search', 'resolveSiblings']);
const itemReads = new Set(['getItem', 'getMetadata']);

/**
 * Limits describe films, libraries and photos. A hymn, a menu or a family photo
 * has no rating, so a rating limit says nothing about it. Outside video that
 * carries no rating is a different case and stays hidden.
 */
const unlimited = Object.freeze({ rating: false, libraries: false, labels: false, people: false });
const householdSources = new Set(['list', 'local-content', 'singalong', 'readalong', 'text', 'app', 'query', 'canvas-filesystem']);
const appliesTo = (source, category) => {
  if (householdSources.has(source)) return unlimited;
  if (category === 'gallery') return { rating: false, libraries: false };
  return { people: false };
};
const text = value => (value === undefined || value === null || value === '' ? null : String(value));

export function contentFacts(item, source) {
  const md = item?.metadata ?? {};
  const pick = key => item?.[key] ?? md[key];
  const id = text(item?.id) ?? (text(pick('ratingKey')) && `${source}:${pick('ratingKey')}`);
  const lineage = [id, ...['parentRatingKey', 'grandparentRatingKey', 'parentId', 'grandparentId'].map(key => text(pick(key)))
    .filter(Boolean).map(value => (value.includes(':') ? value : `${source}:${value}`))].filter(Boolean);
  const labels = pick('labels') ?? pick('Label');
  return {
    libraryId: text(pick('librarySectionID') ?? pick('libraryId') ?? pick('librarySectionTitle')),
    lineage,
    labels: Array.isArray(labels) ? labels.map(row => row?.tag ?? row).filter(row => typeof row === 'string') : undefined,
    rating: text(pick('contentRating')),
    people: Array.isArray(pick('people')) ? pick('people').map(row => row?.name ?? row).filter(row => typeof row === 'string') : undefined,
  };
}

/** That something of a list could not be read, not how much: whether a limited caller may see that nobody knows. */
const lacking = (counts) => (typeof counts === 'object' && counts ? Object.fromEntries(Object.keys(counts).map((kind) => [kind, 1])) : counts);

/**
 * What a list says of itself beside its rows (its music, its order), on the rows that are left of it. Without a row
 * left it says only that something of it could not be read, so that it does not pass for an empty one.
 */
function withItsOwn(list, kept) {
  const own = Object.fromEntries(Object.keys(list).filter((key) => !/^\d+$/.test(key)).map((key) => [key, list[key]]));
  const incomplete = own.incomplete ? { incomplete: lacking(own.incomplete) } : null;
  if (!kept.length) return incomplete ? Object.assign([...kept], incomplete) : kept;
  return Object.assign(kept === list ? [...kept] : kept, own, incomplete);
}

export function guardContentSource(adapter, { current, category, sourceFor = () => null }) {
  async function permitted(items, access) {
    // A menu row names a film or a photo that another source holds. Check it as
    // that source would, so the menu does not offer what it cannot open.
    const owners = new Map();
    for (const item of items) {
      const prefix = String(item?.id ?? '').split(':')[0];
      const owner = prefix && prefix !== adapter.source ? sourceFor(prefix) : null;
      if (owner?.permittedContent) owners.set(owner, [...owners.get(owner) ?? [], item]);
    }
    const elsewhere = new Set([...owners.values()].flat());
    const kept = new Set(await ownPermitted(items.filter(item => !elsewhere.has(item)), access));
    await Promise.all([...owners].map(async ([owner, rows]) => {
      for (const item of await owner.permittedContent(rows, access)) kept.add(item);
    }));
    return items.filter(item => kept.has(item));
  }
  // `unanswered` hears of a check the source could not make: its items are hidden, for now.
  async function ownPermitted(items, access, { unanswered = () => {} } = {}) {
    if (!items.length) return items;
    const applies = appliesTo(adapter.source, category);
    let described = null;
    if (typeof adapter.contentFactsFor === 'function') {
      try { described = await adapter.contentFactsFor(items, access.labels); } catch { unanswered(); return []; }
    }
    // A source that cannot carry labels has none for a limit to match.
    let labels = access.labels.length && typeof adapter.labelsForItems !== 'function' && !described
      ? new Map(items.map(item => [item, contentFacts(item, adapter.source).labels ?? []])) : null;
    if (access.labels.length && typeof adapter.labelsForItems === 'function') {
      // An unreadable label leaves the item's labels unknown, which a blocked
      // label treats as a match.
      try { labels = await adapter.labelsForItems(items, access.labels); } catch { unanswered(); labels = new Map(items.map(item => [item, undefined])); }
    }
    return items.filter(item => {
      const facts = { ...contentFacts(item, adapter.source), applies };
      if (labels) facts.labels = labels.get(item);
      const known = described?.get(item);
      if (known) Object.assign(facts, known, { applies: { ...applies, ...known.applies } });
      return access.decide(facts).effect === 'allow';
    });
  }
  // A read by id answers for the item itself before anything inside it.
  async function guardItem(result, access) {
    if (!result || Array.isArray(result)) return guardList(result, access);
    if (!(await permitted([result], access)).length) return null;
    return guardList(result, access);
  }
  async function guardList(result, access) {
    if (Array.isArray(result)) return withItsOwn(result, await permitted(result, access));
    for (const key of ['items', 'children']) {
      if (Array.isArray(result?.[key])) {
        const kept = await permitted(result[key], access);
        // A count of hidden items would disclose that they exist.
        return Object.assign(Object.create(Object.getPrototypeOf(result)), result,
          { [key]: kept, ...('total' in result ? { total: kept.length } : {}) });
      }
    }
    return result;
  }
  const wrapped = new Map();
  return new Proxy(adapter, {
    get(target, key) {
      if (key === 'permittedContent') return ownPermitted;
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function' || key === 'constructor') return value;
      if (wrapped.get(key)?.value === value) return wrapped.get(key).call;
      // The source cuts and counts a page before any limit, so a limited caller gets none:
      // null has the caller read the whole list, which is checked, and page that.
      if (key === 'getListPage') {
        const call = (...args) => (current() ? Promise.resolve(null) : value.apply(target, args));
        wrapped.set(key, { value, call });
        return call;
      }
      const check = itemReads.has(key) ? guardItem : listReads.has(key) ? guardList : null;
      const call = check ? function guarded(...args) {
        const access = current();
        const result = value.apply(target, args);
        return access ? Promise.resolve(result).then(found => check(found, access)) : result;
      } : value.bind(target);
      wrapped.set(key, { value, call });
      return call;
    },
  });
}
