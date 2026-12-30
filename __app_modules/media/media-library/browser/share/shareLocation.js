import { inDispatch } from '../search/link/sharedPage.js';

// The share lives in the page address so a reload, a back tap or a copied
// address returns to it. Links are written in the fragment, which never
// leaves the browser. Words can be private and stay in memory.
export function shareHref(proposal) {
  // Built into Dispatch, the page keeps the address of the extension's own file.
  const page = inDispatch() ? location.pathname : '/share';
  if (proposal?.kind !== 'link' || !(proposal.url?.length <= 2048)) return page;
  const { play = [], details = {}, missed } = proposal.sent ?? {};
  const { title: name, ...others } = details;
  const fields = [['url', proposal.url], ['title', proposal.title], ...play.map(id => ['play', id]), ['name', name], ...Object.entries(others), ['missed', missed?.join()], ['to', proposal.to]];
  return page + '#' + fields.filter(([, value]) => value).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
}

export function syncShareLocation(proposal, mode = 'push') {
  const href = shareHref(proposal);
  if (location.pathname + location.hash === href) return;
  history[mode === 'replace' ? 'replaceState' : 'pushState']({ share: true }, '', href);
}
