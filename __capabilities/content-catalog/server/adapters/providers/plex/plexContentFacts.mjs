/**
 * What content limits need to know about Plex items: rating, library, labels
 * and the items above them. List rows leave most of this out, so it is read
 * from the full records, in batches, and kept for a minute.
 */
const FRESH_MS = 60_000;
const BATCH = 50;
const KEPT_PARTS = 20_000;
// Only films and television are rated. Music, collections and playlists are
// checked by what is inside them.
const rated = new Set(['movie', 'show', 'season', 'episode', 'clip', 'trailer']);
const keyOf = item => {
  const id = String(item?.metadata?.ratingKey ?? item?.ratingKey ?? item?.id ?? '').replace(/^plex:/, '');
  return /^\d+$/.test(id) ? id : null;
};

export class PlexContentFacts {
  #read; #clock; #records = new Map(); #parts = new Map();

  /** @param {(keys: string) => Promise<object>} deps.read full records for a comma list of keys */
  constructor({ read, clock = Date.now }) {
    this.#read = read;
    this.#clock = clock;
  }

  async #load(keys) {
    const now = this.#clock();
    for (const [key, entry] of this.#records) if (now - entry.at >= FRESH_MS) this.#records.delete(key);
    const wanted = [...new Set(keys)].filter(key => !this.#records.has(key));
    for (let index = 0; index < wanted.length; index += BATCH) {
      const batch = wanted.slice(index, index + BATCH);
      const value = this.#read(batch.join(',')).then(answer => {
        const rows = new Map((answer?.MediaContainer?.Metadata ?? []).map(row => [String(row.ratingKey), row]));
        for (const row of rows.values()) this.#keepParts(row);
        return rows;
      });
      for (const key of batch) this.#records.set(key, { at: now, value });
      value.catch(() => batch.forEach(key => { if (this.#records.get(key)?.value === value) this.#records.delete(key); }));
    }
    const found = new Map();
    await Promise.all([...new Set(keys)].map(async key => found.set(key, (await this.#records.get(key).value).get(key) ?? null)));
    return found;
  }

  // A file link names a part, and Plex cannot say which item a part belongs to.
  #keepParts(row) {
    for (const part of (row.Media ?? []).flatMap(media => media.Part ?? [])) {
      this.#parts.delete(String(part.id));
      this.#parts.set(String(part.id), String(row.ratingKey));
    }
    while (this.#parts.size > KEPT_PARTS) this.#parts.delete(this.#parts.keys().next().value);
  }

  itemForPart(partId) { return this.#parts.get(String(partId)) ?? null; }

  /** @returns {Promise<Map<object, object>>} facts for each item; nothing for an item Plex does not know */
  async forItems(items) {
    // Parents an item names are read together with it, not after it.
    const named = items.flatMap(item => (keyOf(item) ? [item.parentId, item.grandparentId] : [])).filter(Boolean).map(id => keyOf({ id }));
    const own = await this.#load([...items.map(keyOf), ...named].filter(Boolean));
    const above = row => [row?.parentRatingKey, row?.grandparentRatingKey].filter(Boolean).map(String);
    const parents = await this.#load(items.flatMap(item => above(own.get(keyOf(item)))));
    return new Map(items.map(item => {
      const key = keyOf(item);
      // A library, a search heading or another entry with no record of its own.
      if (!key) return [item, { labels: [], applies: { rating: false, labels: false, people: false } }];
      const row = own.get(key);
      if (!row) return [item, {}];
      const lineage = [row, ...above(row).map(id => parents.get(id)).filter(Boolean)];
      return [item, {
        rating: lineage.map(entry => entry.contentRating).find(Boolean) ?? null,
        libraryId: row.librarySectionID == null ? null : String(row.librarySectionID),
        lineage: [key, ...above(row)].map(id => `plex:${id}`),
        labels: [...new Set(lineage.flatMap(entry => (entry.Label ?? []).map(label => label.tag)))],
        applies: { rating: rated.has(row.type), people: false },
      }];
    }));
  }
}
