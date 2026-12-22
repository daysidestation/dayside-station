// The request-driven unlock (lockdown release, print management) answers the
// backend directly, so it applies the same two rules as the passive scan path:
// a clear lead over everyone else, and two touches by the same person.
export const MIN_LEAD = 10;

function credited(result, candidates) {
  const username = candidates.find((c) => c?.uuid === result.uuid)?.username;
  if (!username) return null;
  const own = new Set(candidates.filter((c) => c?.username === username).map((c) => c.uuid));
  const scores = result.scores || [];
  const best = Math.max(0, ...scores.filter((s) => own.has(s.uuid)).map((s) => s.score));
  const rival = Math.max(0, ...scores.filter((s) => !own.has(s.uuid)).map((s) => s.score));
  return rival && best - rival < MIN_LEAD ? null : username;
}

export async function confirmUnlock(scan, candidates) {
  let first = null;
  let result;
  for (let touch = 0; touch < 2; touch += 1) {
    result = await scan();
    if (!result?.matched) return { matched: false, reason: result?.reason || 'no-match' };
    const username = credited(result, candidates);
    if (!username || (first && username !== first)) return { matched: false, reason: 'no-match' };
    first = username;
  }
  return { matched: true, uuid: result.uuid, username: first };
}
