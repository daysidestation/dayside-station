// The share lives in the page address so a reload, a back tap or a copied
// address returns to it. Links are written in the fragment, which never
// leaves the browser. Words can be private and stay in memory.
export const shareHref = proposal =>
  proposal?.kind === 'link' && proposal.url?.length <= 2048
    ? `/share#url=${encodeURIComponent(proposal.url)}${proposal.title ? `&title=${encodeURIComponent(proposal.title)}` : ''}`
    : '/share';

export function syncShareLocation(proposal, mode = 'push') {
  const href = shareHref(proposal);
  if (location.pathname + location.hash === href) return;
  history[mode === 'replace' ? 'replaceState' : 'pushState']({ share: true }, '', href);
}
