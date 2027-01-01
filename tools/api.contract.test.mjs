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
  expect(rows).toHaveLength(104);
  const compile = (manifests, observations = rows) => compileContracts({ catalog, manifests, rows: observations });
  expect(compile(manifests).issues).toEqual([]);
  expect(catalog.permissions().every(permission => permission.defaultRoles.length === 0 && permission.scope === 'system')).toBe(true);
  expect(catalog.permissions().find(permission => permission.id === 'cli.health.periods').effects).toEqual(['read', 'write', 'execute']);
  const reads = ['context', 'journal', 'log', 'photos', 'reviews'];
  for (const name of [...reads, 'plan', 'record', 'reflect']) {
    const id = 'cli.life.' + name;
    expect(catalog.permissions().find(permission => permission.id === id)).toMatchObject({
      serviceId: 'life', sensitive: true, effects: reads.includes(name) ? ['read'] : ['read', 'write', 'execute'],
    });
    expect(catalog.action(id)).toMatchObject({ callerKinds: ['service'], surfaces: ['service'], proof: ['service'] });
  }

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

it('checks inventory authorization before opening the log reader even when surface inventory remains available', async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { main } = await import('./cli/identity-access.cli.mjs');
  const { checkCliDispatch } = await import('#composition/access/workloadPolicies.mjs');
  const catalog = new ActionCatalog();
  const { mounted: installed } = await inspectInstalledCli(catalog, { listenerConfigured: true });
  const { mounted } = registerWorkloadPolicies(catalog, installed, { scopedCli: true });
  const rows = inventory({ mounted, registrations: catalog.inventory() }).rows;
  const manifests = loadContractManifests(['tools']);
  expect(compileContracts({ catalog, manifests, rows }).issues).toEqual([]);
  const proof = 'synthetic-operator-key';
  const inspect = vi.fn(() => ({ mounted: [] }));
  const authority = new LocalOperatorAuthority({ verifyOperator: value => value === proof,
    inspectSurfaces: inspect, checkCliDispatch: request => checkCliDispatch({ catalog }, request) });
  const allowOperation = (operation, authority) => allowsWorkloadDispatch(catalog,
    { surfaceId: 'local-operator-cli', channel: 'cli', operation: 'identity-access ' + operation }, authority);
  const server = await listenForLocalOperator({ authority, host: '127.0.0.1', port: 0, allowOperation });
  const root = mkdtempSync(join(tmpdir(), 'workload-inventory-'));
  try {
    const data = join(root, 'data'); mkdirSync(data); mkdirSync(join(data, 'household')); mkdirSync(join(data, 'household-east'));
    const keyFile = join(root, 'key'); writeFileSync(keyFile, proof, { mode: 0o600 });
    const env = { DAYSIDE_DATA_PATH: data, DAYSIDE_OPERATOR_KEY_FILE: keyFile,
      DAYSIDE_OPERATOR_URL: `http://127.0.0.1:${server.address().port}`, DAYSIDE_LOGSTORE: 'fixture' };
    const createInventory = vi.fn(() => ({ report: () => ({ coverage: { complete: true }, unknown: [] }) }));
    const options = { env, createInventory, output: { write: vi.fn() }, errors: { write: vi.fn() } };
    const run = () => main(['inventory', '--since', 'start', '--until', 'end'], options);
    writeFileSync(keyFile, 'synthetic-invalid-key', { mode: 0o600 });
    expect(await run()).toBe(1);
    expect(createInventory).not.toHaveBeenCalled();
    writeFileSync(keyFile, proof, { mode: 0o600 });
    expect(await run()).toBe(0);
    expect(createInventory).toHaveBeenCalledOnce();
    expect(inspect).toHaveBeenCalledOnce();
    const retired = structuredClone(manifests);
    retired[0].operations = retired[0].operations.filter(row => row.action !== 'operator.inventory');
    retired[0].permissions = retired[0].permissions.filter(row => row.id !== 'operator.inventory');
    expect(compileContracts({ catalog, manifests: retired, rows: rows.filter(row => row.action !== 'operator.inventory') }).issues).toEqual([]);
    expect(await main(['surface-inventory'], options)).toBe(0);
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(await run()).toBe(1);
    expect(createInventory).toHaveBeenCalledOnce();
    expect(inspect).toHaveBeenCalledTimes(2);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
