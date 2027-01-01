// Classify the record once for Library menus and standalone windows. A
// missing runtime list means the full record still needs to be fetched.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';
import { gameFacts, holdsGames, isGame } from '../cast/gameTargets.js';
import { isPicture, isShowItem } from '../search/showOn.js';
import { readingOf } from './reading.js';

export function itemAccess(item) {
  if (holdsGames(item)) return { kind: 'unplayable', window: 'catalog' };
  if (isGame(item)) {
    const facts = gameFacts(item);
    if (facts && !facts.library) return { kind: 'unplayable', window: 'detail' };
    return { kind: 'game', window: 'game', copy: facts?.library };
  }
  const reading = readingOf(item);
  if (reading) return reading === 'pages'
    ? { kind: 'pages', window: 'read' }
    : { kind: 'unplayable', window: 'detail' };
  if (isShowItem(item)) return { kind: 'show', window: isPicture(item) ? 'art' : 'play' };
  const can = item?.capabilities ?? [];
  const collection = (item && item.itemType !== 'leaf' && isContainer(item))
    || (can.includes('queueable') && !can.includes('playable'));
  return collection ? { kind: 'collection', window: 'queue' } : { kind: 'leaf', window: 'play' };
}
