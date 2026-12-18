/**
 * The Learn coach's MOOD JUDGE, its pure half (design 2026-12-18, ruling 7 of the stuck-spots spec).
 *
 * A judge outside this module reads the learner's state as one of MOOD_LABELS from a small structured summary of the
 * current sitting (`moodSummary`: counts, rates and trends binned per ladder step, never notes or pitches). This module
 * holds what the reducer, the server and the calibration share: the household config (`sheetmusic.moodJudge`), the
 * summary, the throttle, how a judgement is kept in the coach state, and when the coach acts on it (`moodWantsWin`).
 *
 * The coach only ever acts conservatively: a fresh `frustrated` or `disengaged` judgement lets the next missed take end
 * the unit on a win (the existing exit). Nothing earned moves, and a pass is never interrupted.
 */

export const MOOD_LABELS = Object.freeze(['trying', 'flowing', 'frustrated', 'disengaged']);
/** The labels the coach acts on. `trying` and `flowing` change nothing. */
export const MOOD_ACTS_ON = Object.freeze(['frustrated', 'disengaged']);
/** Off unless the household turns it on. A judgement is asked at `minTakes` takes into a sitting, then after `everyTakes` more takes or `everyMinutes`. */
/** `act: false` is log-only: the judge runs and logs, the coach never acts on it. */
export const MOOD_DEFAULTS = Object.freeze({ enabled: false, act: false, everyTakes: 3, everyMinutes: 3, minTakes: 4, minConfidence: 0.6 });
/** A judgement older than this no longer moves the coach. */
export const MOOD_FRESH_MINUTES = 10;
/** A wait at one note this long counts as a long wait. */
export const LONG_WAIT_MS = 4000;
/** The step/drill bins the summary keeps (the most recent). */
const MAX_BINS = 6;

const positiveInt = (value, fallback, max) => (Number.isInteger(value) && value >= 1 && value <= max ? value : fallback);

/** `sheetmusic.moodJudge` with every invalid field at its default. */
export function normalizeMoodConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const confidence = Number(source.minConfidence);
  return {
    enabled: source.enabled === true,
    act: source.act === true,
    everyTakes: positiveInt(source.everyTakes, MOOD_DEFAULTS.everyTakes, 100),
    everyMinutes: Number.isFinite(source.everyMinutes) && source.everyMinutes > 0 && source.everyMinutes <= 120 ? source.everyMinutes : MOOD_DEFAULTS.everyMinutes,
    minTakes: positiveInt(source.minTakes, MOOD_DEFAULTS.minTakes, 100),
    minConfidence: typeof source.minConfidence === 'number' && confidence > 0 && confidence <= 1 ? confidence : MOOD_DEFAULTS.minConfidence,
  };
}

const round2 = (value) => Math.round(value * 100) / 100;
const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const maybe = (fn, value) => (value == null ? null : fn(value));
const finite = (values) => values.filter((value) => Number.isFinite(value));
/** Drop null and undefined fields, so missing data is absent rather than invented. */
const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));
const minutesBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 60000;

/** `P` pass, `M` miss, `A` assisted (a revealed note: neither). */
export function outcomeOf(entry) {
  if (entry?.assisted) return 'A';
  return entry?.passedCredits?.includes(entry?.task?.key) ? 'P' : 'M';
}

const HANDS = { rhlh: 'both hands', lhrh: 'both hands', rh: 'right hand', lh: 'left hand' };
/** A step in words: its bars, hands and mode. */
export function stepWords(task) {
  const start = task?.range?.start;
  const end = task?.range?.end;
  const bars = start === end ? `bar ${start}` : `bars ${start}-${end}`;
  const hands = HANDS[(task?.parts ?? []).join('')] ?? (task?.parts ?? []).join('+');
  const mode = task?.mode === 'free' ? 'free' : `${task?.mode ?? 'free'} ${task?.tempoPercent ?? ''}%`.trim();
  return `${bars}, ${hands}, ${mode}`;
}

const notesOf = ({ entry, attempt }) => (Array.isArray(attempt?.notes) ? attempt.notes : Array.isArray(entry?.result?.notes) ? entry.result.notes : null);
const redOf = (rows) => new Set((rows ?? []).filter((row) => (Array.isArray(row?.wrong) && row.wrong.length > 0) || row?.revealed === true).map((row) => String(row.eventId)));
const cleanlinessOf = (entry) => entry?.result?.criteria?.cleanliness;

