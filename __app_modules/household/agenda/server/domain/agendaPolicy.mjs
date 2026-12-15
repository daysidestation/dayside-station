/**
 * Named agenda policy constants. Each carries the reason for its value; no
 * other module writes these numbers inline.
 */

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
 * hour besides, so an hour late means the server was not running: what it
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
