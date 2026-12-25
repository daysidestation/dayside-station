// The share lives in the page address so a reload, a back tap or a copied
// address returns to it. Links and meeting invitations are written, in the
// fragment, which never leaves the browser. Notes can hold private text and
// stay in memory.
export const shareHref = proposal =>
  ['link', 'join'].includes(proposal?.kind) && proposal.url?.length <= 2048
    ? `/share#url=${encodeURIComponent(proposal.url)}`
    : '/share';

export function syncShareLocation(proposal, mode = 'push') {
  const href = shareHref(proposal);
  if (location.pathname + location.hash === href) return;
  history[mode === 'replace' ? 'replaceState' : 'pushState']({ share: true }, '', href);
}
