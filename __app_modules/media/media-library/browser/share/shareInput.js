import { inDispatch } from '../search/link/sharedPage.js';
import { findLink } from '../search/link/screenSender.js';

const invalid = { kind: 'invalid' };
const tooLong = { kind: 'invalid', problem: 'This is too long to share. Paste a shorter link or note.' };

// Every entry point yields an inert proposal. No destination or command from
// the caller is trusted. The whole text is read before any preview.
/**
 * What a site mapping in the browser read from the page (Dispatch's Settings): the ids to play, in
 * order, and the title, cover, author and length. The server checks every value again.
 */
function mapped({ play = [], name = '', cover = '', author = '', length = '', missed = '' }) {
  const details = Object.fromEntries(Object.entries({ title: name, cover, author, length }).filter(([, value]) => value));
  const ids = play.filter(Boolean).slice(0, 5);
  if (!ids.length && !missed && !Object.keys(details).length) return null;
  return { play: ids, details, ...(missed && { missed: missed.split(',').filter(name => /^[a-z]+$/.test(name)) }) };
}

/** The page that words were taken from, where it is a web address. */
const from = source => (/^https?:\/\//i.test(source) && URL.canParse(source) ? new URL(source).href : null);

export function shareProposal({ url = '', text = '', title = '', source = '', to = '', now = '', picture = '', ...rest }) {
  // Dispatch took it from a page and holds it (sharedPage.js). The words here are only the page's.
  if (picture === '1' && inDispatch()) return { kind: 'picture', text: title.trim() || 'Picture', title: title.trim(), to: 'note', ...(from(source) && { source: from(source) }) };
  const words = [...new Set([title, text, url].map(s => s.trim()).filter(Boolean))].join('\n');
  if (!words) return { kind: 'empty' };
  if (words.length > 16384) return tooLong;
  const found = findLink({ url, text, words, source });
  if (!found) {
    // Only Dispatch's own address bar may say that this is decided. An address of the station's page saves nothing by itself.
    if (now === '1' && inDispatch()) return { kind: 'text', text: words, to: 'note', now: true };
    return { kind: 'text', text: words, ...(from(source) && { source: from(source) }), ...(to === 'note' && { to }) };
  }
  if (found.problem) return { kind: 'unsupported', problem: found.problem };
  try {
    const parsed = new URL(found.url);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return invalid;
    if (found.url.length > 2048) return tooLong;
    // Sharing a share means what it shares: a tab that shows Dispatch must not be wrapped in another one.
    if (parsed.origin === globalThis.location?.origin && parsed.pathname === '/share' && parsed.hash) return readShare(parsed.href);
    const sent = mapped(rest);
    return { kind: 'link', url: parsed.href, text: words, ...(title.trim() && { title: title.trim() }), ...(sent && { sent }), ...(to === 'note' && { to }) };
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
    const input = { play: params.getAll('play') };
    for (const field of ['url', 'text', 'title', 'name', 'cover', 'author', 'length', 'missed', 'source', 'to', 'now', 'picture']) {
      if (params.getAll(field).length > 1) return invalid;
      input[field] = params.get(field) ?? '';
    }
    return shareProposal(input);
  } catch { return invalid; }
}
