/**
 * The request limits the agenda's HTTP API enforces, each with its reason.
 * The API may import neither the domain nor the use cases (audit:layers), so
 * its limits live here; the one it shares with the use cases (SAID_BYTES_MAX,
 * owned by `server/domain/agendaPolicy.mjs`) is held equal to it by
 * requestPolicy.test.mjs.
 */

/** The most commands one planner request may carry: a whole table's edits, with room to spare. */
export const COMMANDS_PER_REQUEST_MAX = 200;

/** The most columns one planner read may ask for: more than a year of weekly meetings. */
export const PLANNER_COLUMNS_MAX = 60;

/** How many journal entries one read of a date's history returns. */
export const JOURNAL_PAGE_ENTRIES = 100;

/** The most bytes the planner's own words for an op (`said`) may take: the use cases' SAID_BYTES_MAX. */
export const SAID_BYTES_MAX = 4096;