function binOf(items) {
  const first = items[0].entry.task;
  const outcomes = items.map(({ entry }) => outcomeOf(entry)).join('');
  let sameRed = 0;
  let previous = null;
  for (const item of items) {
    if (item.entry.assisted) continue;
    const red = redOf(notesOf(item));
    if (previous && red.size && [...red].some((id) => previous.has(id))) sameRed += 1;
    if (red.size || notesOf(item)) previous = red;
  }
  const rows = items.map(notesOf).filter(Boolean);
  // Waits are read only from a full note log (the attempt record); the coach's own evidence keeps only the bad rows.
  const fullRows = items.map(({ attempt }) => (Array.isArray(attempt?.notes) ? attempt.notes : null)).filter(Boolean).flat();
  const waits = finite(fullRows.map((row) => row?.waitMs));
  const touches = items.map(({ attempt }) => attempt?.touch).filter((touch) => touch && touch.presses > 0);
  const chords = fullRows.filter((row) => Array.isArray(row?.expected) && row.expected.length);
  const played = items.filter(({ entry }) => !entry.assisted);
  return compact({
    step: stepWords(first),
    skill: first.skill ?? null,
    drillDepth: first.depth ?? 0,
    drillReason: first.depth ? first.reason ?? null : null,
    takes: items.length,
    outcomes,
    passRate: round2(outcomes.split('').filter((o) => o === 'P').length / items.length),
    medianCleanliness: maybe(round2, median(finite(played.map(({ entry }) => cleanlinessOf(entry))))),
    medianCompleteness: maybe(round2, median(finite(played.map(({ entry }) => entry?.result?.criteria?.completeness)))),
    medianPlacement: maybe(round2, median(finite(played.map(({ entry }) => entry?.result?.criteria?.placement)))),
    medianWrongNotes: median(finite(played.map(({ entry }) => entry?.result?.diagnostics?.wrong_notes))),
    sameRedNotesAgain: rows.length ? sameRed : null,
    reveals: rows.length ? rows.flat().filter((row) => row?.revealed === true).length : null,
    stalls: rows.length ? rows.flat().filter((row) => row?.stalled === true).length : null,
    medianWaitMs: waits.length ? Math.round(median(waits)) : null,
    longWaits: waits.length ? waits.filter((wait) => wait >= LONG_WAIT_MS).length : null,
    scoreChordShare: chords.length ? round2(chords.filter((row) => row.expected.length > 1).length / chords.length) : null,
    touch: touches.length ? compact({
      medianGapMs: median(finite(touches.map((touch) => touch.medianGapMs))),
      simultaneousShare: touches.some((touch) => Number.isFinite(touch.simultaneousShare)) ? round2(mean(finite(touches.map((touch) => touch.simultaneousShare)))) : null,
      velocityStart: touches[0].velocityStart ?? null,
      velocityEnd: touches.at(-1).velocityEnd ?? null,
    }) : null,
  });
}

/**
 * The judge's state: the current sitting, summarised. `takes` are `{ entry, attempt }` in time order: the coach's evidence
 * entry (task, outcome, criteria, its bad note rows) and, when it can be read, the take's attempt record (the full per-note
 * log and the touch summary). Null with no takes.
 */
