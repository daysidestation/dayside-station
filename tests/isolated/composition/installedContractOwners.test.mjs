// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { installedContracts, selectedContractManifests } from '#composition/access/foundation.mjs';

vi.setConfig({ testTimeout: 120_000 });

const root = new URL('../../../', import.meta.url).pathname;

// The server boots with only the owners in installedContracts. A manifest that
// exists in the tree but is not listed there is silently absent at boot, and any
// permission another owner shares with it then fails as unused_permission_reference.
it('installs every owner that has an api.contract.yml', () => {
  const declared = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(glob)**/api.contract.yml'],
    { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).map(path => path.slice(0, -'/api.contract.yml'.length));
  const missing = declared.filter(owner => !installedContracts.owners.includes(owner));
  expect(missing).toEqual([]);
});

it('compiles the installed real manifests the way the backend does at startup with no permission-reference issues', () => {
  const { manifests } = selectedContractManifests(installedContracts);
  const rows = manifests.flatMap(manifest => expandContractManifest(manifest).declaration.operations
    .map(row => ({ ...row, owner: manifest.owner, observed: true })));
  const compiled = compileContracts({ catalog: new ActionCatalog([]), manifests, rows,
    resolvers: installedContracts.resolvers, httpAdapters: installedContracts.httpAdapters, absent: 'skip' });
  // Synthetic rows cannot reproduce every mounted-route check, so assert the ownership rules only.
  expect(compiled.issues.filter(issue => ['unused_permission_reference', 'invalid_permission_reference', 'unknown_action'].includes(issue.code))).toEqual([]);
});
