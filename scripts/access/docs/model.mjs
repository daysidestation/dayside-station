import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { registryEntries, registeredSources, registryPath } from '#system/config/apiRegistry.mjs';
import { expandContractManifest, documentationDecisions } from '#composition/access/contractManifest.mjs';

export function registeredRows(paths, read) {
  const sources = registeredSources(registryEntries(yaml.load(read(registryPath))), paths);
  return normalize([...sources].map(([owner, path]) => {
    const manifest = yaml.load(read(path));
    if (manifest?.owner !== owner) throw new Error('Wrong owner in ' + path);
    return manifest;
  }));
}

export function normalize(manifests) {
  const ids = new Set();
  return manifests.flatMap(manifest => {
    const { declaration, errors } = expandContractManifest(manifest);
    if (errors.length) throw new Error(manifest?.owner + ': ' + errors.join(', '));
    return declaration.operations.map(operation => {
      const id = operation.operationId + (operation.variant ? '~' + operation.variant : '');
      if (ids.has(id)) throw new Error('Duplicate operation ' + id);
      ids.add(id);
      // YAML aliases may share objects across differently classified variants.
      const row = { ...structuredClone(operation), owner: declaration.owner, id };
      for (const response of Object.values(operation.http?.responses ?? {})) {
        const name = /^#\/components\/responses\/([^/]+)$/.exec(response?.$ref)?.[1];
        if (name && Object.hasOwn(manifest.components?.responses ?? {}, name)) {
          (row.responseRefs ??= {})[response.$ref] = structuredClone(manifest.components.responses[name]);
        }
      }
      return row;
    });
  });
}

// On disk only, group IDs with identical omissions under one owner.
export function expandBaseline(groups) {
  return groups.flatMap(({ owner, dimensions, ids }) =>
    ids.flatMap(id => dimensions.map(dimension => ({ owner, id, dimension }))));
}

const key = ({ owner, id, dimension }) => JSON.stringify([owner, id, dimension]);

function index(debts) {
  const result = new Set();
  for (const debt of debts) {
    const identity = key(debt);
    if (result.has(identity)) throw new Error('Duplicate debt ' + identity);
    result.add(identity);
  }
  return result;
}

export function regressions(rows, baseline) {
  const known = index(baseline);
  return rows.flatMap(row => {
    const missing = documentationDecisions.filter(field => row[field] == null);
    if (row.access === 'unresolved') missing.push('IAM');
    return missing.map(dimension => ({ owner: row.owner, id: row.id, dimension }));
  }).filter(debt => !known.has(key(debt)))
    .sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
}

// The caller supplies a separately trusted base. A disappearance or rename is
// not evidence of a fix. A retirement requires separate review outside this gate.
export function verifyBaseline(rows, trusted, candidate) {
  const allowed = index(trusted);
  const proposed = index(candidate);
  const measured = index(regressions(rows, []));
  const present = new Map(rows.map(row => [row.id, row.owner]));
  for (const debt of candidate) {
    if (!allowed.has(key(debt))) throw new Error('Debt added to candidate ' + key(debt));
    if (!measured.has(key(debt))) throw new Error('Remove stale debt ' + key(debt));
  }
  for (const debt of trusted) {
    if (!proposed.has(key(debt)) && (measured.has(key(debt)) || present.get(debt.id) !== debt.owner)) {
      throw new Error('Missing evidence for debt removal ' + key(debt));
    }
  }
  for (const identity of measured) {
    if (!allowed.has(identity)) throw new Error('Documentation regression ' + identity);
  }
}

export function verifyMounted(rows, report, revision) {
  if (!report?.complete || report.revision !== revision || !/^[a-f0-9]{40}$/.test(revision)
      || report.differences?.length !== 0 || report.rows?.length !== rows.length) {
    throw new Error('Incomplete or mismatched mounted reconciliation');
  }
  const expected = new Map(rows.map(row => [row.id, row]));
  for (const actual of report.rows) {
    const row = expected.get(actual.id);
    if (!row || row.owner !== actual.owner || row.surfaceId !== actual.surfaceId
        || !isDeepStrictEqual(row.selector, actual.selector)
        || !['configured', 'single'].some(name => actual.assemblies?.[name]?.installation === 'mounted')) {
      throw new Error('Mounted identity mismatch ' + actual.id);
    }
    expected.delete(actual.id);
  }
}