export function moodSummary({ takes, now }) {
  const items = (Array.isArray(takes) ? takes : []).filter((item) => item?.entry?.task);
  if (!items.length) return null;
  const outcomes = items.map(({ entry }) => outcomeOf(entry)).join('');
  const lastPass = outcomes.lastIndexOf('P');
  const half = Math.ceil(items.length / 2);
  const halves = [items.slice(0, half), items.slice(half)];
  const cleanOf = (list) => mean(finite(list.filter(({ entry }) => !entry.assisted).map(({ entry }) => cleanlinessOf(entry))));
  const passOf = (list) => (list.length ? list.filter(({ entry }) => outcomeOf(entry) === 'P').length / list.length : null);
  const pace = items.slice(1).map(({ entry }, i) => minutesBetween(items[i].entry.at, entry.at) * 60).filter((s) => Number.isFinite(s) && s >= 0);
  const bins = [];
  for (const item of items) {
    const bin = bins.at(-1);
    if (bin && bin[0].entry.task.key === item.entry.task.key) bin.push(item);
    else bins.push([item]);
  }
  // Takes of the same step, separated only by other steps, are one bin: the ladder's own unit.
  const byKey = new Map();
  for (const item of items) {
    const key = item.entry.task.key;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(item);
  }
  const current = bins.at(-1);
  const last = current[0].entry.task;
  const minutes = minutesBetween(items[0].entry.at, now);
  return {
    sitting: compact({
      minutes: Number.isFinite(minutes) ? Math.round(Math.max(0, minutes) * 10) / 10 : null,
      takes: items.length,
      outcomes,
      takesSinceLastPass: items.length - 1 - lastPass,
      passRate: compact({ firstHalf: maybe(round2, passOf(halves[0])), secondHalf: maybe(round2, passOf(halves[1])) }),
      cleanliness: compact({ firstHalf: maybe(round2, cleanOf(halves[0])), secondHalf: maybe(round2, cleanOf(halves[1])) }),
      blowups: items.filter(({ entry }) => !entry.assisted && cleanlinessOf(entry) < 0.3).length,
      medianSecondsBetweenTakes: pace.length ? Math.round(median(pace)) : null,
    }),
    now: compact({
      step: stepWords(last),
      skill: last.skill ?? null,
      drillDepth: last.depth ?? 0,
      drillReason: last.depth ? last.reason ?? null : null,
      takesHere: current.length,
      outcomesHere: current.map(({ entry }) => outcomeOf(entry)).join(''),
    }),
    steps: [...byKey.values()].slice(-MAX_BINS).map(binOf),
  };
}

/**
 * Whether a judgement is due after this take. `takes` are the current sitting's evidence entries (oldest first); `mood` is
 * the coach state's last judgement. The first is due at `minTakes`; another after `everyTakes` more takes or `everyMinutes`,
 * and never without a new take. A judgement from another sitting does not count.
 */
export function moodDue({ takes, mood, now, config }) {
  const list = Array.isArray(takes) ? takes : [];
  const cfg = normalizeMoodConfig(config);
  if (list.length < cfg.minTakes) return false;
  const index = mood?.basis ? list.findIndex((entry) => entry?.id === mood.basis) : -1;
  if (index < 0) return true;
  const since = list.length - 1 - index;
  if (since <= 0) return false;
  return since >= cfg.everyTakes || minutesBetween(mood.at, now) >= cfg.everyMinutes;
}

/**
 * Whether a judgement about `basis` still describes the sitting: the take is among the current sitting's takes (oldest
 * first) and neither it nor any later take ended the unit on a win. A judgement that lands after an exit is dropped.
 */
export function moodBasisLive(takes, basis) {
  const list = Array.isArray(takes) ? takes : [];
  const index = list.findIndex((entry) => entry?.id === basis);
  return index >= 0 && !list.slice(index).some((entry) => entry?.endedOnWin);
}

/** Whether a judgement should move the coach: an acting label at or above the household's confidence. */
export function moodActs({ label, confidence } = {}, minConfidence = MOOD_DEFAULTS.minConfidence) {
  return MOOD_ACTS_ON.includes(label) && Number.isFinite(confidence) && confidence >= minConfidence;
}

/** The coach state with this judgement as its `mood` (one revision on). Nothing else changes. */
export function applyMoodJudgement(state, { label, confidence, at, dayKey, basis, takes, acts }) {
  return { ...state, revision: (state?.revision ?? 0) + 1,
    mood: { label, confidence, at, dayKey, basis, takes, acts: acts === true } };
}

/** A fresh, acting judgement of this household day, not yet acted on: the next missed take ends the unit on a win. */
export function moodWantsWin(mood, { now, dayKey }) {
  if (!mood || mood.acts !== true || mood.acted || !MOOD_ACTS_ON.includes(mood.label) || !dayKey || mood.dayKey !== dayKey) return false;
  const age = minutesBetween(mood.at, now);
  return Number.isFinite(age) && age >= 0 && age <= MOOD_FRESH_MINUTES;
}
