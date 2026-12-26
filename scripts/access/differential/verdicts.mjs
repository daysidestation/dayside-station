export const probePrefix = 'dx.challenge.';
export const requestTag = ({ id, permissionProbe }) => (permissionProbe ? probePrefix : 'dx.') + id;
export const samplesRefusal = (row, status) => Boolean(row.permissionProbe) && (status === 401 || status === 403);

// An answer alone is never evidence of agreement. Require a verdict from the
// matching request and permission. Absence or drift leaves the sample unchecked.
export function reviewVerdict(row, status, observed) {
  if (status >= 400 && !samplesRefusal(row, status)) return { effect: 'unchecked', reason: 'answered_' + status + '_today' };
  if (observed?.effect === 'failed') return { effect: 'failed', reason: 'judge_failed' };
  if (!observed || observed.app !== requestTag(row)) return { effect: 'unchecked', reason: 'route_not_watched' };
  const expectedRoute = row.method + ' /api/v1' + (row.routeTemplate ?? row.path?.split('?')[0]);
  if (row.permissionProbe && (observed.route !== expectedRoute || observed.permission !== row.permissionProbe)) {
    return { effect: 'unchecked', reason: 'permission_not_observed' };
  }
  return observed;
}

// A read can race the disposable server's append. Only the newline commits
// a verdict. Retry any partial line on the next read, including split Unicode.
export function verdictReader(snapshot) {
  let offset = 0;
  return () => {
    const text = snapshot();
    const end = text.lastIndexOf('\n') + 1;
    const rows = text.slice(offset, end).split('\n').filter(Boolean).map(line => JSON.parse(line));
    offset = end;
    return rows;
  };
}
