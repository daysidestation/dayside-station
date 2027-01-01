import { onAnswersForgotten } from '../household/personsAnswers.js';
import { shelfUrl } from './browsePath.js';

// A panel omitted from the request means the server's first panel. Learn
// that name from accepted answers, including pages warmed on hover.
const defaults = new Map();
onAnswersForgotten(() => defaults.clear());

export function noteShelfPanel(shelf, requested, answer) {
  if (!shelf) return;
  const first = (!requested && answer?.panel) || answer?.panels?.[0]?.key;
  if (first) defaults.set(shelfUrl(shelf), shelfUrl(shelf, { panel: first }));
}

export function panelBases(base) {
  const root = base.split('?')[0] + '?';
  const first = defaults.get(root);
  return first && (base === root || base === first) ? [root, first] : [base];
}
