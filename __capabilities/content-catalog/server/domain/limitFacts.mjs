/**
 * What a content limit may ask of an item (its library, rating, labels, people and
 * what it is part of), from a row a source gave. Kept beside an item that is stored,
 * so the item's own source can check it for each caller later without its whole
 * record. A source that looks the facts up by id needs only the id.
 *
 * Kept under the names the source used, as an item's `metadata`:
 * `permittedContent([{ id, metadata: facts }], access)`.
 *
 * @module content-catalog/domain/limitFacts
 */
const FACTS = [
  'librarySectionID', 'librarySectionTitle', 'libraryId', 'seriesId', 'parentId', 'grandparentId',
  'parentRatingKey', 'grandparentRatingKey', 'contentRating',
];
const NAMES = { labels: 'tag', people: 'name' };

/** @returns {Object} only the facts the item states */
export function limitFactsOf(item) {
  const facts = {};
  for (const key of FACTS) {
    const value = item?.[key] ?? item?.metadata?.[key];
    if (value !== undefined && value !== null && value !== '') facts[key] = value;
  }
  for (const [key, name] of Object.entries(NAMES)) {
    const list = item?.[key] ?? item?.metadata?.[key];
    if (Array.isArray(list)) facts[key] = list.map((entry) => entry?.[name] ?? entry).filter((entry) => typeof entry === 'string');
  }
  return facts;
}
