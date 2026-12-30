/**
 * The one place a Plex row is made. Whatever a row is for (search, a list, its own
 * page, the day's picks), it says the shape of its picture here, from the same record,
 * so one item has one shape everywhere. `PlexAdapter.sameShape.test.mjs` keeps the
 * adapter from making a row anywhere else.
 *
 * @module content-catalog/adapters/providers/plex/plexRows
 */
import { ListableItem } from '../../../domain/capabilities/Listable.mjs';
import { PlayableItem } from '../../../domain/capabilities/Playable.mjs';
import { artOf } from '../../../domain/media/mediaArt.mjs';
import { plexArtShape } from './plexMediaFacts.mjs';

/** What a collection holds (Plex's `subtype`) → the type of the library it is in. */
const HOLDS = Object.freeze({
  movie: 'movie',
  show: 'show', season: 'show', episode: 'show',
  artist: 'artist', album: 'artist', track: 'artist',
});

/**
 * @param {{sectionType: (id: string) => string|null|undefined}} deps - a library's type by its id
 * @returns {{listable: Function, playable: Function, plain: Function}} each takes Plex's own
 *   record of the thing (null when it has none) and the row's fields
 */
export function plexRows({ sectionType }) {
  const facts = (raw) => {
    const shape = plexArtShape(raw);
    const holds = raw?.type !== 'collection' ? null
      : HOLDS[raw.subtype] ?? (raw.librarySectionID != null ? sectionType(String(raw.librarySectionID)) : null);
    return { ...(shape ? { artShape: shape } : {}), ...(holds ? { librarySectionType: holds } : {}) };
  };
  const stated = (raw, fields) => ({ ...fields, metadata: { ...fields.metadata, ...facts(raw) } });
  return {
    listable: (raw, fields) => new ListableItem(stated(raw, fields)),
    playable: (raw, fields) => new PlayableItem(stated(raw, fields)),
    /** A row with no metadata of its own (the picks, a label's items): its `art` says it. */
    plain: (raw, fields) => ({ ...fields, art: artOf(stated(raw, fields)) }),
  };
}

export default plexRows;
