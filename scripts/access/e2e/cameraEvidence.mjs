import { randomUUID } from 'node:crypto';
import { requestTag } from '../differential/verdicts.mjs';

export const REFUSED = {
  path: 'camera', route: 'GET /api/v1/camera', operation: 'camera.get', permission: 'camera.read',
};

// The disposable observer and warning both retain the first Referer path segment as app.
export const cameraTag = () => requestTag({ id: 'walk-camera-' + randomUUID() });

function matches(row, tag) {
  return Boolean(tag) && row?.app === tag && row.route === REFUSED.route
    && row.permission === REFUSED.permission && row.caller === 'member';
}

export function cameraEvidence({ status, tag, traces, warnings, revision }) {
  const [trace] = traces;
  const [event] = warnings;
  const warning = event?.data;
  return status === 200 && traces.length === 1 && matches(trace, tag) && trace.effect === 'refuse'
    && trace.reason === 'not_permitted' && warnings.length === 1 && event.event === 'iam.warning.would_refuse'
    && matches(warning, tag) && warning.reason === 'not_permitted'
    && warning.callerKind === 'person' && warning.callerId === 'resident'
    && warning.operationId === REFUSED.operation && warning.count === 1
    && Number.isSafeInteger(revision) && warning.policyRevision === revision;
}

export function cameraAllows(probes, traces) {
  return probes.length === 2 && traces.length === 2 && probes[0].tag !== probes[1].tag
    && probes.every(({ status, tag }, index) => status === 200
      && matches(traces[index], tag) && traces[index].effect === 'allow');
}

// reportLines separates each caller, By route and Not judged with blank lines.
export function cameraInReport(report, displayName) {
  const member = report.split('\n\n').find(section => section.startsWith('person resident: '));
  return Boolean(displayName && !report.includes(displayName)
    && member?.split('\n').some(line => line.trim() === '1  ' + REFUSED.route));
}
