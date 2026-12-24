/** What the hardware check page says, worked out from the checklist Station sends. */

/** "just now", "5 minutes ago", "3 days ago". */
export function ago(iso, now) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  const [count, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

/** The next check still waiting after `afterId`, coming back round to the start. Null when none is. */
export function nextWaiting(checks, afterId) {
  const from = checks.findIndex(check => check.id === afterId) + 1;
  return [...checks.slice(from), ...checks.slice(0, from)].find(check => check.state === 'waiting') ?? null;
}

export function tally(checks) {
  const of = state => checks.filter(check => check.state === state).length;
  const waiting = of('waiting');
  return { waiting, passed: of('passed'), failed: of('failed'), skipped: of('skipped'), done: checks.length - waiting };
}

/** Rooms in the order the household lists them. */
export function byPlace(checks) {
  const rooms = new Map();
  for (const check of checks) rooms.set(check.place, [...(rooms.get(check.place) ?? []), check]);
  return [...rooms];
}

/** The same rooms, beginning with the one the person is standing in. */
export const startingWith = (rooms, place) => [...rooms].sort((a, b) => (b[0] === place) - (a[0] === place));

export const failedFirst = (a, b) => (b.state === 'failed') - (a.state === 'failed');

/** A device heard this recently is awake: its proof is what is missing. */
const AWAKE_MS = 30_000;

export const isAwake = (check, now) => Boolean(check.heardAt) && now - Date.parse(check.heardAt) < AWAKE_MS;

export function waitingLine(check, now) {
  if (!check.automatic) return check.ask ?? 'Did it work?';
  return isAwake(check, now) ? 'It is awake. Now try it.' : 'Listening for it';
}

export const RESULTS = Object.freeze({ passed: 'Working', failed: 'Not working', skipped: 'Skipped' });

export const resultLine = check => (check.state === 'passed' && check.by === 'signal'
  ? 'Working. Station got its signal.' : RESULTS[check.state]);
