/**
 * The self-hosted libraries whose pages Dayside knows, wherever a household keeps them.
 *
 * A page is told by the shape of its address, so nobody has to say which host is theirs. That is enough because each
 * address names one thing in the world: Immich and Komga give their items ids that are not used twice, and Plex, whose
 * items are only numbered, puts its server's id beside the number. The station then plays it only when it is in the
 * household's own library, and for Plex only when it is from the household's own server.
 *
 * To add an app: one row here, when the station has a content source of that name.
 *
 * Reference: __docs/reference/core/share.md
 */
const UUID = '[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}';

const APPS = {
  // /photos/<asset>, also inside an album, a person or a search
  immich: ({ pathname }) => {
    const id = new RegExp(`/photos/(${UUID})/?$`, 'i').exec(pathname)?.[1];
    return id && { item: id.toLowerCase() };
  },
  // /book/<id>, also while it is being read. A one-shot is addressed by the series Komga keeps around it.
  komga: ({ pathname }) => {
    const [, kind, id] = /\/(book|oneshot)\/(0[\dA-HJKMNP-TV-Z]{12})(?:\/read(?:-epub)?)?\/?$/.exec(pathname) ?? [];
    return id && { item: kind === 'book' ? id : `series:${id}` };
  },
  // #!/server/<server>/details?key=/library/metadata/<number>, on the household's own server or on app.plex.tv
  plex: ({ hash }) => {
    const [, server, query] = /^#!?\/server\/([\da-f]{40})\/details\?(.*)$/i.exec(hash) ?? [];
    const item = server && /^\/library\/metadata\/(\d+)$/.exec(new URLSearchParams(query).get('key') ?? '')?.[1];
    return item && { item, server: server.toLowerCase() };
  },
};

/**
 * A page that shows many of a library's pictures and none on its own: Immich's timeline, an album, a person, a search.
 * Its address says nothing about whose it is, so the title does, which Immich ends with its own name.
 */
export const libraryWall = (address, title) => (/(?:^| - )Immich$/.test(title ?? '') && !libraryPage(address) && URL.canParse(address) ? { app: 'immich' } : null);

/** The pictures drawn on such a page: `[{ item, url }]`, `url` being each one's own page. `sources` are the addresses of its images. */
export function wallItems(address, sources) {
  const thumbnail = new RegExp(`/api/assets/(${UUID})/thumbnail`, 'i');
  const items = sources.map((source) => thumbnail.exec(source)?.[1]?.toLowerCase()).filter(Boolean);
  return [...new Set(items)].map((item) => ({ item, url: new URL(`/photos/${item}`, address).href }));
}

/** What a library's page shows: `{ app, item, server? }`, `app:item` being its content id. Null for any other address. */
export function libraryPage(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  for (const [app, read] of Object.entries(APPS)) {
    const found = read(url);
    if (found) return { app, ...found };
  }
  return null;
}
