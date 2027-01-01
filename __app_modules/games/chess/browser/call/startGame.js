import { isUnderWay } from '../../portable/liveChess.mjs';

/**
 * Seats the two ends of a call at one game. Whoever is at the screen hosts and the caller joins. Nobody's game time is
 * used, as in every game with a friend (see `__docs/reference/gaming/live-chess.md`).
 *
 * @returns {Promise<{ game?: object, joined?: boolean, problem?: string }>} `joined`: this call made the game or took its seat
 */
export async function startGame(api, { person, caller }) {
  const failed = { problem: 'The board did not open. Try again.' };
  const { games } = await api.list();
  if (!Array.isArray(games)) return failed;
  const theirs = games.find(game => game.state !== 'ended' && [game.host?.id, game.guest?.id].includes(person.id));
  if (isUnderWay(theirs)) {
    if ([theirs.host.id, theirs.guest.id].includes(caller.id)) return { game: theirs, joined: false };
    const other = theirs.host.id === person.id ? theirs.guest : theirs.host;
    return { problem: `${person.name} is already playing against ${other.name}.` };
  }
  // An offer they made at the piano is taken as it is.
  const open = theirs ?? (await api.offer({ host: person })).game;
  if (!open) return failed;
  const { game, error } = await api.join(open.id, { player: caller });
  if (!error && game) return { game, joined: true };
  if (!theirs) await api.leave(open.id, { by: person.id });
  return error === 'not_open' ? { problem: `Somebody else has just joined ${person.name}.` } : failed;
}
