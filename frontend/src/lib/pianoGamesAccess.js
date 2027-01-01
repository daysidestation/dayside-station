import { useEffect, useState } from 'react';

/** Today's `piano.games` decision in an answer from `GET /api/v1/entitlements`, or null when it holds none. */
export function activePianoGamesDecision(payload, at = Date.now()) {
  return (payload?.items ?? [])
    .filter((item) => item?.capabilityId === 'piano.games'
      && item?.subject?.kind === 'learner'
      && item?.period?.kind === 'interval'
      && /^school-day:\d{4}-\d{2}-\d{2}$/.test(item.period.id ?? '')
      && Number.isFinite(item.period.startsAt)
      && Number.isFinite(item.period.endsAt)
      && at >= item.period.startsAt && at < item.period.endsAt)
    .sort((left, right) => right.period.startsAt - left.period.startsAt)[0] ?? null;
}

const CHECKING = Object.freeze({ allowed: false, checking: true, reason: 'Checking...' });
const OPEN = Object.freeze({ allowed: true, checking: false, reason: null });
const SCHOOL_FIRST = Object.freeze({ allowed: false, checking: false, reason: "Finish today's school work first." });
const UNKNOWN = Object.freeze({ allowed: false, checking: false, reason: "Can't check right now. Try again soon." });
// The station answered, and the answer is that this account may not ask. Closed, like every other answer that is not a yes.
const REFUSED = Object.freeze({ allowed: false, checking: false, reason: "This account can't play here. Ask whoever set it up." });

const pageFetch = (...args) => globalThis.fetch(...args);

async function readAccess(userId, { fetchImpl, adults }) {
  let refused = false;
  const read = (url) => fetchImpl(url).then((r) => {
    if (r.status === 401 || r.status === 403) refused = true;
    return r.ok ? r.json() : null;
  }).catch(() => null);
  if (adults) {
    const people = await read('/api/v1/piano/users');
    // Only a plain `false` from the station says that School does not track this person.
    if (people?.users?.find((person) => person.id === userId)?.schoolLearner === false) return OPEN;
  }
  const query = new URLSearchParams({
    capabilityId: 'piano.games', subjectKind: 'learner', subjectId: userId, periodKind: 'interval',
  });
  const decision = activePianoGamesDecision(await read(`/api/v1/entitlements?${query}`));
  if (!decision && refused) return REFUSED;
  if (!decision || decision.degraded === true || decision.basisState === 'indeterminate') return UNKNOWN;
  return decision.decision === 'granted' ? OPEN : SCHOOL_FIRST;
}

/**
 * Whether this person may start a game with a friend now, for pages outside the piano: the same `piano.games`
 * entitlement as the piano's Games mode (school first). Closed until it answers granted, so a failed or undecided read
 * stays closed. `reason` is what the page says while it is closed.
 *
 * @param {string|null} [userId] absent while there is nothing to start: nothing is read
 * @param {object} [options]
 * @param {boolean} [options.adults] the person may be an adult. The entitlement has no answer for somebody without a
 *   school day, so the station's list of people is asked first, as the piano does
 * @param {number} [options.recheckMs] for a page that stays open: ask again this often while it is closed
 */
export function usePianoGamesAccess(userId, { fetchImpl = pageFetch, adults = false, recheckMs = 0 } = {}) {
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!userId) return undefined;
    let alive = true;
    let timer = null;
    const ask = async () => {
      const access = await readAccess(userId, { fetchImpl, adults });
      if (!alive) return;
      setAnswer({ userId, access });
      if (!access.allowed && recheckMs) timer = setTimeout(ask, recheckMs);
    };
    ask();
    return () => {
      alive = false;
      clearTimeout(timer);
      setAnswer(null);
    };
  }, [userId, fetchImpl, adults, recheckMs]);
  return answer && answer.userId === userId ? answer.access : CHECKING;
}
