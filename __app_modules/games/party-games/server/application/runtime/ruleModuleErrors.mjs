/**
 * The error codes rule modules declare for themselves (`errors` on a rule module):
 * `{ <code>: { status, refusal? } }`. `refusal: 'start'` marks a refusal to start play.
 * Returns one table keyed by code, each entry tagged with the declaring module's id.
 */
export function ruleModuleErrors(rulesets) {
  const table = {};
  for (const module of rulesets || []) {
    for (const [code, declared] of Object.entries(module?.errors || {})) {
      const entry = { ...declared, ruleset: module.id };
      const prior = table[code];
      if (prior && (prior.status !== entry.status || prior.refusal !== entry.refusal)) {
        throw new Error(`Rule modules ${prior.ruleset} and ${module.id} declare error ${code} differently`);
      }
      table[code] = prior || entry;
    }
  }
  return table;
}
