export const REFUSED = {
  path: 'camera', route: 'GET /api/v1/camera', operation: 'camera.get', permission: 'camera.read',
};

// The disposable observer records the caller class, the warning records the ID.
// Match both within the single request window, against the displayed policy revision.
export function cameraEvidence({ status, traces, warnings, revision }) {
  const match = row => row?.route === REFUSED.route && row.permission === REFUSED.permission
    && row.caller === 'member' && row.reason === 'not_permitted';
  const [trace] = traces;
  const [event] = warnings;
  const warning = event?.data;
  return status === 200 && traces.length === 1 && match(trace) && trace.effect === 'refuse'
    && warnings.length === 1 && event.event === 'iam.warning.would_refuse' && match(warning)
    && warning.callerKind === 'person' && warning.callerId === 'resident'
    && warning.operationId === REFUSED.operation && warning.count === 1
    && Number.isSafeInteger(revision) && warning.policyRevision === revision;
}
