#!/usr/bin/env node
// Check the pushed Git objects, even when HEAD or the uncommitted files differ.
// The installed checker still owns registration, dispatch and coverage checks.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import yaml from 'js-yaml';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { attachPermissionOperations, matchingAction, permissionRecord } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { isContractOwnerPath } from '#system/config/apiContractLoader.mjs';
import { resolveBrowserPolicyImport } from '../../__backend/src/5_composition/access/browserEntryContract.mjs';
import { BASELINE_DIR, readBaselineAt } from './contract-baseline.mjs';
import { checkReviewedBaseline } from './check-api-contracts.mjs';
import { browserInputs, checkBrowserRoutes } from './check-browser-routes.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' });
const tree = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{tree}').trim();

// Node can select an exact package import ahead of the wildcard mapping.
// Check the modules actually resolved by the hook before trusting the bytes
// at the canonical paths. Unrelated scripts and dependencies can vary.
function checkImportResolution(ref) {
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
  const targets = Object.entries(aliases).map(([specifier, path]) =>
    [specifier, new URL('../../__backend/src/' + path, import.meta.url).href]);
  // The backend's shared directory is a symlink. Node resolves its real path.
  const shared = realpathSync(new URL('../../shared/contracts/access.mjs', import.meta.url));
  targets.push(['#shared/contracts/access.mjs', pathToFileURL(shared).href]);
  for (const [specifier, expected] of targets) {
    if (import.meta.resolve(specifier) !== expected) {
      throw new Error('Local contract inputs resolve differently for ' + specifier + '. Check package.json.');
    }
    if (resolveBrowserPolicyImport(specifier) !== expected) {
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

// Never execute code from another ref. If our local schema or authority rules
// differ, the same declaration could silently resolve to a different permission.
function checkContractInputs(ref) {
  checkImportResolution(ref);
  const inputs = [
    'scripts/access/check-contract-baseline.mjs',
    '__backend/src/3_applications/auth/ActionCatalog.mjs',
    '__backend/src/5_composition/access/apiContract.schema.json',
    '__backend/src/5_composition/access/contractManifest.mjs',
    '__backend/src/5_composition/access/registeredDispatch.mjs',
    '__backend/src/5_composition/access/browserEntryContract.mjs',
    '__backend/src/5_composition/access/contractCatalog.mjs',
    '__capabilities/iam/server/domain/roleGrants.mjs',
    'scripts/access/check-api-contracts.mjs',
    'scripts/access/contract-baseline.mjs',
    ...browserInputs,
  ];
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

function baselineAt(ref) {
  try { return readBaselineAt(ref); }
  catch { throw new Error('Cannot read reviewed permission baseline at ' + ref.slice(0, 10)); }
}

function declarationsAt(paths, read) {
  paths = paths.filter(name => name.endsWith('/api.contract.yml'));
  if (!paths.length) throw new Error('No contract files found in the pushed tree');
  return paths.map(path => {
    const owner = path.slice(0, -'/api.contract.yml'.length);
    if (!isContractOwnerPath(owner)) throw new Error('Invalid contract owner path');
    const source = read(path);
    let manifest;
    try { manifest = yaml.load(source); }
    catch (error) {
      const location = error.mark ? ':' + (error.mark.line + 1) + ':' + (error.mark.column + 1) : '';
      throw new Error('Invalid YAML in ' + path + location);
    }
    if (manifest?.owner !== owner) throw new Error('Wrong owner in ' + path);
    const { declaration, errors } = expandContractManifest(manifest);
    if (!declaration) throw new Error(path + ': ' + errors.slice(0, 3).join(', '));
    return declaration;
  });
}

function declaredPermissions(declarations) {
  const permissions = new Map();
  const catalog = createFoundationActionCatalog();
  for (const { owner, permissions: definitions } of declarations) for (const permission of definitions) {
    if (permissions.has(permission.id)) throw new Error('Duplicate permission ' + permission.id);
    permissions.set(permission.id, { ...permission, owner, operations: [] });
  }
  // Collect every owner first. A browser entry may name another owner's permission.
  const invalid = (code, row, action) => { throw new Error(`${code} [${action}] ${row.owner} ${row.operation}`); };
  for (const { owner, operations } of declarations) for (const operation of operations) {
    attachPermissionOperations(permissions, { ...operation, owner }, operation.registeredDispatch?.conditionalPolicy, invalid);
  }
  const records = [...permissions.values()].map(permission => {
    const action = matchingAction(catalog, permission);
    if (!action) throw new Error('Conflicting action constraints for ' + permission.id);
    return permissionRecord(permission, action.authority);
  });
  return { catalog, permissions, records };
}

try {
  const { values } = parseArgs({ options: { ref: { type: 'string', default: 'HEAD' }, base: { type: 'string' } } });
  const tip = tree(values.ref);
  checkContractInputs(tip);
  const baseline = baselineAt(tip);
  if (!baseline) throw new Error('Missing ' + BASELINE_DIR + ' at ' + values.ref);
  const previousBaseline = values.base && !/^0+$/.test(values.base) ? baselineAt(tree(values.base)) ?? baseline : baseline;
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
  const declarations = declarationsAt(paths, read);
  const { catalog, permissions, records } = declaredPermissions(declarations);
  checkBrowserRoutes(paths, read, declarations, catalog, permissions);
  const { issues } = checkReviewedBaseline({ permissions: records, baseline, previousBaseline });
  if (issues.length) {
    for (const { code, action } of issues) {
      const location = code === 'baseline-expanded' ? ' in ' + BASELINE_DIR + '/_gaps.json' : '';
      console.error('pre-push: ' + code + (action ? ' [' + action + ']' : location));
    }
    console.error('Review the API contract changes and commit the matching baseline. See __docs/runbooks/api-contract-playbook.md.');
    process.exitCode = 1;
  } else {
    console.log(`pre-push: reviewed permission baseline passed (${records.length} permissions at ${values.ref.slice(0, 10)})`);
  }
} catch (error) {
  console.error('pre-push: cannot check the reviewed permission baseline: ' + error.message);
  process.exitCode = 1;
}
