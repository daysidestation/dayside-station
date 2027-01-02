/**
 * What the lobby, or an invitation that was answered, tells the game that opens next. Kept here, in memory, read once:
 * the two hosts of a piano game (the tablet's Games mode and the office screen) open a game with nothing but its id.
 *
 *   { mode: 'join', gameId, peer }   the game the station started when an invitation was accepted; `peer` is the other screen
 *   { mode: 'computer' }             go straight to the game against the computer, with no lobby
 *
 * It is only believed for a short time, so a leftover never starts anything by itself later.
 */
const BELIEVED_MS = 60_000;
let pending = null;
/** A page that mounts twice in a row (development's strict mode) is handed the same one, not nothing. */
let taken = null;
const AGAIN_MS = 1_500;

export function setHandoff(handoff, now = Date.now()) {
  pending = { handoff, at: now };
  taken = null;
}

/** The handoff, once. */
export function takeHandoff(now = Date.now()) {
  if (taken && now - taken.at < AGAIN_MS) return taken.handoff;
  const last = pending;
  pending = null;
  const handoff = last && now - last.at < BELIEVED_MS ? last.handoff : null;
  taken = handoff ? { handoff, at: now } : null;
  return handoff;
}

/** What the next game will be handed, without taking it. */
export function peekHandoff(now = Date.now()) {
  if (taken && now - taken.at < AGAIN_MS) return taken.handoff;
  return pending && now - pending.at < BELIEVED_MS ? pending.handoff : null;
}

/** The handoff no game has taken yet (a game that took it owns leaving it), or null. */
export function unclaimedHandoff(now = Date.now()) {
  return pending && now - pending.at < BELIEVED_MS ? pending.handoff : null;
}

/** Forget the handoff: the game it names is over before any screen took it. */
export function clearHandoff() {
  pending = null;
  taken = null;
}

/** Which house screen this page is, said by the host that mounts the invitations: 'piano', 'office', or null. */
let houseScreen = null;
export const setHouseScreen = (screenId) => { houseScreen = screenId; };
export const getHouseScreen = () => houseScreen;
