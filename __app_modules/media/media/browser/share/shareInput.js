import { classifyZoom } from '../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { linkCandidate } from '../search/link/linkCandidate.js';

const invalid = { kind: 'invalid' };

// Every entry point yields an inert proposal. No destination or command from
// the caller is trusted. Classify the entire invitation before any preview.
export function shareProposal({ url = '', text = '', title = '' }) {
  const words = [...new Set([text, url, title].map(s => s.trim()).filter(Boolean))].join('\n');
  if (!words) return { kind: 'empty' };
  if (words.length > 16384) return invalid;
  const zoom = classifyZoom(words);
  if (zoom.kind !== 'other') return zoom;
  const candidate = url || linkCandidate(text)?.url;
  if (!candidate) return { kind: 'text', text: words };
  try {
    const parsed = new URL(candidate);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || candidate.length > 2048) return invalid;
    return { kind: 'link', url: parsed.href, text: words };
  } catch { return invalid; }
}

export function readShare(href) {
  try {
    const location = new URL(href);
    const path = location.pathname.slice('/share/'.length);
    if (path) {
      const url = /^https?:\/\//i.test(path) ? path + location.search + location.hash : decodeURIComponent(path);
      return shareProposal({ url });
    }
    const params = new URLSearchParams(location.hash ? location.hash.slice(1) : location.search);
    const input = {};
    for (const field of ['url', 'text', 'title']) {
      if (params.getAll(field).length > 1) return invalid;
      input[field] = params.get(field) ?? '';
    }
    return shareProposal(input);
  } catch { return invalid; }
}
