#!/usr/bin/env node
// Check the pushed Git objects, even when HEAD or the uncommitted files differ.
// The installed checker still owns registration, dispatch and coverage checks.
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { attachPermissionOperations, matchingAction, permissionRecord } from '#composition/access/contractCatalog.mjs';
import { BASELINE_DIR } from './contract-baseline.mjs';
import { baselineAt, checkImportResolution, contractTree, declarationsAt, previousContractsAt, tree, verifyInputs } from './contract-tree.mjs';
import { checkReviewedBaseline, historicalRoleWarning } from './check-api-contracts.mjs';
import { browserInputs, checkBrowserRoutes } from './check-browser-routes.mjs';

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
    'scripts/access/contract-tree.mjs',
    ...browserInputs,
  ];
  verifyInputs(ref, inputs);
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
  const actions = [];
  const records = [...permissions.values()].map(permission => {
    const action = matchingAction(catalog, permission);
    if (!action) throw new Error('Conflicting action constraints for ' + permission.id);
    actions.push(action);
    return permissionRecord(permission, action.authority);
  });
  return { catalog, permissions, records, actions };
}

export function checkPushedBaseline(values) {
  const tip = tree(values.ref);
  checkContractInputs(tip);
  const baseline = baselineAt(tip);
  if (!baseline) throw new Error('Missing ' + BASELINE_DIR + ' at ' + values.ref);
  const { paths, read } = contractTree(tip);
  const declarations = declarationsAt(paths, read);
  const { catalog, permissions, records, actions } = declaredPermissions(declarations);
  checkBrowserRoutes(paths, read, declarations, catalog, permissions);
  const previous = values.base && !/^0+$/.test(values.base)
    ? previousContractsAt(values.base) : { previousActions: null };
  const review = checkReviewedBaseline({ permissions: records, actions, baseline, ...previous });
  return { ...review, count: records.length };
}

// Older supported Node releases lack import.meta.main. Node resolves a script
// to an absolute argv path, but only the module path normally follows symlinks.
// An importer using node -e can instead supply a revision as argv[1].
const invoked = import.meta.main ?? (isAbsolute(process.argv[1] ?? '')
  && realpathSync(process.argv[1]) === realpathSync(import.meta.filename));
if (invoked) try {
  const { values } = parseArgs({ options: { ref: { type: 'string', default: 'HEAD' }, base: { type: 'string' } } });
  const { issues, count, roleComparisonUnavailable, reviewRequired } = checkPushedBaseline(values);
  if (roleComparisonUnavailable) {
    console.error('pre-push: ' + historicalRoleWarning + ' reviewRequired=' + reviewRequired);
  }
  if (issues.length) {
    for (const { code, action } of issues) {
      const location = code === 'baseline-expanded' ? ' in ' + BASELINE_DIR + '/_gaps.json' : '';
      console.error('pre-push: ' + code + (action ? ' [' + action + ']' : location));
    }
    console.error('Review the API contract changes and commit the matching baseline. See __docs/runbooks/api-contract-playbook.md.');
    process.exitCode = 1;
  } else {
    console.log(`pre-push: reviewed permission baseline passed (${count} permissions at ${values.ref.slice(0, 10)})`);
  }
} catch (error) {
  console.error('pre-push: cannot check the reviewed permission baseline: ' + error.message);
  process.exitCode = 1;
}
