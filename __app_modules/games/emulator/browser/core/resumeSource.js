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

/**
 * The resume points a launch may offer, the newest progress first. "Where they
 * stopped" (the snapshot) leads: it is offered beside the in-game save only for a capture the
 * console made itself, where both came from one moment; a migrated or
 * imported pair may hold a snapshot older than the in-game save, and offers the save alone.
 * So the order needs no clock. One choice when both are the same bytes.
 *
 * `at` is when the progress of that choice was made. The record's own time is
 * that of the capture, so it says nothing about the in-game save (`batteryAt`).
 *
 * @returns {Array<{ id: 'continue'|'where-stopped', kind: 'battery'|'state', artifact: 'battery'|'snapshot', at: string|null }>}
 */
export function resumeChoices(saveMode, record) {
  if (!record || record.kind === 'reset') return [];
  const continueSave = { id: 'continue', kind: 'battery', artifact: 'battery', at: record.batteryAt ?? null };
  const whereStopped = { id: 'where-stopped', kind: 'state', artifact: 'snapshot', at: record.createdAt ?? null };
  const isOneProgress = Boolean(record.artifacts?.battery) && record.artifacts.battery.hash === record.artifacts.snapshot?.hash;
  if (saveMode === 'battery' && record.battery) return record.snapshot && record.kind === 'save' && !isOneProgress ? [whereStopped, continueSave] : [continueSave];
  return record.snapshot ? [whereStopped] : [];
}
