/**
 * How the agenda's data step names guests for nameless seats that share a name:
 * "Name", then "Name 2", "Name 3", … The directory answers a repeated name with
 * the guest it already has, so the same name is the same guest from one meeting
 * to the next. Planners do not number: a name whose guest is already on the list
 * is "already here".
 */

/** The `n`th name tried for `base` (n from 1): "Base", "Base 2", "Base 3", … */
export function guestNameCandidate(base, n) {
  return n <= 1 ? base : `${base} ${n}`;
}
