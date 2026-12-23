/**
 * Applies the current caller's content limits to one content source. The
 * registry wraps every source it holds, so a new screen or service that reads
 * through the registry cannot skip the limits.
 *
 * Only results that leave the source are checked. A source's calls to its own
 * methods stay unfiltered, so lookups such as an item's parents keep working.
 */
const listReads = new Set(['getList', 'resolvePlayables', 'search', 'resolveSiblings']);
const itemReads = new Set(['getItem', 'getMetadata']);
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

export function guardContentSource(adapter, { current }) {
  async function permitted(items, access) {
    let labels = null;
    if (access.labels.length && typeof adapter.labelsForItems === 'function') {
      // An unreadable label leaves the item's labels unknown, which a blocked
      // label treats as a match.
      try { labels = await adapter.labelsForItems(items, access.labels); } catch { labels = new Map(items.map(item => [item, undefined])); }
    }
    return items.filter(item => {
      const facts = contentFacts(item, adapter.source);
      if (labels) facts.labels = labels.get(item);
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
    if (Array.isArray(result)) return permitted(result, access);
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
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function' || key === 'constructor') return value;
      if (wrapped.get(key)?.value === value) return wrapped.get(key).call;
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
