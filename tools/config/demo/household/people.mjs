/** Who does what in the household apps. A renamed person is one edit here. */
export const PEOPLE = Object.freeze({
  keeper: 'olive', // runs the house, approves chores
  rider: 'popeye', // the other parent; drives the harbor truck
  giver: 'robin-hood', // earns the most coins and gives them away
  saver: 'mickey', // coins go in the jar and stay there
  littlest: 'winnie',
  detective: 'sherlock', // a guest
  visitor: 'dorothy', // a guest
});

export const PARENTS = Object.freeze([PEOPLE.keeper, PEOPLE.rider]);
export const EARNERS = Object.freeze([PEOPLE.giver, PEOPLE.saver, PEOPLE.littlest]);
export const GUESTS = Object.freeze([PEOPLE.detective, PEOPLE.visitor]);

/** Everyone above who is really in the household file, so a removed person is skipped. */
export const present = (ids, users) => ids.filter((id) => users.some((user) => user.id === id));
