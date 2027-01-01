// What a game is to the Library, and which devices can be sent one. A game is a kind of its own: it is never played
// or queued here, only opened on a screen that says it runs games (`gameRuntime`, the server's own rule).
import { formatOf, gameReference } from '@shared-contracts/media/itemFormat.mjs';
import { gameRuntime } from '@shared-contracts/media/capabilities.mjs';

export const isGame = (item) => !!item && formatOf(item) === 'game';

/** A console: a list of games. It opens as a list, and there is nothing to play as a whole. */
export const holdsGames = (item) => (item?.type ?? item?.metadata?.type) === 'console' || gameReference(item?.id ?? item?.contentId)?.startsWith('console:') === true;

/**
 * What is known of a game's copy for screens, or null when the item at hand does not say (its page does).
 * `library` is null when there is no such copy.
 * @returns {null | { library: null | { system: string, gameId: string, saves: boolean } }}
 */
export const gameFacts = (item) => (item?.metadata?.runtimes ? { library: item.metadata.library ?? null } : null);

/** Does a device that says `words` run games of `system` on its page? With no system known yet, games of any. */
export const takesGame = (words, system = null) => (system
  ? gameRuntime(words, system) === 'web'
  : (words?.games ?? []).some((word) => word.endsWith(':web')));

/** The same thing by two ids: a screen reports a game as `arcade:<place>`, whatever id it was sent by. */
export function sameContent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const place = (id) => (isGame({ contentId: id }) ? id.slice(id.indexOf(':') + 1) : null);
  return place(a) !== null && place(a) === place(b);
}
