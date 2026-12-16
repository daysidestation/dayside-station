/**
 * Named agenda policy constants. Each carries the reason for its value; no
 * other module writes these numbers inline (abstraction.guard's literal scan).
 * What the planner shares lives in `portable/agendaPolicy.mjs` and is
 * re-exported here, so each value has one owner.
 */

export { DEFAULT_RECENT, MEETING_DAY_MAX_SHIFT, MEETING_LOOKAROUND_COUNT, MEETING_LOOKAROUND_DAYS, SEARCH_AHEAD_MEETINGS, SEARCH_BACK_DAYS } from '../../portable/agendaPolicy.mjs';

/** How long a housekeeping step's archive is kept before it is expired: a month to notice a wrong deletion. */
export const ARCHIVE_RETENTION_DAYS = 30;

/**
 * A meeting date this many days old is past any close (a date closes the day after it is held,
 * and a held-on-another-day move is within the week), so a legacy launch ledger of an old date
 * still open is abandoned, not waited on.
 */
export const OPEN_REFERENCE_DAYS = 14;

/**
 * The least time between two keep passes a screen may ask for, per series. A
 * pass that writes no list a screen can show (a source down, a broken program)
 * would otherwise run again on every menu read, and screens retry within
 * seconds; a minute keeps a stuck series to one pass a minute.
 */
export const KEEP_REQUEST_INTERVAL_MS = 60 * 1000;

/**
 * How long past its closing time a date's close waits while one of its launches
 * is still being started (S8). A game that runs past the rollover finishes well
 * inside three hours; a begin that was abandoned mid-way must not keep the date
 * open into the next day, so after this the date closes anyway.
 */
export const HOLD_DEFER_MAX_MS = 3 * 60 * 60 * 1000;

/**
 * A close that runs more than an hour after the date's closing time is marked
 * `heldLate` (M3). The job wakes at the closing time and checks every quarter
 * hour besides (JOB_TICK_MS), so an hour late means the server was not running: what it
 * froze is what the meeting would show then, not what it showed.
 */
export const HOLD_LATE_AFTER_MS = 60 * 60 * 1000;

/**
 * How long a launched date may wait for what it showed before the wait is
 * logged as a warning (once per date). A wait holds back every later date, and
 * the keep pass that ends it runs at the same rollover, so an hour of waiting
 * means that pass is failing, not slow.
 */
export const CLOSE_WAITING_WARN_AFTER_MS = 60 * 60 * 1000;

/**
 * How long an op id stays in the journal (O9). A retried command arrives
 * within minutes, and an undo is refused once its date has closed, which is a
 * week for a weekly series; a month covers both with room for a missed week.
 */
export const OP_ID_RETENTION_DAYS = 30;

/* ---------- the background job ---------- */

/** How often the job runs between the closing times it wakes for: a quarter hour, which HOLD_LATE_AFTER_MS counts on. */
export const JOB_TICK_MS = 15 * 60 * 1000;

/** How long after a closing time the job wakes, so the clock has surely passed it. */
export const CLOSE_WAKE_MARGIN_MS = 1000;

/** How far ahead the next closing time of a recurring date is looked for: two weeks hold the next weekly meeting. */
export const CLOSE_LOOKAHEAD_DAYS = 14;

/** How many times a launch marks its date when the save lost a race: the first try and one read-again. */
export const LAUNCH_MARK_ATTEMPTS = 2;

/* ---------- the lists and the planner ---------- */

/** The planner shows this many held meetings before the current one, for context. */
export const HELD_COLUMNS_BEFORE = 2;

/** The planner shows this many open meetings after the current one: about six weeks to plan ahead. */
export const OPEN_COLUMNS_AFTER = 6;

/** The most meeting dates one read resolves: ten years of weekly meetings, a bound on a runaway range. */
export const MAX_RESOLVED_DATES = 520;

/** How many meeting dates ahead the following unskipped meeting is looked for: more than a year of weekly meetings. */
export const NEXT_DATES_LOOKAHEAD = 60;

/** How long a content source's sequence is reused: one outage is asked about, and reported, once a minute. */
export const SEQUENCE_TTL_MS = 60 * 1000;

/** How many days after its rollover a passed date waits for a failing content source before it closes without it: a week. */
export const SOURCE_WAIT_DAYS = 7;

/** How far ahead a change of meeting day is checked for meetings it would move: more than a year. */
export const MEETING_DAY_SEARCH_DAYS = 400;

/* ---------- playability checks ---------- */

/** How long a settled answer (playable or not) is kept, per household: ten minutes. */
export const PLAYABLE_ANSWER_KEPT_MS = 10 * 60 * 1000;

/** How long an unanswered check is kept as unknown: a dead source costs one deadline a minute, not one per read. */
export const PLAYABLE_UNKNOWN_KEPT_MS = 60 * 1000;

/** How long a read waits for its playability checks before it answers without them. */
export const PLAYABLE_READ_DEADLINE_MS = 1500;

/** The most playability checks that run at once, so a planner read does not flood the content sources. */
export const PLAYABLE_CHECKS_AT_ONCE = 6;

/* ---------- series, items and requests ---------- */

/** The longest series title, in characters: a title fits a menu heading. */
export const SERIES_TITLE_MAX = 120;

/**
 * The length a new series id keeps of its title's slug. A series id names the
 * series everywhere it is stored and is a content id, so it may run longer than an item's.
 * Not ITEM_SLUG_LENGTH: the two ids are minted for different keys, and each
 * keeps the length it has always had.
 */
export const SERIES_SLUG_LENGTH = 60;

/**
 * The length a minted item slug keeps of its title's first words: long enough
 * to read, short enough for a key in a stored series. Not SERIES_SLUG_LENGTH.
 */
export const ITEM_SLUG_LENGTH = 48;

/** The most bytes the planner's own words for an op (`said`) may take in the journal (the API's requestPolicy holds the same). */
export const SAID_BYTES_MAX = 4096;
