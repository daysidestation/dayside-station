export const needsResolution = card => card.applying === true || card.status === 'applying';

// The guided session also serves recap and dry-run previews. An explicit
// answer can need resolution even if the original card was a preview.
export function pendingDecision(card) {
  if (card.kind !== 'email' && card.kind !== 'todo') return false;
  return needsResolution(card) || (!card.dryRunAction && card.status === 'open');
}
