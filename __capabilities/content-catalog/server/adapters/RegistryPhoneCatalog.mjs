const digits = (id) => /^\d+$/.test(String(id));
const numericPlexId = /^plex:\d+$/;

/** Candidate discovery only. The listening-book application evaluates policy on
 * freshly resolved metadata before accepting anything discovered here. */
export class RegistryPhoneCatalog {
  constructor({ contentRegistry, rulesFor }) {
    this.contentRegistry = contentRegistry;
    this.rulesFor = rulesFor;
  }

  listCandidates = async (policy) => {
    const rules = this.rulesFor(policy, { source: 'plex' });
    if (!rules) return [];
    const plex = this.contentRegistry?.get?.('plex');
    if (typeof plex?.getList !== 'function') return [];

    const ids = new Set();
    const visited = new Set();
    const read = async (path) => {
      if (visited.has(path)) return [];
      visited.add(path);
      return (await plex.getList(path)) || [];
    };
    const addList = async (path) => {
      for (const item of await read(path)) {
        if (!numericPlexId.test(item.id)) continue;
        ids.add(item.id);
        if ((item.type ?? item.metadata?.type) === 'artist') {
          for (const album of await read(item.id)) if (numericPlexId.test(album.id)) ids.add(album.id);
        }
      }
    };
    const libraries = new Set([
      ...(rules.auto_approved_libraries ?? []), ...(rules.label_gated?.libraries ?? []),
    ].filter(digits).map(String));
    for (const library of libraries) {
      await addList(`plex:library/sections/${library}/all`);
      await addList(`plex:library/sections/${library}/collections`);
    }
    for (const id of (rules.ancestor_gated?.allowed_ids ?? []).filter(digits)) {
      ids.add(`plex:${id}`);
      await addList(`plex:${id}`);
    }
    for (const id of (rules.playlist_gated?.allowed_playlist_ids ?? []).filter(digits)) {
      ids.add(`plex:${id}`);
      await addList(`plex:${id}`);
    }
    return [...ids];
  };

  listTracks = async (albumId) => {
    if (!digits(albumId)) return [];
    const plex = this.contentRegistry?.get?.('plex');
    const items = await plex?.getList?.(`plex:${albumId}`);
    return (items || [])
      .filter((item) => numericPlexId.test(item.id) && (item.type ?? item.metadata?.type) === 'track')
      .map((item) => item.id.slice('plex:'.length));
  };

  loadArtwork = async (item) => {
    const plex = this.contentRegistry?.get?.('plex');
    return plex?.getArtworkData?.(item.ratingKey) ?? null;
  };
}
