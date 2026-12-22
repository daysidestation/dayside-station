import { expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inspectInstalledCli } from '#composition/access/workloadSurfaceInventory.mjs';
import { allowsWorkloadDispatch, registerWorkloadPolicies } from '#composition/access/workloadPolicies.mjs';
import { listenForLocalOperator } from '#composition/access/localOperatorListener.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';

it('compiles all installed CLI operations and preserves the separate recovery authority at the private listener', async () => {
  const catalog = new ActionCatalog();
  const { mounted: installed } = await inspectInstalledCli(catalog);
  const { mounted } = registerWorkloadPolicies(catalog, installed, { scopedCli: true });
  const rows = inventory({ mounted, registrations: catalog.inventory() }).rows;
  const manifests = loadContractManifests(['tools']);
  expect(rows).toHaveLength(48);
  const compile = (manifests, observations = rows) => compileContracts({ catalog, manifests, rows: observations });
  expect(compile(manifests).issues).toEqual([]);
  expect(catalog.permissions().every(permission => permission.defaultRoles.length === 0 && permission.scope === 'system')).toBe(true);
  expect(catalog.permissions().find(permission => permission.id === 'cli.health.periods').effects).toEqual(['read', 'write', 'execute']);

  const damaged = structuredClone(rows);
  damaged.find(row => row.operation === 'identity-access recover-factor').workloadAuthority = 'operator';
  expect(compile(manifests, damaged).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  const bad = structuredClone(manifests);
  bad[0].operations.find(row => row.operation === 'dscli memory write').registeredDispatch.owner = 'health';
  expect(compile(bad).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));

  const recover = vi.fn(async () => ({ recovered: true }));
  const consume = vi.fn();
  const rotate = vi.fn();
  const authority = new LocalOperatorAuthority({ verifyOperator: proof => proof === 'synthetic-operator',
    verifyRecovery: proof => proof === 'synthetic-offline', consumeRecovery: consume, notifyRecovery: vi.fn(),
    rotateOperator: rotate, findFactorRecoveryAccount: () => 'account', recoverAccountFactors: recover });
  const allowOperation = (operation, authority) => allowsWorkloadDispatch(catalog,
    { surfaceId: 'local-operator-cli', channel: 'cli', operation: 'identity-access ' + operation }, authority);
  const server = await listenForLocalOperator({ authority, host: '127.0.0.1', port: 0, allowOperation });
  try {
    const send = (operator, offline) => fetch(`http://127.0.0.1:${server.address().port}/recover-factor`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dayside-Operator-Key': operator,
        ...(offline && { 'X-Dayside-Recovery-Key': offline }) },
      body: JSON.stringify({ householdId: 'home', personId: 'alice' }),
    });
    expect((await send('synthetic-offline', 'synthetic-operator')).status).toBe(401);
    expect((await send('synthetic-operator')).status).toBe(401);
    expect((await send('synthetic-operator', 'synthetic-operator')).status).toBe(401);
    expect(recover).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
    expect((await send('synthetic-operator', 'synthetic-offline')).status).toBe(200);
    expect(recover).toHaveBeenCalledOnce();
    expect(consume).toHaveBeenCalledOnce();
    expect(rotate).toHaveBeenCalledOnce();
    const retired = structuredClone(manifests);
    retired[0].operations = retired[0].operations.filter(row => row.action !== 'operator.recover-factor');
    retired[0].permissions = retired[0].permissions.filter(row => row.id !== 'operator.recover-factor');
    expect(compile(retired, rows.filter(row => row.action !== 'operator.recover-factor')).issues).toEqual([]);
    expect((await send('synthetic-operator', 'synthetic-offline')).status).toBe(403);
    expect(recover).toHaveBeenCalledOnce();
  } finally { await new Promise(resolve => server.close(resolve)); }
});
