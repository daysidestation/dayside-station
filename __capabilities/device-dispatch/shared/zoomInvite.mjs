// Check the raw syntax as well as the parsed URL because URL normalizes
// traversal, whitespace, backslashes and several authority spellings.
const directJoin = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*zoom\.us(?::443)?\/[jw]\/[0-9]{9,11}\/?(?:\?[^#]*)?$/i;
const invitationDetails = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*zoom\.us(?::443)?\/(?:u\/[a-z0-9_-]+|meeting\/[0-9]{9,11}\/ics)\/?(?:\?[^#]*)?$/i;
const scheme = /^[a-z][a-z0-9+.-]*:/i;
const zoomCandidate = /zoom\.us|zoomgov\.com|zoommtg:|zoomus:/i;
const forbidden = /[\s\u0000-\u001f\u007f-\u009f\\#<>"`]/u;

export function parseZoomUrl(url) {
  if (typeof url !== 'string' || forbidden.test(url) || !directJoin.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    if (parsed.hostname !== 'zoom.us' && !parsed.hostname.endsWith('.zoom.us')) return null;
    if (!/^\/[jw]\/[0-9]{9,11}\/?$/.test(parsed.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

function isZoomCandidate(token) {
  if (zoomCandidate.test(token)) return true;
  // Preview extracts HTTP links even inside punctuation or other URLs.
  // Inspect their authorities for rejection only. Never join a substring.
  for (const [authority] of token.matchAll(/https?:[/\\]+[^/\\?#']+/gi)) {
    try {
      if (zoomCandidate.test(new URL(authority).hostname)) return true;
    } catch { /* Continue checking other embedded links. */ }
  }
  try {
    // Only for rejection, inspect bare encoded authorities including a port.
    const authority = token.replace(/^[\u0000-\u001f]+/u, '');
    const candidate = scheme.test(authority) ? authority : 'https://' + authority;
    return zoomCandidate.test(new URL(candidate).hostname);
  } catch {
    return false;
  }
}

export function classifyZoom(text) {
  if (typeof text !== 'string') return { kind: 'other' };

  const invites = new Set();
  let containsZoom = false;
  // Keep opaque query data intact and reject malformed or ambiguous tokens.
  for (const token of text.split(/[\s<>"]+/u)) {
    if (!isZoomCandidate(token)) continue;
    containsZoom = true;
    if (!forbidden.test(token) && invitationDetails.test(token)) continue;
    const url = parseZoomUrl(token);
    if (!url) return { kind: 'unsupported' };
    invites.add(url);
  }

  if (!containsZoom) return { kind: 'other' };
  if (invites.size !== 1) return { kind: 'unsupported' };
  return { kind: 'join', url: invites.values().next().value };
}
