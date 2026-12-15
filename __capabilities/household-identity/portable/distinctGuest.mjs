/**
 * One rule for naming a new guest who must be someone other than the people
 * already on a list. The directory answers a repeated name with the guest it
 * already has, so the same name is the same guest from one meeting to the next.
 * When that guest is already on this list, the guest being added is someone
 * else of the same name: the next candidate is tried, "Name 2", "Name 3", …,
 * in that order, so every planner (and the data step) numbers alike.
 */

const DEFAULT_LIMIT = 50;

/** The `n`th name tried for `base` (n from 1): "Base", "Base 2", "Base 3", … */
export function guestNameCandidate(base, n) {
  return n <= 1 ? base : `${base} ${n}`;
}

/**
 * @param {object} args
 * @param {string} args.name - the name typed
 * @param {(name: string) => Promise<{person: {kind: string, id: string}}>} args.createGuest
 * @param {(entry: object) => boolean} args.taken - true when that guest is already on the list
 * @param {number} [args.limit]
 * @returns {Promise<object>} the directory entry of a guest not on the list
 */
export async function createDistinctGuest({ name, createGuest, taken, limit = DEFAULT_LIMIT }) {
  const base = String(name).trim();
  for (let n = 1; n <= limit; n += 1) {
    const entry = await createGuest(guestNameCandidate(base, n));
    if (!taken(entry)) return entry;
  }
  throw Object.assign(new Error(`No distinct guest for "${base}"`), { code: 'guest_unavailable' });
}
