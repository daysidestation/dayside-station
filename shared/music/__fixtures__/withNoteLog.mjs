// Legacy-recovery specs predate the per-note log: their takes carry spans only, and two takes with the same red bars now
// read as the same spot. These wrap `applyCoachEvent` so each take carries a (empty) note log, which names no spot: the
// recovery they exercise runs as before. The same-spot trigger has its own spec (learnCoach.sameSpot.test.mjs).
export const withNoteLog = (apply) => (state, event, options) => (event?.result && !Array.isArray(event.result.notes)
  ? apply(state, { ...event, result: { ...event.result, notes: [] } }, options) : apply(state, event, options));
