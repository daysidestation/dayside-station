/**
 * Who may change what in a gathering. The one place that decides it.
 *
 * Everybody at home may change everything, and so may a screen at home that nobody is signed in on. Nobody elsewhere
 * may change anything.
 *
 * @param {{from: string}|null} attendee  who asks, or null for a screen without a person
 * @param {{what: string, kind?: string, part?: string}} _change  what they ask for
 */
export function mayChange(attendee, _change) {
  return !attendee || attendee.from === 'home';
}
