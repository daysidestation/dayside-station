// Use the same reader for the index and all named parts. In particular,
// comparing against Git history must never pick up today's test files.
/**
 * @param {(path: string, optional?: boolean) => string | undefined} read
 * @param {{ optional?: boolean }} [options]
 */
export function readMountedEvidence(read, { optional = false } = {}) {
  const input = read('scripts/access/mounted-evidence.json', optional);
  if (input === undefined && optional) return undefined;
  if (!input) throw Error('Missing mounted evidence registry');
  const { testFiles = [], ...registry } = JSON.parse(input);
  if (!Array.isArray(registry.tests) || !Array.isArray(testFiles) ||
      new Set(testFiles).size !== testFiles.length) throw Error('Invalid mounted evidence registry');
  for (const name of testFiles) {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*\.json$/.test(name))
      throw Error('Expected a mounted evidence filename');
    const path = 'scripts/access/mounted-evidence/' + name;
    const source = read(path);
    if (!source) throw Error('Missing mounted evidence at ' + path);
    const tests = JSON.parse(source);
    if (!Array.isArray(tests) || !tests.length) throw Error('Expected a nonempty list at ' + path);
    registry.tests.push(...tests);
  }
  return registry;
}
