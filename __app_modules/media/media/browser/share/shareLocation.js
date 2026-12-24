// The share lives in the page address so a reload, a back tap or a copied
// address returns to it. Only plain links are written: Meeting invitations and
// notes can hold passcodes or private text and stay in memory.
export const shareHref = proposal =>
  proposal?.kind === 'link' && proposal.url.length <= 2048
    ? `/share#url=${encodeURIComponent(proposal.url)}`
    : '/share';

export function syncShareLocation(proposal, mode = 'push') {
  const href = shareHref(proposal);
  if (location.pathname + location.hash === href) return;
  history[mode === 'replace' ? 'replaceState' : 'pushState']({ share: true }, '', href);
}
