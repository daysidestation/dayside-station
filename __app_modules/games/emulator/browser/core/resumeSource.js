const issue = (message, code) => Object.assign(new Error(message), { code });

/**
 * What a checkpoint record resumes from. A battery game resumes from its
 * in-game save: a snapshot carries its own older copy of that save, so loading
 * one over an existing in-game save would put the older save back. The
 * snapshot is used only when no in-game save exists yet.
 *
 * @returns {{ kind: 'fresh'|'state'|'battery', artifact: 'snapshot'|'battery'|null }}
 */
export function resumeSource(saveMode, record) {
  if (!record || record.kind === 'reset') return { kind: 'fresh', artifact: null };
  if (saveMode === 'battery' && record.battery) return { kind: 'battery', artifact: 'battery' };
  if (record.snapshot) return { kind: 'state', artifact: 'snapshot' };
  throw issue('The saved checkpoint has no usable resume data', 'ECHECKPOINTCORRUPT');
}

/** Whether the moment and the in-game save in a record came from one capture. */
export const isOneCapture = ({ kind, oneCapture }) => kind === 'save' || oneCapture === true;

/**
 * The resume points a launch may offer, the newest progress first. "Where they
 * stopped" (the snapshot) leads: it is offered beside the in-game save only when both came from one
 * capture, as played (`save`) or put back from one that was (`oneCapture`); a migrated or
 * imported pair may hold a snapshot older than the in-game save, and offers the save alone.
 * So the order needs no clock. One choice when both are the same bytes.
 *
 * `at` is when the progress of that choice was made, or null when nobody knows. For a moment that is when it was
 * captured, not when it arrived; the in-game save has its own time (`batteryAt`).
 *
 * `leavesPlay` on the in-game save: false when the record says that it was made in this very capture. The times cannot
 * decide that, because two devices may have written them.
 *
 * @returns {Array<{ id: 'continue'|'where-stopped', kind: 'battery'|'state', artifact: 'battery'|'snapshot', at: string|null, leavesPlay?: boolean }>}
 */
export function resumeChoices(saveMode, record) {
  if (!record || record.kind === 'reset') return [];
  const continueSave = { id: 'continue', kind: 'battery', artifact: 'battery', at: record.batteryAt ?? null,
    leavesPlay: !record.batteryIsNew };
  const whereStopped = { id: 'where-stopped', kind: 'state', artifact: 'snapshot', at: record.capturedAt ?? (record.kind === 'save' ? record.createdAt : null) ?? null };
  const isOneProgress = Boolean(record.artifacts?.battery) && record.artifacts.battery.hash === record.artifacts.snapshot?.hash;
  if (saveMode === 'battery' && record.battery) return record.snapshot && isOneCapture(record) && !isOneProgress ? [whereStopped, continueSave] : [continueSave];
  return record.snapshot ? [whereStopped] : [];
}

/**
 * The choices of the garage arcade's start card (`startCard: 'save-first'`), which the owner keeps as they were: the
 * in-game save leads, and the moment they stopped at stands beside it only for a capture the console made itself.
 * `at` is when the server got the save.
 */
export function saveFirstChoices(saveMode, record) {
  if (!record || record.kind === 'reset') return [];
  const at = record.createdAt ?? null;
  const continueSave = { id: 'continue', kind: 'battery', artifact: 'battery', at };
  const whereStopped = { id: 'where-stopped', kind: 'state', artifact: 'snapshot', at };
  if (saveMode === 'battery' && record.battery) return record.snapshot && record.kind === 'save' ? [continueSave, whereStopped] : [continueSave];
  return record.snapshot ? [whereStopped] : [];
}
