// Check the raw syntax as well as the parsed URL because URL normalizes
// traversal, whitespace, backslashes and several authority spellings.
const directJoin = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*zoom\.us(?::443)?\/[jw]\/[0-9]{9,11}\/?(?:\?[^#]*)?$/i;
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

export function classifyZoom(text) {
  if (typeof text !== 'string' || !zoomCandidate.test(text)) return { kind: 'other' };

  const invites = new Set();
  // Keep opaque query data intact and reject malformed or ambiguous tokens.
  for (const token of text.split(/[\s<>"]+/u)) {
    if (!zoomCandidate.test(token)) continue;
    const url = parseZoomUrl(token);
    if (!url) return { kind: 'unsupported' };
    invites.add(url);
  }

  if (invites.size !== 1) return { kind: 'unsupported' };
  return { kind: 'join', url: invites.values().next().value };
}
