// This is main's first import. Remove the payload before route telemetry,
// auth, or any outgoing requests can read the page location.
const path = '/share';
let entry = null;
// Screen sharing is a page of its own (main.jsx), not a link to share.
const ownPage = /^\/share\/screen\/?$/.test(location.pathname);
if (!ownPage && (location.pathname === path || location.pathname.startsWith(path + '/'))) {
  entry = location.href;
  history.replaceState(null, '', path);
}

export function takeShareEntry() {
  const href = entry;
  entry = null;
  return href ?? location.origin + path;
}
