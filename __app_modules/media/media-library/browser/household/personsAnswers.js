// household/personsAnswers.js
// The Library's answers are for whoever is signed in. When that changes, everything kept in
// memory for the last person goes at once, also what a mounted page shows, and is asked for
// again. On display keeps each person's answers apart by itself (browse/displaysMemory.js: a
// `#key` in the address); the household's search scopes are nobody's own and are only read again.
import { forgetApiResources, invalidateApiResources } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { subscribeToken } from '../../../../../frontend/src/lib/auth.js';

const CONFIG = 'api/v1/media/config';
const READ_HERE = /^api\/v1\/(media|library|list|info|play|queue)\//;
const isAPersons = (path) => typeof path === 'string' && READ_HERE.test(path) && path !== CONFIG && !path.includes('#');

const listeners = new Set();
/** For answers held outside the shared read: `listener` runs when they are to go. */
export function onAnswersForgotten(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function forget() {
  forgetApiResources(isAPersons);
  invalidateApiResources((path) => path === CONFIG);
  for (const listener of listeners) listener();
}

let last;
/** `person`: who the server says is signed in (browse/DisplaysProvider.jsx). */
export function answersAreFor(person) {
  const other = last !== undefined && last !== person;
  last = person;
  if (other) forget();
}

// A sign-in or sign-out on this page, also while no page of the Library is open.
subscribeToken(forget);
