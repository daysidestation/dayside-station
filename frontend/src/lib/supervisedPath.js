/**
 * The path parental supervision decides about. A page is an activity of its own, but every page of the
 * Library is one: its player outlives them, and a new decision takes the app off the page while it is asked.
 */
export function supervisedPath(pathname) {
  return /^\/library(?:\/|$)/i.test(pathname) ? '/library' : pathname;
}
