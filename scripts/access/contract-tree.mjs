import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { matchingAction } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { isContractOwnerPath, registryEntries, registeredSources, registryPath } from '../../__backend/src/0_system/config/apiRegistry.mjs';
import { resolveBrowserPolicyImport } from '../../__backend/src/5_composition/access/browserEntryContract.mjs';
import { readBaselineAt } from './contract-baseline.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' });
export const tree = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{tree}').trim();

// Node can select an exact package import ahead of the wildcard mapping.
// Check the modules actually resolved by the hook before trusting the bytes
// at the canonical paths. Unrelated scripts and dependencies can vary.
export function checkImportResolution(ref, historical = false) {
  const aliases = {
    '#apps/auth/ActionCatalog.mjs': '3_applications/auth/ActionCatalog.mjs',
    '#composition/access/browserEntryContract.mjs': '5_composition/access/browserEntryContract.mjs',
    '#composition/access/browserSurfaceInventory.mjs': '5_composition/access/browserSurfaceInventory.mjs',
    '#composition/access/contractCatalog.mjs': '5_composition/access/contractCatalog.mjs',
    '#composition/access/contractManifest.mjs': '5_composition/access/contractManifest.mjs',
    '#composition/access/registeredDispatch.mjs': '5_composition/access/registeredDispatch.mjs',
    '#system/config/apiContractLoader.mjs': '0_system/config/apiContractLoader.mjs',
    '#domains/access/value-objects/Membership.mjs': '2_domains/access/value-objects/Membership.mjs',
    '#domains/access/value-objects/ResourceRef.mjs': '2_domains/access/value-objects/ResourceRef.mjs',
  };
  let targets = Object.entries(aliases).map(([specifier, path]) =>
    [specifier, new URL('../../__backend/src/' + path, import.meta.url).href]);
  // The backend's shared directory is a symlink. Node resolves its real path.
  const shared = realpathSync(new URL('../../shared/contracts/access.mjs', import.meta.url));
  targets.push(['#shared/contracts/access.mjs', pathToFileURL(shared).href]);
  if (historical) {
    // Only the foundation defaults need the previous revision's import map.
    const dependencies = ['#apps/auth/ActionCatalog.mjs', '#domains/access/value-objects/Membership.mjs', '#shared/contracts/access.mjs'];
    targets = targets.filter(([specifier]) => dependencies.includes(specifier));
  }
  for (const [specifier, expected] of targets) {
    if (import.meta.resolve(specifier) !== expected) {
      throw new Error('Local contract inputs resolve differently for ' + specifier + '. Check package.json.');
    }
    if (!historical && resolveBrowserPolicyImport(specifier) !== expected) {
      throw new Error('Local contract inputs resolve differently for ' + specifier + '. Check __backend/package.json.');
    }
  }

  // Compare only mappings that could affect a trusted specifier. Node handles
  // resolution above. The candidate's manifests are data and never loaded as modules.
  const relevant = ({ imports }) => Object.fromEntries(Object.entries(imports).filter(([key]) => {
    const [prefix, suffix] = key.split('*');
    return targets.some(([name]) => key === name || (suffix !== undefined && name.startsWith(prefix) && name.endsWith(suffix)));
  }));
  for (const path of ['package.json', '__backend/package.json']) {
    try {
      const local = JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
      const candidate = JSON.parse(git('show', ref + ':' + path));
      if (isDeepStrictEqual(relevant(local), relevant(candidate))) continue;
    } catch {
      // Missing or unreadable package inputs also block the check.
    }
    throw new Error('Local contract inputs differ from the pushed tree at ' + path + '. Check policy imports.');
  }
}

