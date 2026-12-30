import { execFileSync } from 'node:child_process';

const assemblies = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
export const checkoutRevision = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

// Only these identifiers leave the private boot reports. Legacy captures can
// still drive local tooling, but cannot supply a revision for CI evidence.
export function captureProvenance({ revision, captures, assemblies: membership }) {
  if (!captures) return {};
  const assemblyRevisions = Object.fromEntries(assemblies.map(name => [
    name, Array.isArray(membership?.[name]) ? captures[name]?.revision : undefined,
  ]));
  const source = { revision, assemblyRevisions };
  inventoryRevision(source, revision);
  return source;
}

export function inventoryRevision({ revision, assemblyRevisions }, expected = checkoutRevision()) {
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) || revision !== expected
      || assemblies.some(name => assemblyRevisions?.[name] !== revision)) {
    throw Error('Expected all five inventory captures at the current revision');
  }
  return revision;
}
