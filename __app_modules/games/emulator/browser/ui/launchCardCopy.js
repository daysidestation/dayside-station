/**
 * The words of the start card: whose game this is, and what each way into it keeps or leaves behind.
 *
 * Read from three metres by a child, so: no jargon, no seconds, and a time only when it is known.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const capital = (text) => text[0].toUpperCase() + text.slice(1);

/**
 * "today, 4:40 PM", "Sunday, 4:40 PM", "January 3", in this browser's own time.
 * @param {string|null} iso
 * @param {{ now?: Date, clock?: 'always'|'recent' }} [options]  `recent`: the hour only for today and yesterday
 * @returns {string|null} null when the time is unknown
 */
export function spokenTime(iso, { now = new Date(), clock = 'always' } = {}) {
  const at = new Date(iso ?? NaN);
  if (Number.isNaN(at.getTime())) return null;
  const say = (options) => new Intl.DateTimeFormat('en-US', options).format(at);
  const daysAgo = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  let day;
  if (daysAgo === 0) day = 'today';
  else if (daysAgo === 1) day = 'yesterday';
  else if (daysAgo > 1 && daysAgo < 7) day = say({ weekday: 'long' });
  else day = say({ month: 'long', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  if (clock === 'recent' && !['today', 'yesterday'].includes(day)) return day;
  // Some browsers put a narrow no-break space before AM and PM.
  return `${day}, ${say({ hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ')}`;
}

function lastPlayed({ lastPlayedAt, lastDeviceName, now }) {
  const when = spokenTime(lastPlayedAt, { now, clock: 'recent' });
  if (!when) return null;
  return `Last played ${when}${lastDeviceName ? `${when.includes(', ') ? ',' : ''} on ${lastDeviceName}` : ''}.`;
}

const minuteOf = (iso) => Math.floor(new Date(iso ?? NaN).getTime() / 60000);

/** `momentAt`: when the exact moment beside the save was kept. It holds that save, so it is never the older one. */
function saveDetail({ at, leavesPlay }, momentAt, now) {
  const when = spokenTime(at, { now });
  // Dated after the moment that holds it: two clocks wrote these times, so neither says when it was.
  const isKnown = when && !(minuteOf(at) > minuteOf(momentAt));
  return `${isKnown ? `Saved in the game ${when}.` : 'From the last save made in the game.'}${leavesPlay === false ? '' : ' Anything after that save is left behind.'}`;
}

function choiceCopy({ id, at, leavesPlay }, { only, momentAt, now }) {
  if (id === 'continue') return { id, label: 'Continue the saved game', detail: saveDetail({ at, leavesPlay }, momentAt, now) };
  const when = spokenTime(at, { now });
  if (only) return { id, label: 'Continue where you stopped', detail: `${when ? `${capital(when)}. ` : ''}Nothing is lost.` };
  return { id, label: 'Back to the exact moment', detail: `${when ? `${capital(when)}, just` : 'Just'} as it was left. Nothing is lost.` };
}

/**
 * @param {object} input
 * @param {string} input.title             the game's
 * @param {string|null} input.playerName   whose saved game it is
 * @param {string|null} input.startedByName  who sent the game here, when that is known
 * @param {boolean} input.isSamePerson     the player started it, or nobody else is known to have
 * @param {string|null} input.lastPlayedAt
 * @param {string|null} input.lastDeviceName
 * @param {Array<{ id: 'continue'|'where-stopped', at: string|null, leavesPlay?: boolean }>} input.choices  `resumeChoices`
 * @param {{ actorName: string|null, at: string|null }|null} input.restorePoint  the way back to before somebody else played,
 *   with the time of what it opens
 * @param {boolean} input.savesHere        false = nothing played here is kept
 * @param {Date} [input.now]
 * @returns {{ heading: string, lines: string[], choices: Array<{ id: string, label: string, detail: string|null }> }|null}
 *   the main choice first; null when there is nothing to ask and nothing to say
 */
export function launchCardCopy({ title, playerName = null, startedByName = null, isSamePerson = true, lastPlayedAt = null,
  lastDeviceName = null, choices = [], restorePoint = null, savesHere = true, now = new Date() }) {
  if (!savesHere) {
    return { heading: title, lines: ['This game cannot save here, so your progress ends when you close it.'],
      choices: [{ id: 'play', label: 'Play', detail: null }] };
  }
  const owner = playerName ? `${playerName}'s game` : null;
  const startedBy = !isSamePerson && startedByName && owner ? `Started by ${startedByName}. What you play is saved in ${owner}.` : null;
  if (!choices.length || (choices.length === 1 && !startedBy && !restorePoint)) return null;
  const momentAt = choices.find(({ id }) => id === 'where-stopped')?.at ?? null;
  const ways = choices.map((choice) => choiceCopy(choice, { only: choices.length === 1, momentAt, now }));
  if (restorePoint) {
    const when = spokenTime(restorePoint.at, { now });
    ways.push({ id: 'before',
      label: `Back to the save ${when ? `from ${when}, ` : ''}before ${restorePoint.actorName ?? 'someone else'} started this game`,
      detail: 'What was played after that is left out.' });
  }
  return { heading: owner ?? title, lines: [startedBy, lastPlayed({ lastPlayedAt, lastDeviceName, now })].filter(Boolean), choices: ways };
}
