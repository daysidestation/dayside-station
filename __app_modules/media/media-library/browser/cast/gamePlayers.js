// Whose saved game a send opens: what to ask, from the players answer of the emulator
// (`GET emulator/games/:system/:gameId/players`), and the words for each saved game. Pure.
import { playedAtLabel } from '../household/householdModel.js';

const NOBODY = Object.freeze({ player: 'nobody' });
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/**
 * @param {object} answer  the players answer
 * @param {string|null} me  the member signed in here
 * @returns {null
 *   | { kind: 'send', choice: { player: string }, unsaved: 'game'|'sender'|null }
 *   | { kind: 'refused', owner: object }
 *   | { kind: 'ask', saved: object[], fresh: object[], justPlay: boolean }}  null for an answer that can't be read.
 *   `unsaved` is why nothing will be saved, to be said before the send; `fresh` says of each person whether a saved
 *   game of theirs is `keeps` beside a new one
 */
export function playersQuestion(answer, me) {
  const { savesHere, ownedBy = null, players, mayStartNewFor, mayJustPlay } = answer ?? {};
  if (typeof savesHere !== 'boolean' || !Array.isArray(players) || !Array.isArray(mayStartNewFor)) return null;
  if (!savesHere) return { kind: 'send', choice: NOBODY, unsaved: 'game' };
  if (ownedBy && !mayStartNewFor.some(({ id }) => same(id, ownedBy.id))) return { kind: 'refused', owner: ownedBy };
  const own = mayStartNewFor.find(({ id }) => same(id, me));
  if (!ownedBy && !players.length) {
    if (own) return { kind: 'send', choice: choiceOf(own), unsaved: null };
    if (!mayStartNewFor.length) return { kind: 'send', choice: NOBODY, unsaved: 'sender' };
  }
  const fresh = mayStartNewFor.map((person) => ({ ...person, keeps: players.some(({ id }) => same(id, person.id)) }));
  return { kind: 'ask', saved: players, fresh, justPlay: mayJustPlay === true };
}

/** What the load is told: a person's saved game, a new one (also where no save was shown: one can have been made since), or nobody's. */
export function choiceOf(person, { fresh = false } = {}) {
  if (!person) return { ...NOBODY };
  return { player: person.id, ...(fresh ? { start: 'new' } : {}) };
}

/** Where a saved game is open at this moment, or null when it is not, or nobody knows. */
export const openWords = ({ openOn }) => (openOn?.name ? `Open on ${openOn.name} now` : null);

/** "Yesterday 4:10 PM · Den TV", as far as it is known. */
export function whenWhere({ lastPlayedAt, lastDevice }, now = new Date()) {
  return [playedAtLabel(lastPlayedAt, now) ?? 'No record of when it was played', lastDevice?.name].filter(Boolean).join(' · ');
}

/** What is known of a saved game. */
export function knownOf({ has }) {
  if (!has) return 'This save can’t be read just now';
  const kept = [has.save && 'the game’s own save', has.moment && 'the moment it stopped'].filter(Boolean);
  return `Keeps ${kept.join(' and ')}`;
}
