/**
 * Named agenda policy constants the server and the planner both use. Each
 * carries the reason for its value; no other portable module writes these
 * numbers inline. The server's own policy (`server/domain/agendaPolicy.mjs`)
 * re-exports what it shares from here, so each value has one owner.
 */

/**
 * The count of held meetings a chosen value is checked against when a rule
 * names none (`recent`): a month of weekly meetings, enough to flag a repeat
 * without flagging the whole year.
 */
export const DEFAULT_RECENT = 4;

/**
 * How far back the current meeting is looked for: a weekly meeting moved
 * within its week is at most thirteen days before a date.
 */
export const SEARCH_BACK_DAYS = 13;

/** How many meeting dates ahead the next unskipped meeting is looked for: more than a year of weekly meetings. */
export const SEARCH_AHEAD_MEETINGS = 60;

/** The most days a change of meeting day moves the next meeting: within one week, never into the next. */
export const MEETING_DAY_MAX_SHIFT = 6;

/** Weekly meetings: the meeting before and after a date both lie within two weeks of it. */
export const MEETING_LOOKAROUND_DAYS = 14;

/** The meeting dates read around a date, from two weeks before it: the ones before, the date's own and the ones after. */
export const MEETING_LOOKAROUND_COUNT = 5;
