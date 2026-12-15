// Read-only projections of a timed attempt's recorded verdicts. Renderers
// paint from these; they never judge timing themselves.

const median = (values) => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const withDrift = (verdict, driftMs) => (Number.isFinite(driftMs) ? { ...verdict, driftMs } : verdict);

/**
 * timedVerdicts(snapshot) -> Map<eventIndex, Map<midi, NoteVerdict>>
 *
 * NoteVerdict = { state: 'hit'|'early'|'late'|'lapsed'|'miss', driftMs? }
 *             | { state: 'wrong', midi, driftMs? }   // keyed by the played midi
 *
 * Precedence for an expected note: a claim (hit/early/late) beats a final
 * miss, which beats lapsed. Notes still open inside their window have no
 * entry. A wrong pitch never overwrites an expected note's verdict at the
 * same midi.
 */
export function assessmentVerdicts(snapshot) {
  const verdicts = new Map();
  const events = snapshot?.expectation?.events || [];
  const hits = snapshot?.hits || {};
  const misses = new Set(snapshot?.misses || []);
  const lapsed = new Set(snapshot?.lapsed || []);
  const indexById = new Map();
  events.forEach((event, index) => {
    indexById.set(event.id, index);
    const byMidi = new Map();
    for (const note of event.notes) {
      const hit = hits[note.id];
      let verdict = null;
      if (hit) verdict = withDrift({ state: hit.offbeat || 'hit' }, hit.driftMs);
      else if (misses.has(note.id)) verdict = { state: 'miss' };
      else if (lapsed.has(note.id)) verdict = { state: 'lapsed' };
      if (verdict && !byMidi.has(note.midi)) byMidi.set(note.midi, verdict);
    }
    if (byMidi.size) verdicts.set(index, byMidi);
  });
  for (const wrong of snapshot?.wrong || []) {
    const index = indexById.get(wrong.eventId);
    if (index == null || !Number.isFinite(wrong.midi)) continue;
    const byMidi = verdicts.get(index) || new Map();
    if (!byMidi.has(wrong.midi)) byMidi.set(wrong.midi, withDrift({ state: 'wrong', midi: wrong.midi }, wrong.driftMs));
    verdicts.set(index, byMidi);
  }
  return verdicts;
}

/**
 * liveWrongVerdicts(verdicts, snapshot, { cursorIndex }) -> the same record,
 * with at most ONE wrong pitch left in it: the last one recorded, and only
 * while it is still the news.
 *
 * The record keeps every wrong pitch, which is right for the grade and the
 * tally and wrong for a staff a child reads while playing. Drawn whole, every
 * key pressed by mistake stayed beside its note for the rest of the run: a
 * child hunting for a note (or leaning on the keys) built a column of red
 * heads and ledger lines at one beat, and a second beside the next, until the
 * staff was a pile-up (2026-12-12, a match gate's scale). The staff is a
 * mirror of what was just played, not a log, so the last wrong goes when
 *   - a right note is played after it (its time is before a hit's), or
 *   - the cursor has moved past the beat it was charged to — the free run's
 *     cursor moving on, or a timed beat lapsing with no hit at all. This is
 *     also the only rule that can clear a wrong recorded without a time.
 * A newer mistake replaces it; the Wrong count keeps the history. Right-note
 * verdicts (hit, early, late, lapsed, miss) pass through untouched.
 */
export function liveWrongVerdicts(verdicts, snapshot, { cursorIndex = null } = {}) {
  if (!(verdicts instanceof Map)) return verdicts ?? null;
  // The record is appended as it happens, so the last entry is the latest.
  const latest = (snapshot?.wrong || []).filter((wrong) => Number.isFinite(wrong?.midi)).at(-1) ?? null;
  const indexById = new Map((snapshot?.expectation?.events || []).map((event, index) => [event.id, index]));
  const latestIndex = latest ? indexById.get(latest.eventId) : undefined;
  const wrongAt = Number(latest?.time);
  const lastHitAt = Math.max(-Infinity, ...Object.values(snapshot?.hits || {})
    .map((hit) => Number(hit?.time)).filter(Number.isFinite));
  const answered = Number.isFinite(wrongAt) && lastHitAt > wrongAt;
  const passed = Number.isFinite(cursorIndex) && latestIndex != null && latestIndex < cursorIndex;
  const keep = latest && latestIndex != null && !answered && !passed ? latest : null;
  const live = new Map();
  for (const [index, byMidi] of verdicts) {
    const kept = new Map();
    for (const [midi, verdict] of byMidi) {
      if (verdict?.state !== 'wrong' || (keep && index === latestIndex && verdict.midi === keep.midi)) kept.set(midi, verdict);
    }
    if (kept.size) live.set(index, kept);
  }
  return live;
}

// Compatibility name for callers that specifically describe a timed run.
export const timedVerdicts = assessmentVerdicts;

/** One truthful count projection for live UI, results, and telemetry. */
export function verdictSummary(snapshot) {
  const hits = Object.values(snapshot?.hits || {});
  const wrongPitches = (snapshot?.wrong || [])
    .map(({ midi }) => midi)
    .filter(Number.isFinite);
  return {
    right: hits.length,
    wrong: wrongPitches.length,
    missed: (snapshot?.misses || []).length,
    early: hits.filter(({ offbeat }) => offbeat === 'early').length,
    late: hits.filter(({ offbeat }) => offbeat === 'late').length,
    wrongPitches,
  };
}

/**
 * timedRunSummary(result, snapshot) ->
 *   { kind: 'passed'|'timing'|'notes', offbeat, late, early, medianDriftMs }
 *
 * 'timing': the run failed, every expected note was claimed with the right
 * pitch (on the beat or off it), cleanliness did not fail, and the failure is
 * about time (placement failed or some notes were off the beat).
 * 'notes': any other failure.
 */
/** A criterion score for a log line: three decimals, or null when absent. */
export function roundScore(value) {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

export function timedRunSummary(result, snapshot) {
  const notes = (snapshot?.expectation?.events || []).flatMap((event) => event.notes);
  const hits = snapshot?.hits || {};
  const claims = notes.map((note) => hits[note.id]).filter(Boolean);
  const early = claims.filter((hit) => hit.offbeat === 'early').length;
  const late = claims.filter((hit) => hit.offbeat === 'late').length;
  const offbeat = early + late;
  const medianDriftMs = median(claims.map((hit) => hit.driftMs).filter(Number.isFinite)) ?? null;
  const base = { offbeat, late, early, medianDriftMs };
  if (result?.verdict?.passed) return { kind: 'passed', ...base };
  const failed = result?.verdict?.failed_criteria || [];
  const allClaimed = notes.length > 0 && claims.length === notes.length;
  const timing = allClaimed && !failed.includes('cleanliness') && (failed.includes('placement') || offbeat > 0);
  return { kind: timing ? 'timing' : 'notes', ...base };
}
