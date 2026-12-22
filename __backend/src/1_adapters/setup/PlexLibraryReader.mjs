import { readServiceJson, rejected, serviceOrigin } from './serviceRequest.mjs';

const KINDS = new Map([['movie', 'movies'], ['show', 'tv'], ['artist', 'music']]);

/**
 * Proves a Plex token by listing its libraries, then reads one item from each.
 * `libraries` says `available`, `empty` or `unknown` for movies, tv and music;
 * a kind with no library is absent. No title leaves this class.
 */
export class PlexLibraryReader {
  constructor({ fetch = globalThis.fetch, timeout = 5000 } = {}) { Object.assign(this, { fetch, timeout }); }

  async verify({ url, credential }) {
    const origin = serviceOrigin(url);
    const signal = AbortSignal.timeout(this.timeout);
    const read = async path => {
      const body = await readServiceJson(origin + path, {
        name: 'Plex', headers: { 'X-Plex-Token': credential }, fetch: this.fetch, signal,
      });
      if (!Number.isSafeInteger(body?.MediaContainer?.size)) throw rejected('Plex', 'url');
      return body.MediaContainer;
    };
    const { size, Directory: sections = [] } = await read('/library/sections');
    if (!Array.isArray(sections) || sections.length !== size) throw rejected('Plex', 'url');

    const found = await Promise.all(sections.filter(section => KINDS.has(section?.type)).map(async ({ type, key }) => {
      const kind = KINDS.get(type);
      if (!/^\d{1,20}$/.test(String(key))) return { kind, state: 'unknown' };
      try {
        const page = await read(`/library/sections/${key}/all?X-Plex-Container-Start=0&X-Plex-Container-Size=1`);
        return { kind, state: page.size > 0 || page.totalSize > 0 ? 'available' : 'empty' };
      } catch (error) {
        return { kind, state: 'unknown', error };
      }
    }));
    // A token that lists libraries but can open none of them is no use here.
    if (found.length && found.every(({ error }) => error)) throw found[0].error;
    const libraries = {};
    for (const state of ['empty', 'unknown', 'available']) {
      for (const item of found) if (item.state === state) libraries[item.kind] = state;
    }
    return { url: origin, libraries };
  }
}
