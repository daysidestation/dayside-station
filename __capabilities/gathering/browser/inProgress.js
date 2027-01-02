/** What is open, when this person has a seat in it, other than to watch. */
function seatOf(gathering, person) {
  const open = gathering?.activities.find(({ id }) => id === gathering.activity?.id);
  const me = gathering?.attendees.find(row => row.person === person);
  if (!open || !me) return null;
  const seated = open.holders.filter(({ part }) => !open.parts.find(({ id }) => id === part).watches).map(({ attendeeId }) => attendeeId);
  return seated.includes(me.id) ? { state: gathering.activity.view.state, others: seated.filter(id => id !== me.id) } : null;
}

/** True when this person has a seat in what is open, and it is not over. It may still wait for somebody. */
export const holdsSeat = (gathering, person) => { const seat = seatOf(gathering, person); return Boolean(seat) && seat.state !== 'over'; };

/**
 * True when this person is in the middle of something with somebody: they have a seat in what is open, it has begun and is
 * not over, and somebody else with a seat in it is not away. Whoever only watches does not count.
 *
 * It goes by the `state` that every activity may give in its view: `waiting` before it begins, `over` afterwards.
 */
export function isInProgress(gathering, person) {
  const seat = seatOf(gathering, person);
  return Boolean(seat) && !['waiting', 'over'].includes(seat.state)
    && gathering.attendees.some(({ id, away }) => seat.others.includes(id) && !away);
}
