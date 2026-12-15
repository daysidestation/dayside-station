/**
 * The people an item is for at one meeting: the standing people, less those
 * away, plus those added, then narrowed by the item's audience selector.
 */
import { ParticipantRef } from '../ids.mjs';
import { AudienceSelector } from '../value-objects/AudienceSelector.mjs';

function toRef(ref) {
  return ref instanceof ParticipantRef ? ref : ParticipantRef.parse(ref);
}

/**
 * @param {object} input
 * @param {Array<ParticipantRef|string>} input.standing
 * @param {{away?: Array<ParticipantRef|string>, added?: Array<ParticipantRef|string>}} [input.presence]
 * @param {AudienceSelector|object|null} [input.selector] - a selector or its JSON; absent is everyone
 * @returns {ParticipantRef[]} de-duplicated, standing order then added order
 */
export function effectiveAudience({ standing = [], presence = {}, selector } = {}) {
  const away = new Set((presence.away || []).map((ref) => toRef(ref).toString()));
  const seen = new Set();
  const people = [];
  const take = (ref) => {
    const key = ref.toString();
    if (seen.has(key)) return;
    seen.add(key);
    people.push(ref);
  };
  for (const ref of standing.map(toRef)) if (!away.has(ref.toString())) take(ref);
  for (const ref of (presence.added || []).map(toRef)) take(ref);
  return AudienceSelector.from(selector).apply(people);
}