export function verifyInputs(ref, inputs) {
  // core.hooksPath may point to another checkout. Compare with that copy.
  for (const path of inputs) {
    try {
      const local = readFileSync(new URL('../../' + path, import.meta.url));
      const committed = execFileSync('git', ['show', ref + ':' + path], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      if (local.equals(committed)) continue;
    } catch {
      // Missing inputs block the check just like divergent inputs.
    }
    throw new Error('Local contract inputs differ from the pushed tree at ' + path + '. Run this check in a clean checkout of the pushed revision.');
  }
}

export function baselineAt(ref) {
  try { return readBaselineAt(ref); }
  catch { throw new Error('Cannot read reviewed permission baseline at ' + ref.slice(0, 10)); }
}

function parseYaml(path, read) {
  const source = read(path);
  try { return yaml.load(source); }
  catch (error) {
    const location = error.mark ? ':' + (error.mark.line + 1) + ':' + (error.mark.column + 1) : '';
    throw new Error('Invalid YAML in ' + path + location);
  }
}

export function declarationsAt(paths, read) {
  // Pre-registry snapshots have neither file. The push checker independently
  // verifies the registry implementation, so a candidate cannot drop both.
  if (paths.includes(registryPath)) {
    registeredSources(registryEntries(parseYaml(registryPath, read)), paths);
  } else if (paths.includes('__backend/src/0_system/config/apiRegistry.mjs')) {
    throw new Error('Missing ' + registryPath);
  }
  paths = paths.filter(name => name.endsWith('/api.contract.yml'));
  if (!paths.length) throw new Error('No contract files found in the pushed tree');
  return paths.map(path => {
    const owner = path.slice(0, -'/api.contract.yml'.length);
    if (!isContractOwnerPath(owner)) throw new Error('Invalid contract owner path');
    const manifest = parseYaml(path, read);
    if (manifest?.owner !== owner) throw new Error('Wrong owner in ' + path);
    const { declaration, errors } = expandContractManifest(manifest);
    if (!declaration) throw new Error(path + ': ' + errors.slice(0, 3).join(', '));
    return declaration;
  });
}

export function contractTree(tip) {
  const files = new Map(git('ls-tree', '-r', '-z', tip).split('\0').filter(Boolean).map(entry => {
    const end = entry.indexOf('\t');
    return [entry.slice(end + 1), entry.slice(0, 6)];
  }));
  const paths = [...files.keys()];
  const sources = new Map();
  function read(path, optional) {
    const mode = files.get(path);
    if (optional && mode === undefined) return undefined;
    if (!['100644', '100755'].includes(mode)) throw new Error('Cannot read a regular file at ' + path);
    if (!sources.has(path)) sources.set(path, git('show', tip + ':' + path));
    return sources.get(path);
  }
  return { paths, read };
}

// Historical declarations are data. Only an omitted caller list needs the
// foundation catalog, and then we must prove its definition at that revision.
export function previousContractsAt(ref) {
  let revision;
  try { revision = tree(ref); }
  catch { throw new Error('Cannot read previous commit. Fetch the destination commit and retry.'); }
  // Keep readable files for permission and gap checks. An incomplete
  // snapshot cannot establish a trustworthy role comparison.
  let previousBaseline;
  try { previousBaseline = readBaselineAt(revision, { historical: true }); }
  catch { return { previousBaseline: null }; }
  if (!previousBaseline || previousBaseline.incomplete) return { previousBaseline };
  try {
    const { paths, read } = contractTree(revision);
    const definitions = new Map();
    for (const declaration of declarationsAt(paths, read)) {
      for (const permission of declaration.permissions) {
        if (definitions.has(permission.id)) throw new Error();
        definitions.set(permission.id, permission);
      }
    }
    const reviewed = new Set(previousBaseline.permissions.map(permission => permission.id));
    if (reviewed.size !== previousBaseline.permissions.length || reviewed.size !== definitions.size) throw new Error();
    let catalog;
    const previousActions = previousBaseline.permissions.map(({ id }) => {
      const permission = definitions.get(id);
      if (!permission) throw new Error();
      if (permission.callerKinds) return { id, callerKinds: permission.callerKinds };
      if (!catalog) {
        checkImportResolution(revision, true);
        verifyInputs(revision, [
          '__backend/src/3_applications/auth/ActionCatalog.mjs',
          '__backend/src/2_domains/access/value-objects/Membership.mjs',
          'shared/contracts/access.mjs',
        ]);
        catalog = createFoundationActionCatalog();
      }
      const action = matchingAction(catalog, permission);
      if (!action) throw new Error();
      return action;
    });
    return { previousBaseline, previousActions };
  } catch {
    // The destination may predate the current schema or contain the error
    // being repaired. Keep the reviewed metadata for permission and gap checks.
    return { previousBaseline };
  }
}
