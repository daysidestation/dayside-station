// lib/openWays.js
// What each kind of content opens in when it has a window to itself (/content/<content-id> or /content/games/<system>/<game>, composition/screens/widgets/
// TitleWindow.jsx): the one table. On the page itself music and film use the bottom bar, a picture opens large
// (browse/PictureView.jsx) and pages open in the reader.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';
import { gameFacts, holdsGames, isGame } from '../cast/gameTargets.js';
import { isPicture } from '../search/showOn.js';
import { readingOf } from './reading.js';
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
  if (isGame({ ...record, id })) {
    const copy = gameFacts(record)?.library;
    return copy ? { way: 'game', system: copy.system, game: copy.gameId } : libraryPage(id);
  }
  if (holdsGames(record)) return { way: 'page', href: toUrl({ view: 'catalog', params: { path: id.replace(':', '/') } }) };
  if (isScore(id)) return { way: 'score' };
  const reading = readingOf(record);
  if (reading) return reading === 'pages' ? { way: 'read' } : libraryPage(id);
  if (isPicture({ ...record, id })) return { way: 'art' };
  const fitness = fitnessPage(record);
  if (fitness) return { way: 'page', href: fitness };
  const can = record.capabilities ?? [];
  const holds = isContainer(record) || (can.includes('queueable') && !can.includes('playable'));
  return { way: holds ? 'queue' : 'play' };
}
