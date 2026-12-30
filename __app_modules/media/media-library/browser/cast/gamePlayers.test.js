import { describe, expect, it } from 'vitest';
import { choiceOf, knownOf, openWords, playersQuestion, whenWhere } from './gamePlayers.js';

const person = (id, name) => ({ id, name, avatar: {} });
const A = person('adult-a', 'Adult A'); const C = person('child-a', 'Child A'); const D = person('child-b', 'Child B');
const row = (who, more = {}) => ({ ...who, mine: false, lastPlayedAt: null, lastDevice: null, has: { save: true, moment: false }, ...more });
const answer = (more = {}) => ({ saveMode: 'battery', savesHere: true, ownedBy: null, players: [], mayStartNewFor: [A, C, D], mayJustPlay: true, ...more });

describe('what the players answer asks of the sender', () => {
  it('nothing, for a game that cannot save here: it is sent as nobody, whoever owns it, and that is said', () => {
    expect(playersQuestion(answer({ savesHere: false, ownedBy: C, mayStartNewFor: [] }), 'adult-a')).toEqual({ kind: 'send', choice: { player: 'nobody' }, unsaved: 'game' });
  });
  it('someone else’s game is refused, naming them', () => {
    expect(playersQuestion(answer({ ownedBy: C, mayStartNewFor: [], mayJustPlay: false }), 'child-b')).toEqual({ kind: 'refused', owner: C });
  });
  it('a game of one person the sender may start for asks, with that person only', () => {
    const asked = playersQuestion(answer({ ownedBy: C, mayStartNewFor: [C], players: [row(C)], mayJustPlay: false }), 'adult-a');
    expect(asked).toMatchObject({ kind: 'ask', justPlay: false, saved: [{ id: 'child-a' }], fresh: [{ id: 'child-a', keeps: true }] });
    expect(playersQuestion(answer({ ownedBy: C, mayStartNewFor: [C], mayJustPlay: false }), 'child-a')).toMatchObject({ kind: 'ask', saved: [], fresh: [{ id: 'child-a', keeps: false }] });
  });
  it('any saved game asks, one that cannot be read included', () => {
    expect(playersQuestion(answer({ players: [row(C, { has: null })] }), 'adult-a')).toMatchObject({ kind: 'ask', justPlay: true, saved: [{ id: 'child-a' }] });
  });
  it('with none it begins the sender’s own game, by name and without a question', () => {
    expect(playersQuestion(answer(), 'Adult-A')).toEqual({ kind: 'send', choice: { player: 'adult-a' }, unsaved: null });
  });
  it('a sender who has no game of their own is asked whose, or plays unsaved', () => {
    expect(playersQuestion(answer({ mayStartNewFor: [C] }), null)).toMatchObject({ kind: 'ask', saved: [], fresh: [{ id: 'child-a' }] });
    expect(playersQuestion(answer({ mayStartNewFor: [] }), null)).toEqual({ kind: 'send', choice: { player: 'nobody' }, unsaved: 'sender' });
  });
  it('an answer it cannot read is no answer', () => {
    for (const bad of [null, {}, { savesHere: true }, 'x']) expect(playersQuestion(bad, 'adult-a')).toBeNull();
  });
});

describe('the words of a saved game', () => {
  const now = new Date(2026, 11, 29, 18, 0);
  it('when and where, as far as they are known', () => {
    const at = new Date(2026, 11, 28, 16, 10).toISOString();
    expect(whenWhere(row(C, { lastPlayedAt: at, lastDevice: { id: 'den-tv', name: 'Den TV' } }), now)).toMatch(/^Yesterday 4:10\sPM · Den TV$/);
    expect(whenWhere(row(C, { lastPlayedAt: at }), now)).toMatch(/^Yesterday 4:10\sPM$/);
    expect(whenWhere(row(C), now)).toBe('No record of when it was played');
  });
  it('what is kept', () => {
    expect(knownOf(row(C, { has: { save: true, moment: true } }))).toBe('Keeps the game’s own save and the moment it stopped');
    expect(knownOf(row(C))).toBe('Keeps the game’s own save');
    expect(knownOf(row(C, { has: { save: false, moment: true } }))).toBe('Keeps the moment it stopped');
    expect(knownOf(row(C, { has: null }))).toBe('This save can’t be read just now');
  });
  it('where it is open now', () => {
    expect(openWords(row(C, { openOn: { id: 'den-tv', name: 'Den TV' } }))).toBe('Open on Den TV now');
    for (const one of [row(C), row(C, { openOn: null })]) expect(openWords(one)).toBeNull();
  });
  it('a choice as the load takes it', () => {
    expect(choiceOf(C)).toEqual({ player: 'child-a' });
    // Also where the list showed no save: one can have been made since.
    expect(choiceOf(C, { fresh: true })).toEqual({ player: 'child-a', start: 'new' });
    expect(choiceOf(null)).toEqual({ player: 'nobody' });
  });
});
