// The share lives in the page address so a reload, a back tap or a copied
// address returns to it. The part after # never leaves the browser: it is not
// sent to the server, a proxy or the logs. Notes stay out, because free text is
// not a link and can be long and private.
export const shareHref = proposal =>
  ['link', 'join'].includes(proposal?.kind) && proposal.url?.length <= 2048
    ? `/share#url=${encodeURIComponent(proposal.url)}`
    : '/share';

export function syncShareLocation(proposal, mode = 'push') {
  const href = shareHref(proposal);
  if (location.pathname + location.hash === href) return;
  history[mode === 'replace' ? 'replaceState' : 'pushState']({ share: true }, '', href);
}
