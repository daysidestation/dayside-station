// This is main's first import. Remove the payload before route telemetry,
// auth, or any outgoing requests can read the page location.
let entry;
if (/^\/share(?:\/|$)/.test(location.pathname)) {
  entry = location.href;
  history.replaceState(null, '', '/share');
}

export function takeShareEntry() {
  const href = entry;
  entry = undefined;
  return href ?? location.origin + '/share';
}
