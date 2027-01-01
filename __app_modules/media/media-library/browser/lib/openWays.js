// lib/openWays.js
// What each kind of content opens in when it has a window to itself (/content/<content-id> or /content/games/<system>/<game>, composition/screens/widgets/
// TitleWindow.jsx): the one table. On the page itself music and film use the bottom bar, a picture opens large
// (browse/PictureView.jsx) and pages open in the reader.
import { itemAccess } from './itemAccess.js';
import { toUrl } from './routes.js';

const never = () => false;
const libraryPage = (contentId) => ({ way: 'page', href: toUrl({ view: 'item', params: { contentId } }) });

/**
 * @param {object} record  what the server says of the item (`api/v1/info/<id>`)
 * @param {object} [rules]  what other apps say is theirs
 * @param {(id: string) => boolean} [rules.isScore]  sheet music that is engraved, not pages of it
 * @param {(record: object) => string|null} [rules.fitnessPage]  its address in the Fitness app, when it is one of theirs
 * @returns {{ way: 'page', href: string } | { way: 'game', system: string, game: string } | { way: 'score'|'art'|'read'|'play'|'queue' }}
 *   `page`: an app with a page of its own. The rest open on the screen itself.
 */
export function openWayOf(record, { isScore = never, fitnessPage = () => null } = {}) {
  const id = record.id ?? record.contentId;
  const { window: way, copy } = itemAccess(record);
  if (way === 'game') return copy ? { way, system: copy.system, game: copy.gameId } : libraryPage(id);
  if (way === 'catalog') return { way: 'page', href: toUrl({ view: 'catalog', params: { path: id.replace(':', '/') } }) };
  if (isScore(id)) return { way: 'score' };
  if (way === 'detail') return libraryPage(id);
  if (way === 'read' || way === 'art') return { way };
  const fitness = fitnessPage(record);
  return fitness ? { way: 'page', href: fitness } : { way };
}
