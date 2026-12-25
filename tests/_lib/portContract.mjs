/**
 * One set of rules for a port, run against every adapter that claims it.
 *
 * A contract is a map of rule name to `async (make) => {}`. `make()` builds a
 * new, empty adapter. Rules use plain assertions and throw when broken, so the
 * same rules can also be turned on a deliberately wrong adapter:
 *
 *   describePortContract('INoteRepository', noteRepositoryContract, {
 *     'in memory': () => new InMemoryNoteRepository(),
 *     files: () => new YamlNoteRepository(...),
 *   });
 *   expect(await brokenRules(noteRepositoryContract, () => new Wrong())).not.toEqual([]);
 */
import { describe, it } from 'vitest';

export function describePortContract(port, contract, adapters) {
  const entries = Object.entries(adapters);
  if (entries.length < 2) throw new Error(`${port}: a contract needs at least two adapters to prove the port`);
  for (const [label, make] of entries) {
    describe(`${port} contract · ${label}`, () => {
      for (const [rule, check] of Object.entries(contract)) it(rule, () => check(make));
    });
  }
}

/** Names of the rules an adapter breaks. Empty when it meets the contract. */
export async function brokenRules(contract, make) {
  const broken = [];
  for (const [rule, check] of Object.entries(contract)) {
    try { await check(make); } catch { broken.push(rule); }
  }
  return broken;
}
