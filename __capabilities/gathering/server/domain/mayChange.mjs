/**
 * Who may change what in a gathering. The one place that decides it.
 *
 * Everybody at home may change everything, and so may a screen at home with nobody on it. Nobody elsewhere may change
 * anything.
 *
 * @param {{from: string, id?: string, person?: string|null}} attendee  who asks. `from` is how this request came in, never
 *   what was saved about a person: one person can have a page at home and another outside. No `id` is a screen without a person.
 * @param {{what: string, kind?: string, part?: string}} _change  what they ask for
 */
export function mayChange(attendee, _change) {
  return attendee.from === 'home';
}
