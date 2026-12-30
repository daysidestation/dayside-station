// frontend/src/modules/Media/house/houseCopy.js
// Words for the house view: start progress (§9.15), "Started by" (§2.7),
// screen notes (§9.14 controls.notes), rename history, house-wide actions and
// routine runs (§2.6). Everything returned is meant for a person; raw ids,
// step names and codes stop here.
import { friendlyStepLabel, startStepLabel } from "../cast/castCopy.js";
import { isPlaceholderName } from "../identity/browserIdentity.js";

const STARTED_SHOWN_MS = 60_000;
const PLAYED_WINDOW_MS = 5 * 60_000;
const SPEAKER_TYPES = new Set(['speaker', 'speaker-lane']);

function ms(iso) {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? t : null;
}

const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/**
 * "7:02" today, "Fri 7:02" in the six days before, and "Sep 12, 7:02" for
 * anything older or ahead (with the year when it is not this one): a weekday
 * alone names a different day every week.
 */
export function clockTime(iso, now = Date.now()) {
  const t = ms(iso);
  if (t == null) return '';
  const date = new Date(t);
  const today = new Date(now);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const daysAgo = Math.round((dayStart(today) - dayStart(date)) / 86400000);
  if (daysAgo === 0) return time;
  if (daysAgo > 0 && daysAgo < 7) return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  const day = date.toLocaleDateString([], {
    month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${day}, ${time}`;
}

// What a device did not do, by the step its start stopped at. The machine's own reason ("timeout") stays in the log.
const DID_NOT = {
  power: { tv: "didn't turn on", phone: "couldn't be reached", other: "didn't wake up" },
  verify: { other: "didn't answer" },
};
const LATER_STEPS = new Set(['volume', 'prepare', 'prewarm', 'load', 'playback']);

function failureLine(name, { step = null, error = null, at = null }, kind, now) {
  const did = DID_NOT[step]?.[kind] ?? DID_NOT[step]?.other ?? (LATER_STEPS.has(step) ? "didn't start playing" : "didn't start");
  return { tone: 'failed', text: [`${name} ${did}`, clockTime(at, now)].filter(Boolean).join(', '), failure: { step, error, at } };
}

/**
 * A house row's start line (RQ-HOUSE-04): the start under way, or the last
 * failure, for everyone. Null when there is nothing worth saying.
 * @returns {{tone: 'progress'|'ok'|'failed', text: string, failure?: {step, error, at}}|null} `failure`: for the log
 */
export function startStatusLine(status, { name = 'It', kind = 'screen', now = Date.now() } = {}) {
  if (!status || typeof status !== 'object') return null;
  const { phase, step, detail, error, updatedAt, lastFailure, stale } = status;
  if (phase === 'failed') return failureLine(name, { step, error, at: updatedAt }, kind, now);
  if ((phase === 'starting' || phase === 'delivered') && stale) {
    const text = [`${name} stopped answering while it was starting`, clockTime(updatedAt, now)].filter(Boolean).join(', ');
    return { tone: 'failed', text, failure: { step, error: 'stopped-reporting', at: updatedAt } };
  }
  if (phase === 'starting' || phase === 'delivered') {
    if (step === 'playback' && detail && kind !== 'speaker') return { tone: 'progress', text: startStepLabel({ step, detail }, kind) };
    return { tone: 'progress', text: `Starting: ${friendlyStepLabel(step ?? 'load', kind)}` };
  }
  if (lastFailure) return failureLine(name, lastFailure, kind, now);
  const updated = ms(updatedAt);
  const fresh = updated != null && now - updated < STARTED_SHOWN_MS;
  if (phase === 'queued' && fresh) return { tone: 'ok', text: 'Added to its queue' };
  if (phase === 'started' && fresh) return { tone: 'ok', text: 'Started' };
  return null;
}

/** "Started by Kitchen button, 7:02" (RQ-HOUSE-07); null when unknown. */
export function startedByText(info, now = Date.now()) {
  const who = info?.startedBy;
  if (!who) return null;
  const name = typeof who.name === 'string' && who.name.trim()
    ? who.name.trim()
    : who.kind === 'routine' ? 'a routine' : who.kind === 'device' ? 'another device' : null;
  if (!name) return null;
  const when = clockTime(info.at, now);
  return when ? `Started by ${name}, ${when}` : `Started by ${name}`;
}

/** Screens with no display of their own record notes on their house row. */
export function canShowNotes(device) {
  return !SPEAKER_TYPES.has(device?.type);
}

/** controls.notes as row lines (grouped by the screen; ×N when repeated). */
export function rowNotes(controls, now = Date.now()) {
  const notes = Array.isArray(controls?.notes) ? controls.notes : [];
  return notes.map((note) => {
    const until = ms(note.putBack?.availableUntil);
    const count = Number.isInteger(note.count) && note.count > 1 ? ` ×${note.count}` : '';
    const when = clockTime(note.at, now);
    return {
      id: note.id,
      text: `${note.label}${count}${when ? ` · ${when}` : ''}`,
      putBack: until != null && until > now,
    };
  });
}

/** "(was Kitchen tablet)" for a recently renamed screen (RQ-HOUSE-06). */
export function wasNameLabel(screen) {
  const was = typeof screen?.wasName === 'string' ? screen.wasName.trim() : '';
  // A made-up "Browser 1a2b3c4d" was never a name anyone knew it by.
  if (!was || was === screen?.name || isPlaceholderName(was)) return null;
  return `(was ${was})`;
}

const QUIET_VERBS = {
  pause: { done: 'Paused', not: 'Not paused', none: 'Nothing is playing' },
  stop: { done: 'Stopped', not: 'Not stopped', none: 'Nothing is playing' },
  resume: { done: 'Resumed', not: 'Not resumed', none: 'Nothing to resume' },
};

/** Outcome copy for Pause all / Stop all / Resume all (RQ-STEER-13). */
export function quietSummary(verb, { done = [], missed = [] } = {}) {
  const words = QUIET_VERBS[verb];
  if (!done.length && !missed.length) return { primary: words.none, secondary: null };
  const primary = `${words.done} ${done.length} screen${done.length === 1 ? '' : 's'}`;
  const secondary = missed.length
    ? `${words.not}: ${missed.map(({ name, reason }) => `${name} (${reason})`).join(', ')}`
    : done.join(', ');
  return { primary, secondary: secondary || null };
}

/**
 * Each play belongs to one start. When several routines start the same screen
 * within moments, the history credits the play that followed to all of them;
 * only the last start before it began caused it. The earlier ones come back
 * with `played: null` and `replaced: true`.
 */
export function ownPlays(runs = []) {
  const owner = new Map();
  const keyOf = (run) => (run?.played?.startedAt ? `${run.deviceId}|${run.played.contentId}|${run.played.startedAt}` : null);
  for (const run of runs) {
    const key = keyOf(run);
    if (!key) continue;
    const held = owner.get(key);
    if (!held || (ms(run.at) ?? 0) > (ms(held.at) ?? 0)) owner.set(key, run);
  }
  return runs.map((run) => {
    const key = keyOf(run);
    return key && owner.get(key) !== run ? { ...run, played: null, replaced: true } : run;
  });
}

/** "Today", "Yesterday", "Wed Dec 23" (with the year when it is not this one). */
export function dayLabel(iso, now = Date.now()) {
  const t = ms(iso);
  if (t == null) return '';
  const date = new Date(t);
  const today = new Date(now);
  const daysAgo = Math.round((dayStart(today) - dayStart(date)) / 86400000);
  if (daysAgo === 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  return date.toLocaleDateString([], {
    weekday: 'short', month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  }).replace(',', '');
}

/** One routine start, in plain words (RQ-AUTO-05). */
export function routineRunLine(run, now = Date.now()) {
  const what = run?.played?.title ?? run?.what?.value ?? run?.what?.contentId ?? null;
  let outcome = 'Started';
  let tone = 'ok';
  let kind = 'played';
  if (run?.outcome === 'failed') { outcome = 'Failed'; tone = 'failed'; kind = 'failed'; }
  else if (run?.outcome === 'deduplicated') { outcome = 'Repeat ignored'; tone = 'muted'; kind = 'ignored'; }
  else if (run?.replaced) { outcome = 'Replaced by the next start'; tone = 'muted'; kind = 'ignored'; }
  else if (run?.played) outcome = 'Played';
  else if ((now - (ms(run?.at) ?? now)) > PLAYED_WINDOW_MS) { outcome = 'Started, not seen playing'; tone = 'warn'; kind = 'unseen'; }
  const t = ms(run?.at);
  return {
    when: clockTime(run?.at, now),
    day: dayLabel(run?.at, now),
    time: t == null ? '' : new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    routine: run?.routine?.name ?? 'A routine',
    screen: run?.screenName ?? run?.deviceId ?? 'an unknown screen',
    what,
    outcome,
    tone,
    kind,
    reason: run?.outcome === 'failed' ? (run.reason ?? 'Something went wrong') : null,
  };
}

/**
 * The loaded starts by routine, the busiest first: how many, on which screen,
 * and one mark per start (oldest first) for how it went.
 */
export function routineSummary(runs = [], now = Date.now()) {
  const byId = new Map();
  for (const run of runs) {
    const id = run?.routine?.id ?? run?.routine?.name ?? 'unknown';
    if (!byId.has(id)) byId.set(id, { id, name: run?.routine?.name ?? 'A routine', screens: new Set(), marks: [], failed: 0, unseen: 0 });
    const entry = byId.get(id);
    const line = routineRunLine(run, now);
    entry.screens.add(line.screen);
    entry.marks.unshift(line.kind);
    if (line.kind === 'failed') entry.failed += 1;
    if (line.kind === 'unseen') entry.unseen += 1;
  }
  return [...byId.values()]
    .map((entry) => ({ ...entry, screens: [...entry.screens], starts: entry.marks.length }))
    .sort((a, b) => b.starts - a.starts);
}
