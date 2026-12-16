/**
 * The household people directory's admin API routes (household-identity's
 * `server/api/people.mjs`, mounted at `/api/v1/admin/people`), for every client
 * that reads the directory or edits its guests.
 */
export const PEOPLE_API = '/api/v1/admin/people';

const encode = (value) => encodeURIComponent(value);

export const peopleRoutes = Object.freeze({
  /** The directory; archived people too when `includeArchived`. */
  directory: ({ includeArchived = false } = {}) => (includeArchived ? `${PEOPLE_API}?includeArchived=true` : PEOPLE_API),
  guests: () => `${PEOPLE_API}/guests`,
  guest: (id) => `${PEOPLE_API}/guests/${encode(id)}`,
  guestArchive: (id) => `${PEOPLE_API}/guests/${encode(id)}/archive`,
});
