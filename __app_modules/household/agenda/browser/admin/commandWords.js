// commandWords.js — one planner change in the household's words, for the
// Undo toast and the "Changes this week" list. Never names a command type.

/** "18:30" -> "6:30 PM", in the browser's own clock style. */
export function startTimeText(value) {
  const match = /^(\d\d):(\d\d)$/.exec(value || '');
  if (!match) {
    return '';
  }
  const at = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  // Some locales put a narrow no-break space before AM/PM; read as a plain space.
  return at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
}

function capitalized(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A date's own change: something on that date only, hidden on it, its own
 * start time or title; or a bonus meeting added, cancelled or brought back.
 * `title` names the item (else the row's title); `value` is the start time or
 * the date's own title.
 */
function describeDateOwn(change, { row, when, onWhen }) {
  const title = change.title || row;
  const day = when === 'Tonight' ? 'tonight' : when;
  switch (change.type) {
    case 'addItem':
      return `Added ${title} to ${day} only`;
    case 'removeItem':
      return `Took ${title} off ${day}`;
    case 'hide':
      return change.hidden === false ? `${title} shown again ${onWhen}` : `${title} hidden ${onWhen}`;
    case 'setDisplayStart':
      return change.value ? `${capitalized(when)} starts at ${startTimeText(change.value)}` : `${capitalized(when)} starts at the usual time`;
    case 'setTitle':
      return change.value ? `${capitalized(when)} is called ${change.value}` : `${capitalized(when)} has no title of its own`;
    case 'addBonus':
      return `Added a meeting ${onWhen}`;
    case 'skip':
      return `Cancelled the meeting ${onWhen}`;
    case 'unskip':
      return `Brought back the meeting ${onWhen}`;
    case 'place':
      return `Moved ${title} ${onWhen}`;
    default:
      return null;
  }
}

/**
 * describeChange({ type, row, second, date, on, skipped, person, away, title, hidden, value }, words)
 * words: { rowTitle, dateLabel, seriesTitle, personName }
 * rowTitle(rowId) -> the row's title; dateLabel(date) -> "Tonight" or "Sun, Jan 11";
 * personName({kind, id}) -> the directory's name, or null.
 */
export function describeChange(change, { rowTitle, dateLabel, seriesTitle, personName }) {
  const row = change.row ? rowTitle(change.row) : 'An item';
  const name = (change.person && personName?.(change.person)) || null;
  const when = change.date ? dateLabel(change.date) : '';
  const onWhen = when === 'Tonight' ? 'tonight' : `on ${when}`;
  const own = describeDateOwn(change, { row, when, onWhen });
  if (own) {
    return own;
  }
  switch (change.type) {
    case 'set-cell':
    case 'clear-cell':
      return `Changed ${row} ${onWhen}`;
    case 'set-cell-on':
      if (change.on === undefined) {
        return `Switched ${row} ${onWhen}`;
      }
      return change.on === false ? `${row} off ${onWhen}` : `${row} on ${onWhen}`;
    case 'set-row-on':
      return change.on === false ? `${row} off from ${when} on` : `${row} back on from ${when}`;
    case 'add-row':
      return `Added ${row}`;
    case 'add-person':
      return `Added ${name || 'a guest'} ${onWhen}`;
    case 'remove-person':
      return `Took ${name || 'a guest'} off ${onWhen}`;
    case 'set-away':
      if (change.away === undefined) {
        return `Changed who's here ${onWhen}`;
      }
      return `${name || 'Someone'} ${change.away ? 'away' : 'back'} ${onWhen}`;
    case 'delete-row':
      return `Removed ${row} from ${when} on`;
    case 'update-row':
      return `Changed how ${row} is set up`;
    case 'move-row':
      return `Moved ${row}`;
    case 'swap-cells':
      return `Swapped ${row} and ${rowTitle(change.second)} ${onWhen}`;
    case 'skip-occurrence':
      return change.skipped === false ? `${seriesTitle} back ${onWhen}` : `No ${seriesTitle} ${onWhen}`;
    case 'move-occurrence':
      return `${when} held on another day`;
    case 'restore':
      return 'Undid a change';
    case 'meeting-day':
      return change.day ? `Meeting day changed to ${change.day.charAt(0).toUpperCase()}${change.day.slice(1)}` : 'Meeting day changed';
    default:
      return 'Changed the list';
  }
}

const REFUSALS = {
  held_occurrence: 'That date has already been held.',
  not_a_meeting_date: 'The meeting day changed, so that date is no longer a meeting.',
  undo_conflict: 'A later change has to be undone first.',
  unknown_row: 'That item is no longer here.',
  not_found: 'That is no longer here.',
  resource_moved: 'This has moved.',
  revision_conflict: 'Someone changed this first.',
  idempotency_conflict: 'Someone changed this first.',
  stale_op: 'Someone changed this first.',
  person_archived: 'That guest is archived.',
  person_unknown: 'That guest is no longer in the people list.',
  planned_in_program: 'That can only be changed for every week.',
  not_a_meeting: 'There is no meeting on that date.',
  occurrence_closed: 'That date has already been held.',
  already_undone: 'That was already undone.',
  materializer_legacy: "That change couldn't be saved.",
  held_reads_legacy: "A meeting can't be added yet.",
  bonus_into_past: 'A meeting cannot be added in the past.',
  date_taken: 'There is already a meeting then.',
  planner_series: 'The planner changed. Reload the page and make it again.',
  planner_program: 'That was changed while the planner planned the series. Change it back by hand.',
  not_on_series: "That change can't be saved here yet, so it was not made.",
  projection_invalid: "That change couldn't be shown, so it was not saved.",
  meeting_tonight: 'The meeting is tonight. Change it once it is over.',
  meeting_day_not_yet: 'That would put a meeting back on the old day before the new day starts.',
};

/**
 * Why a change was refused, in the household's words, from the refusal's
 * code. The server's message is never shown.
 */
export function describeRefusal(code) {
  return REFUSALS[code] || "That change couldn't be saved.";
}
