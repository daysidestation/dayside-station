// This is main's first import. Remove the payload before route telemetry,
// auth, or any outgoing requests can read the page location.
const entries = new Map();
for (const path of ['/share', '/capture']) {
  if (location.pathname !== path && !location.pathname.startsWith(path + '/')) continue;
  entries.set(path, location.href);
  history.replaceState(null, '', path);
}

function take(path) {
  const href = entries.get(path);
  entries.delete(path);
  return href ?? location.origin + path;
}
export const takeShareEntry = () => take('/share');
export const takeCaptureEntry = () => take('/capture');
