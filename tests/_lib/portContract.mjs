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
 *
 * A port is proved by different adapters, one of them held in memory. Labels do
 * not count: the same class under two labels is one adapter.
 *
 * An adapter that is a plain object has no class to tell it apart. Give what is
 * behind it: `{ adapter: InMemoryNotes, make: () => notes(new InMemoryNotes()) }`.
 */
import { describe, it } from 'vitest';

export function describePortContract(port, contract, adapters) {
  const entries = Object.entries(adapters).map(([label, entry]) => [label, entry.make ?? entry]);
  if (entries.length < 2) throw new Error(`${port}: a contract needs at least two adapters to prove the port`);
  for (const [label, make] of entries) {
    describe(`${port} contract · ${label}`, () => {
      for (const [rule, check] of Object.entries(contract)) it(rule, () => check(make));
    });
  }
  it(`${port} contract · is proved by different adapters, one of them in memory`, async () => {
    const gaps = adapterGaps(await adapterClasses(contract, adapters));
    if (gaps.length) throw new Error(`${port}: ${gaps.join('; ')}`);
  });
}

/**
 * The class behind each label. The rules know what `make` needs, so they are
 * run once more with a `make` that notes what it built.
 */
export async function adapterClasses(contract, adapters) {
  const classes = {};
  for (const [label, entry] of Object.entries(adapters)) {
    const make = entry.make ?? entry;
    const built = new Set();
    const note = (adapter) => { built.add(entry.adapter && adapter?.constructor === Object ? entry.adapter : adapter?.constructor); return adapter; };
    await brokenRules(contract, (...world) => {
      const made = make(...world);
      return typeof made?.then === 'function' ? made.then(note) : note(made);
    });
    if (built.size !== 1) throw new Error(`${label}: one label must build one adapter class, not ${built.size}`);
    [classes[label]] = built;
  }
  return classes;
}

/** What a set of adapters still lacks to prove a port. Empty when it is enough. */
export function adapterGaps(classes) {
  const distinct = new Set(Object.values(classes));
  const inMemory = [...distinct].filter((adapter) => /^InMemory/.test(adapter?.name ?? ''));
  const gaps = [];
  if (distinct.size < 2) gaps.push(`a contract needs two different adapters, and ${Object.keys(classes).join(', ')} are all ${[...distinct][0]?.name}`);
  if (!inMemory.length) gaps.push('a contract needs an in-memory adapter (InMemory...)');
  if (inMemory.length === distinct.size) gaps.push('a contract needs an adapter that is not held in memory');
  return gaps;
}

/** Names of the rules an adapter breaks. Empty when it meets the contract. */
export async function brokenRules(contract, make) {
  const broken = [];
  for (const [rule, check] of Object.entries(contract)) {
    try { await check(make); } catch { broken.push(rule); }
  }
  return broken;
}
